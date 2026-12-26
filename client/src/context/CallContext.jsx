import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useSocket } from './SocketContext';
import { createPeerCall, requestSignal } from '../services/peerCall';
import { createCaptionCapture } from '../services/captionCapture';
import { voiceOutput } from '../services/voiceOutput';

const CallContext = createContext();
const endMessages = {
  declined: 'The call was declined.',
  unanswered: 'There was no answer.',
  cancelled: 'The caller cancelled.',
  disconnected: 'The call disconnected.',
  unreachable: 'Could not establish the audio connection.',
  limit: 'The call reached its two-hour limit.',
  ended: 'Call ended.'
};

function setupError(error) {
  if (error.name === 'NotAllowedError') return 'Allow microphone access in your browser and try again.';
  if (error.name === 'NotFoundError') return 'Connect a microphone and try again.';
  if (error.name === 'NotReadableError') return 'Your microphone is busy. Close other apps that are using it.';
  if (error.isAxiosError) return 'Could not reach the call service. Check your connection and try again.';
  return error.message || 'The call could not start.';
}

export function useCall() {
  return useContext(CallContext);
}

export function CallProvider({ children }) {
  const { socket } = useSocket();
  const [view, setView] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [captions, setCaptions] = useState([]);
  const current = useRef(null);

  const updateView = useCallback((id, patch) => {
    setView(previous => previous?.id === id ? { ...previous, ...patch } : previous);
  }, []);

  const stopCaptions = useCallback((session, message = '', notify = true) => {
    clearTimeout(session.resumeTimer);
    session.resumeTranslation = false;
    const capture = session.capture;
    session.capture = null;
    session.sharing = false;
    capture?.close();
    if (capture && notify && session.socket.connected) {
      session.socket.emit('caption-stop', { id: session.peerCall.id });
    }
    updateView(session.peerCall.id, { captionStatus: 'off', captionMessage: message });
  }, [updateView]);

  const finish = useCallback((message, notify = true) => {
    const session = current.current;
    if (!session) return;
    current.current = null;
    const { peerCall, socket: connection } = session;
    stopCaptions(session, '', false);
    session.output?.close();
    peerCall.close();
    if (notify && connection.connected) {
      connection.emit('call-end', { id: peerCall.id });
      if (!peerCall.outgoing) connection.emit('call-decline', { id: peerCall.id });
    }
    setRemoteStream(null);
    updateView(peerCall.id, { phase: 'ended', endedAt: Date.now(), message });
  }, [stopCaptions, updateView]);

  function startSession({ id, peer, offer }) {
    if (current.current) return false;
    window.speechSynthesis?.getVoices();
    const outgoing = !offer;
    setIncoming(null);
    setCaptions([]);
    setRemoteStream(null);
    setView({
      id, peer, phase: 'preparing', startedAt: null, muted: false,
      captionsEnabled: false, captionStatus: 'off', captionMessage: '',
      showCaptions: false, voicePlaying: false, voiceError: ''
    });
    if (!socket?.connected) {
      updateView(id, { phase: 'ended', message: 'The call service is reconnecting. Try again in a moment.' });
      return true;
    }

    let session;
    const peerCall = createPeerCall({
      id, outgoing, socket,
      onState(phase) {
        if (current.current !== session) return;
        if (phase === 'connected' && !session.startedAt) session.startedAt = Date.now();
        updateView(id, { phase, startedAt: session.startedAt });
      },
      onTrack(stream) {
        if (current.current === session) setRemoteStream(stream);
      },
      onPeer(profile) {
        if (current.current === session) updateView(id, { peer: profile });
      },
      onFailure(message) {
        if (current.current === session) finish(message);
      }
    });
    session = { peerCall, socket, startedAt: null, capture: null, sharing: false };
    current.current = session;
    const preparation = outgoing ? peerCall.start(peer.userId) : peerCall.accept(offer);
    preparation.then(config => {
      if (config && current.current === session) {
        session.opus = config.opus;
        updateView(id, { captionsEnabled: config.captionsEnabled, captionProvider: config.captionProvider });
      }
    }).catch(error => {
      if (current.current === session) finish(setupError(error));
    });
    return true;
  }

  function startCall(peer) {
    if (!window.crypto?.randomUUID) {
      setView({ phase: 'ended', peer, message: 'Open this app over HTTPS to make a call.' });
      return true;
    }
    return startSession({ id: window.crypto.randomUUID(), peer });
  }

  function declineCall(id) {
    if (socket?.connected) socket.emit('call-decline', { id });
    setIncoming(previous => previous?.id === id ? null : previous);
  }

  function toggleMute() {
    const session = current.current;
    const track = session?.peerCall.stream?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    updateView(session.peerCall.id, { muted: !track.enabled });
  }

  function toggleCaptions() {
    setView(previous => previous && { ...previous, showCaptions: !previous.showCaptions });
  }

  function retryVoice() {
    const session = current.current;
    if (!session?.lastTranslation) return;
    updateView(session.peerCall.id, { voiceError: '' });
    session.output.enqueue(session.lastTranslation);
  }

  const startTranslation = useCallback(async session => {
    if (current.current !== session || session.capture) return;
    const { peerCall, socket: connection } = session;
    const { id } = peerCall;
    if (!connection.connected) {
      updateView(id, { captionMessage: 'Translation needs a connection.' });
      return;
    }
    let capture;
    try {
      // Allow up to two seconds of initial speech while the server acknowledges capture.
      const initial = [];
      const send = (frame, opus) => {
        if (connection.connected && connection.io.engine.writeBuffer.length < 100) {
          connection.emit(opus ? 'caption-opus' : 'caption-audio', id, frame);
        }
      };
      capture = createCaptionCapture(peerCall.stream, (frame, opus) => {
        if (session.capture !== capture || !connection.connected) return;
        if (session.sharing) send(frame, opus);
        else {
          if (initial.length === 50) initial.shift();
          initial.push({ frame, opus });
        }
      });
      session.capture = capture;
      updateView(id, { captionStatus: 'starting', captionMessage: '' });
      const sampleRate = await capture.ready;
      if (session.capture !== capture) return;
      if (sampleRate === 16000 && session.opus) capture.enableOpus();
      const response = await requestSignal(connection, 'caption-start', { id, sampleRate });
      if (session.capture !== capture) return;
      if (response.opus) capture.enableOpus();
      else capture.usePcm();
      session.sharing = true;
      for (const { frame, opus } of initial) {
        if (!opus || response.opus) send(frame, opus);
      }
      initial.length = 0;
      updateView(id, { captionStatus: 'on', captionMessage: '' });
    } catch (error) {
      if (current.current === session && capture && session.capture === capture) {
        stopCaptions(session, error.message);
      } else if (current.current === session && !capture) {
        updateView(id, { captionStatus: 'off', captionMessage: error.message });
      }
    }
  }, [stopCaptions, updateView]);

  function toggleTranslation() {
    const session = current.current;
    if (!session || !view?.captionsEnabled) return;
    if (session.capture || session.resumeTranslation) stopCaptions(session);
    else startTranslation(session);
  }

  useEffect(() => {
    if (!socket) return undefined;
    const clearIncoming = ({ id }) => setIncoming(previous => previous?.id === id ? null : previous);
    function dispatch(handler) {
      return payload => {
        const session = current.current;
        if (!session || session.peerCall.id !== payload.id) return;
        Promise.resolve().then(() => handler(session.peerCall, payload, session)).catch(error => {
          if (current.current === session) finish(setupError(error));
        });
      };
    }
    const handlers = {
      'incoming-call': data => { if (!current.current) setIncoming(data); },
      'incoming-cleared': clearIncoming,
      'call-ended': data => {
        clearIncoming(data);
        if (current.current?.peerCall.id === data.id) finish(endMessages[data.reason] || 'Call ended.', false);
      },
      'call-accepted': dispatch((peer, data) => {
        updateView(data.id, { peer: data.peer });
        return peer.receiveAnswer(data.answer);
      }),
      'call-ice': dispatch((peer, data) => peer.receiveIce(data)),
      'call-recover': dispatch(peer => peer.restart()),
      'call-reoffer': dispatch((peer, data) => peer.receiveRestart(data)),
      'call-reanswer': dispatch((peer, data) => peer.receiveRestartAnswer(data)),
      'caption-text': dispatch((peer, caption) => {
        const session = current.current;
        if (session?.peerCall !== peer) return;
        if (caption.yours && session.sharing) updateView(peer.id, { captionMessage: '' });
        if (!caption.yours && caption.translated) {
          session.output ??= voiceOutput(
            playing => updateView(peer.id, { voicePlaying: playing }),
            () => updateView(peer.id, { voiceError: 'Could not play the translation. Check your device language voices or retry.', canRetry: true })
          );
          session.lastTranslation = caption;
          updateView(peer.id, { voiceError: '', canRetry: false });
          session.output.enqueue(caption);
        } else if (!caption.yours && caption.source !== caption.target) {
          updateView(peer.id, { voiceError: 'Translation unavailable. Listening to the original voice.', canRetry: false });
          session.lastTranslation = null;
        }
        setCaptions(previous => [...previous, caption]
          .sort((first, second) => first.sequence - second.sequence).slice(-50));
      }),
      'caption-use-pcm': dispatch((peer, data, session) => session.capture?.usePcm()),
      'caption-warning': dispatch((peer, { message }) => updateView(peer.id, { captionMessage: message })),
      'caption-error': dispatch((peer, { message }, session) => stopCaptions(session, message)),
      disconnect: () => {
        setIncoming(null);
        const session = current.current;
        if (!session) return;
        session.peerCall.signalingLost();
        if (session.capture || session.resumeTranslation) {
          stopCaptions(session, 'Reconnecting translation...', false);
          session.resumeTranslation = true;
          updateView(session.peerCall.id, { captionStatus: 'starting' });
        }
      },
      connect: () => {
        const session = current.current;
        session?.peerCall.signalingRestored().then(() => {
          if (!session.resumeTranslation || current.current !== session) return;
          session.resumeTimer = setTimeout(() => {
            if (!session.resumeTranslation || !socket.connected) return;
            session.resumeTranslation = false;
            startTranslation(session);
          }, 1550);
        }).catch(error => {
          if (current.current === session) finish(error.message);
        });
      }
    };
    Object.entries(handlers).forEach(([event, handle]) => socket.on(event, handle));
    return () => {
      Object.entries(handlers).forEach(([event, handle]) => socket.off(event, handle));
      setIncoming(null);
      if (current.current?.socket === socket) finish('Call ended.', false);
    };
  }, [finish, socket, startTranslation, stopCaptions, updateView]);

  return (
    <CallContext.Provider value={{
      call: view,
      incoming,
      remoteStream,
      captions,
      startCall,
      acceptCall: startSession,
      declineCall,
      endCall: () => finish('Call ended.'),
      toggleMute,
      toggleTranslation,
      retryVoice,
      toggleCaptions
    }}>
      {children}
    </CallContext.Provider>
  );
}

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useSocket } from './SocketContext';
import { useAuth } from './AuthContext';
import { canTranslateLocally, probeDeviceSpeech, startDeviceSpeech, checkBanglaPhrase, preloadBangla } from '../services/localSpeech';
import { createPeerCall, requestSignal } from '../services/peerCall';
import { createCaptionCapture } from '../services/captionCapture';
import { prepareVoice, voiceOutput } from '../services/voiceOutput';

const CallContext = createContext();
const endMessages = {
  declined: 'The call was declined.',
  unanswered: 'There was no answer.',
  cancelled: 'The caller cancelled.',
  disconnected: 'The call disconnected.',
  unreachable: 'Could not establish the audio connection.',
  'backup-limit': 'Backup audio limit reached. Try a direct call on another network.',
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
  const { user } = useAuth();
  const [view, setView] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [captions, setCaptions] = useState([]);
  const current = useRef(null);

  const updateView = useCallback((id, patch) => {
    setView(previous => previous?.id === id ? { ...previous, ...patch } : previous);
  }, []);

  const stopCaptions = useCallback((session, message = '', notify = true) => {
    clearTimeout(session.reviewTimer);
    session.review = null;
    clearTimeout(session.warningTimer);
    clearTimeout(session.resumeTimer);
    session.resumeTranslation = false;
    const capture = session.capture;
    session.capture = null;
    session.sharing = false;
    capture?.close();
    if (capture && !session.local && notify && session.socket.connected) {
      session.socket.emit('caption-stop', { id: session.peerCall.id });
    }
    session.local = false;
    updateView(session.peerCall.id, { captionStatus: 'off', captionMessage: message, local: false, progress: '', review: null, reviewSource: null });
  }, [updateView]);

  const receive = useCallback((session, caption) => {
    if (current.current !== session) return;
    const peer = session.peerCall;
    if (!caption.yours) clearTimeout(session.voiceWarningTimer);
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
      updateView(peer.id, { voiceError: 'Could not translate that phrase. Ask the speaker to repeat it.', canRetry: false });
      session.voiceWarningTimer = setTimeout(() => {
        if (current.current === session && !session.lastTranslation) updateView(peer.id, { voiceError: '' });
      }, 4500);
      session.lastTranslation = null;
    }
    const sequence = ++session.sequence;
    setCaptions(previous => [...previous, { ...caption, sequence }].slice(-50));
  }, [updateView]);

  const finish = useCallback((message, notify = true) => {
    const session = current.current;
    if (!session) return;
    current.current = null;
    const { peerCall, socket: connection } = session;
    session.cancelProbe?.();
    clearTimeout(session.voiceWarningTimer);
    stopCaptions(session, '', false);
    session.output?.close();
    session.lastTranslation = null;
    setCaptions([]);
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
    prepareVoice(user.language);
    preloadBangla(user.language, peer.language);
    const outgoing = !offer;
    setIncoming(null);
    setCaptions([]);
    setRemoteStream(null);
    setView({
      id, peer, source: user.language, phase: 'preparing', startedAt: null, muted: false,
      captionsEnabled: false, captionStatus: 'off', captionMessage: '',
      showCaptions: false, voicePlaying: false, voiceError: '', translationOnly: false
    });
    if (!socket?.connected) {
      updateView(id, { phase: 'ended', message: 'The call service is reconnecting. Try again in a moment.' });
      return true;
    }

    let session;
    const peerCall = createPeerCall({
      id, outgoing, socket,
      onChannel(connected) {
        if (current.current !== session) return;
        session.cancelProbe?.();
        if (!connected && (session.local || session.restartLocal)) {
          session.restartLocal = false;
          stopCaptions(session, 'Direct translation disconnected.');
        }
        session.channelReady = connected;
        const check = connected && canTranslateLocally(user.language, session.peer.language);
        updateView(id, { deviceAvailable: false, checkingSpeech: check });
        if (check) {
          session.cancelProbe = probeDeviceSpeech(user.language, session.peer.language, available => {
            if (current.current !== session || !session.channelReady) return;
            updateView(id, { checkingSpeech: false, deviceAvailable: available, offlineUnavailable: !available });
          });
        }
      },
      onTiming(ms) {
        if (current.current === session && session.local) updateView(id, { playbackMs: ms });
      },
      onTranslation({ source, target, text, onStart }) {
        if (current.current !== session || source !== session.peer.language || target !== user.language ||
            !['bn', 'en'].includes(source) || !['bn', 'en'].includes(target) || source === target) return;
        receive(session, { text, source, target, speaker: session.peer.name, translated: true, device: true, onStart });
      },
      onState(phase) {
        if (current.current !== session) return;
        if (phase === 'connected' && !session.startedAt) session.startedAt = Date.now();
        updateView(id, { phase, startedAt: session.startedAt });
      },
      onTrack(stream) {
        if (current.current === session) setRemoteStream(stream);
      },
      onPeer(profile) {
        if (current.current === session) {
          session.peer = profile;
          updateView(id, { peer: profile });
        }
      },
      onFailure(message) {
        if (current.current === session) finish(message);
      }
    });
    session = { peerCall, peer, socket, startedAt: null, capture: null, sharing: false, sequence: 0 };
    current.current = session;
    const preparation = outgoing ? peerCall.start(peer.userId) : peerCall.accept(offer);
    preparation.then(config => {
      if (config && current.current === session) {
        session.opus = config.opus;
        updateView(id, { captionsEnabled: config.captionsEnabled, captionProvider: config.captionProvider,
          allowance: config.allowance });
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
    session.peerCall.setMuted(track.enabled);
    if (!track.enabled && session.review) decideReview(false);
    if (!track.enabled && session.local) {
      stopCaptions(session);
      session.restartLocal = true;
    } else if (track.enabled && session.restartLocal) {
      session.restartLocal = false;
      translateOnDevice();
    }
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
      const response = await requestSignal(connection, 'caption-start', { id, sampleRate, context: session.topic, review: true });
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

  function translateOnDevice() {
    const session = current.current;
    if (!session?.channelReady || !view.deviceAvailable || !session.peerCall.stream?.getAudioTracks()[0]?.enabled) return;
    const { id } = session.peerCall;
    const source = user.language;
    const target = session.peer.language;
    session.restartLocal = false;
    session.local = true;
    function offlineFailed(message) {
      if (current.current !== session) return;
      if (view.captionsEnabled) {
        updateView(id, { deviceAvailable: false, offlineUnavailable: true });
        stopCaptions(session, message || 'On-device translation stopped.');
      } else stopCaptions(session, message);
    }
    updateView(id, { local: true, captionStatus: 'starting', captionMessage: '', progress: 'Checking offline speech…' });
    try {
      session.capture = startDeviceSpeech({
        stream: session.peerCall.stream, source, target,
        onReady() {
          session.sharing = true;
          updateView(id, { captionStatus: 'on', progress: '' });
        },
        onStatus: progress => updateView(id, { progress }),
        onError: offlineFailed,
        onPhrase(original, translated, lastSpeech) {
          if (current.current !== session || !session.sharing || !session.local) return;
          clearTimeout(session.reviewTimer);
          session.review = null;
          updateView(id, { review: null, reviewSource: null, captionMessage: '' });
          const decision = source === 'bn' ? checkBanglaPhrase(original, translated) : 'send';
          if (decision === 'repeat') {
            updateView(id, { captionMessage: 'Translation unclear. Please repeat.' });
            return;
          }
          receive(session, { source, target, text: original, yours: true, translated: false });
          const send = approved => {
            if (!approved || current.current !== session || !session.sharing || !session.local ||
                !session.peerCall.stream?.getAudioTracks()[0]?.enabled) return;
            if (!session.peerCall.sendTranslation(translated, source, target, decision === 'send' ? lastSpeech : null)) {
              stopCaptions(session, 'Translation could not reach your contact.');
            }
          };
          if (decision === 'send') return send(true);
          const review = { reply: send };
          session.review = review;
          updateView(id, { review: translated, reviewSource: original, playbackMs: null });
          session.reviewTimer = setTimeout(() => {
            if (session.review !== review) return;
            session.review = null;
            updateView(id, { review: null, reviewSource: null });
          }, 12000);
        }
      });
    } catch (error) {
      offlineFailed(error.message);
    }
  }

  function toggleTranslation(device = false, topic = 'general') {
    const session = current.current;
    if (!session || session.capture || session.resumeTranslation || !view?.startedAt) return;
    if (view.muted || (device === true ? !session.channelReady || !view.deviceAvailable ||
        view.phase !== 'connected' : !view.captionsEnabled)) return;
    // Keep this gate closed through model downloads, retries, mute and errors.
    const translationOnly = user.language !== session.peer.language;
    session.topic = topic;
    session.peerCall.setTranslationOnly(translationOnly);
    updateView(session.peerCall.id, { translationOnly, playbackMs: null });
    session.restartLocal = false;
    if (device === true) translateOnDevice();
    else startTranslation(session);
  }

  function useOriginalVoice() {
    const session = current.current;
    if (!session || !view?.startedAt) return;
    session.restartLocal = false;
    stopCaptions(session);
    session.peerCall.setTranslationOnly(false);
    updateView(session.peerCall.id, { translationOnly: false, playbackMs: null });
  }

  function decideReview(approved) {
    const session = current.current;
    const pending = session?.review;
    if (!pending || !session.socket.connected) return;
    clearTimeout(session.reviewTimer);
    session.review = null;
    pending.reply(approved === true && !view.muted);
    updateView(session.peerCall.id, { review: null, reviewSource: null });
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
        current.current.peer = data.peer;
        updateView(data.id, { peer: data.peer });
        return peer.receiveAnswer(data.answer);
      }),
      'call-ice': dispatch((peer, data) => peer.receiveIce(data)),
      'call-recover': dispatch(peer => peer.restart()),
      'call-reoffer': dispatch((peer, data) => peer.receiveRestart(data)),
      'call-reanswer': dispatch((peer, data) => peer.receiveRestartAnswer(data)),
      'caption-text': dispatch((peer, caption, session) => receive(session, caption)),
      'caption-review': ({ id, sequence, original, text }, reply) => {
        const session = current.current;
        if (typeof reply !== 'function') return;
        if (!session?.sharing || session.peerCall.id !== id || session.local ||
            !session.peerCall.stream?.getAudioTracks()[0]?.enabled) return reply(false);
        session.review = { sequence, reply };
        updateView(id, { review: text, reviewSource: original || null });
      },
      'review-expired': dispatch((peer, { sequence }, session) => {
        if (session.review?.sequence !== sequence) return;
        session.review = null;
        updateView(peer.id, { review: null, reviewSource: null });
      }),
      'caption-use-pcm': dispatch((peer, data, session) => session.capture?.usePcm()),
      'caption-warning': dispatch((peer, { message }, session) => {
        if (!session.capture || session.local) return;
        clearTimeout(session.warningTimer);
        updateView(peer.id, { captionMessage: message });
        session.warningTimer = setTimeout(() => updateView(peer.id, { captionMessage: '' }), 3500);
      }),
      'caption-error': dispatch((peer, { message }, session) => {
        if (!session.local) stopCaptions(session, message);
      }),
      disconnect: () => {
        setIncoming(null);
        const session = current.current;
        if (!session) return;
        updateView(session.peerCall.id, { signalingLost: true });
        session.peerCall.signalingLost();
        if (!session.local && (session.capture || session.resumeTranslation)) {
          stopCaptions(session, 'Reconnecting translation...', false);
          session.resumeTranslation = true;
          updateView(session.peerCall.id, { captionStatus: 'starting' });
        }
      },
      connect: () => {
        const session = current.current;
        if (session) updateView(session.peerCall.id, { signalingLost: false });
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
    const checkIncoming = () => {
      if (socket.connected && !current.current && !document.hidden) socket.emit('check-incoming');
    };
    checkIncoming();
    document.addEventListener('visibilitychange', checkIncoming);
    return () => {
      document.removeEventListener('visibilitychange', checkIncoming);
      Object.entries(handlers).forEach(([event, handle]) => socket.off(event, handle));
      setIncoming(null);
      if (current.current?.socket === socket) finish('Call ended.', false);
    };
  }, [finish, receive, socket, startTranslation, stopCaptions, updateView]);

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
      decideReview,
      useOriginalVoice,
      retryVoice,
      toggleCaptions
    }}>
      {children}
    </CallContext.Provider>
  );
}

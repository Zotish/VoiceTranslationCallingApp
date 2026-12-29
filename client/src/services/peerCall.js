import { getCallConfig } from './api';
import { bindTranslations } from './localSpeech';
import { backupKeys, backupAudio } from './backupAudio';

// Recognition reads the microphone. WebRTC only sees a separately gated copy.
export function routeMicrophone(pc, microphone) {
  const outbound = microphone.clone();
  let translating = false;
  function sync() {
    outbound.enabled = microphone.enabled && !translating;
  }
  sync();
  try {
    pc.addTrack(outbound, new MediaStream([outbound]));
  } catch (error) {
    outbound.stop();
    throw error;
  }
  return {
    outbound,
    setMuted(muted) {
      microphone.enabled = !muted;
      sync();
    },
    setTranslationOnly(enabled) {
      translating = enabled;
      sync();
    },
    close() {
      outbound.stop();
    }
  };
}

export async function requestSignal(socket, event, payload) {
  if (!socket?.connected) throw new Error('Check your connection and try again.');
  let result;
  try {
    result = await socket.timeout(7000).emitWithAck(event, payload);
  } catch {
    throw new Error('The call service did not respond.');
  }
  if (!result?.ok) throw new Error(result?.error || 'The call could not continue.');
  return result;
}

export function createPeerCall({ id, outgoing, socket, onState, onTrack, onPeer, onFailure, onChannel, onTranslation, onTiming }) {
  let pc;
  let stream;
  let audioRoute;
  let closed = false;
  let established = false;
  let generation = 0;
  let remoteGeneration = -1;
  let iceReady = false;
  let localCandidates = [];
  let remoteCandidates = [];
  let restartTimer;
  let signalTimer;
  let reconnectBy = 0;
  let makingOffer = false;
  let lastRestart = -Infinity;
  let translations;
  let backupTimer;
  let keys;
  let backup;
  let usingBackup = false;
  let backupEnabled = false;
  let preparingBackup = false;
  const label = 'vt-translations-v1';

  function attach(channel) {
    if (closed || translations || channel.label !== label) {
      channel.close();
      return;
    }
    translations = bindTranslations(channel, onChannel, onTranslation, onTiming);
  }

  const connected = () => usingBackup || pc?.connectionState === 'connected';

  function requestBackup(delay) {
    if (!backupEnabled || backupTimer || usingBackup || closed) return;
    backupTimer = window.setTimeout(() => {
      backupTimer = null;
      if (closed || connected()) return;
      if (keys && socket.connected) socket.emit('backup-request', { id });
      else requestBackup(750);
    }, delay);
  }

  async function offerBackup({ id: callId, key }) {
    if (closed || usingBackup || preparingBackup || callId !== id || !keys) return;
    preparingBackup = true;
    try {
      if (!backup) {
        const secret = await keys.connect(key);
        if (closed) return;
        backup = backupAudio({ socket, id, outgoing, key: secret, track: audioRoute.outbound, onFailure });
        await backup.ready;
      }
      if (!closed && socket.connected) socket.emit('backup-ready', { id });
    } catch {
      backup?.close();
      backup = null;
    } finally {
      preparingBackup = false;
    }
  }

  function activateBackup({ id: callId }) {
    if (closed || usingBackup || callId !== id || !backup) return;
    usingBackup = true;
    translations?.close();
    onChannel(false);
    onTrack(null);
    pc.ontrack = pc.onconnectionstatechange = pc.onicecandidate = null;
    pc.close();
    backup.activate();
    linkStateChanged();
  }

  function networkRestored() {
    if (closed || !established || connected() || !socket.connected) return;
    window.clearTimeout(restartTimer);
    restartTimer = null;
    requestBackup(3200);
    scheduleRecovery(0);
  }

  function emitIce(candidate) {
    if (socket.connected) socket.emit('call-ice', { id, generation, candidate });
  }

  function enableIce() {
    iceReady = true;
    localCandidates.forEach(emitIce);
    localCandidates = [];
  }

  async function installRemote(description, revision) {
    await pc.setRemoteDescription(description);
    remoteGeneration = revision;
    const pending = remoteCandidates.filter(entry => entry.generation === revision);
    remoteCandidates = remoteCandidates.filter(entry => entry.generation > revision);
    for (const { candidate } of pending) {
      if (closed) break;
      await pc.addIceCandidate(candidate).catch(() => {});
    }
  }

  function linkStateChanged() {
    if (closed || !established) return;
    if (connected()) {
      window.clearTimeout(backupTimer);
      backupTimer = null;
      reconnectBy = 0;
      window.clearTimeout(restartTimer);
      restartTimer = null;
      if (socket.connected) socket.emit('call-connected', { id });
      onState('connected');
    } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
      onState('reconnecting');
      requestBackup(pc.connectionState === 'failed' ? 500 : 3600);
      scheduleRecovery(pc.connectionState === 'failed' ? 0 : 2500);
    }
  }

  async function prepare() {
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      throw new Error('Open this app over HTTPS in a browser that supports voice calls.');
    }

    const microphone = navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false
    }).then(media => {
      if (closed) media.getTracks().forEach(track => track.stop());
      else stream = media;
    });
    let permissionTimer;
    const permissionDeadline = new Promise((resolve, reject) => {
      permissionTimer = window.setTimeout(() => {
        reject(new Error('Microphone access timed out. Check your browser permissions and try again.'));
      }, 25000);
    });
    let config;
    try {
      [, config] = await Promise.all([Promise.race([microphone, permissionDeadline]), getCallConfig()]);
    } finally {
      window.clearTimeout(permissionTimer);
    }
    if (closed) return null;

    pc = new RTCPeerConnection(config.rtc);
    backupEnabled = Boolean(config.backupAudio && window.crypto?.subtle && window.AudioContext);
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) throw new Error('No microphone is available.');
    audioTrack.onended = () => onFailure('Your microphone was disconnected.');
    audioRoute = routeMicrophone(pc, audioTrack);
    if (outgoing) attach(pc.createDataChannel(label, { ordered: true }));
    pc.ondatachannel = event => attach(event.channel);
    pc.ontrack = event => onTrack(event.streams[0] || new MediaStream([event.track]));
    pc.onconnectionstatechange = linkStateChanged;
    window.addEventListener('online', networkRestored);
    navigator.connection?.addEventListener?.('change', networkRestored);
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate || closed) return;
      const ufrag = candidate.usernameFragment;
      if (ufrag && !pc.localDescription?.sdp.split(/\r?\n/).includes('a=ice-ufrag:' + ufrag)) return;
      const packet = candidate.toJSON();
      if (iceReady) emitIce(packet);
      else if (localCandidates.length < 64) localCandidates.push(packet);
    };
    return config;
  }

  async function sendRestartOffer() {
    // Both peers can notice a handoff. Coalesce requests before the server's 2.5s limit.
    if (closed || usingBackup || !outgoing || !socket.connected || makingOffer || pc?.signalingState !== 'stable' ||
        performance.now() - lastRestart < 3000) return;
    makingOffer = true;
    lastRestart = performance.now();
    try {
      // TURN credentials last three hours, longer than the two-hour call limit.
      // Reuse the peer's configuration while the network is unstable.
      const revision = generation + 1;
      iceReady = false;
      localCandidates = [];
      generation = revision;
      await pc.setLocalDescription(await pc.createOffer({ iceRestart: true }));
      if (closed) return;
      await requestSignal(socket, 'call-reoffer', { id, generation: revision, offer: pc.localDescription });
      if (!closed) enableIce();
    } catch (error) {
      if (!closed && !usingBackup && socket.connected) {
        if (keys) requestBackup(0);
        else onFailure(error.message);
      }
    } finally {
      makingOffer = false;
    }
  }

  function scheduleRecovery(delay) {
    if (closed || restartTimer) return;
    if (!reconnectBy) reconnectBy = Date.now() + 24000;
    restartTimer = window.setTimeout(async () => {
      restartTimer = null;
      if (closed || connected()) return;
      if (Date.now() >= reconnectBy) {
        onFailure('The audio connection could not recover.');
        return;
      }
      if (socket.connected) {
        if (outgoing) await sendRestartOffer();
        else socket.emit('call-recover', { id });
      }
      if (!connected()) scheduleRecovery(4800);
    }, delay);
  }

  function beginMedia() {
    established = true;
    if (backupEnabled) {
      socket.on('backup-offer', offerBackup);
      socket.on('backup-active', activateBackup);
      backupKeys().then(pair => {
        if (closed) return;
        keys = pair;
        if (socket.connected) socket.emit('backup-key', { id, key: keys.publicKey });
      }).catch(() => { backupEnabled = false; });
    }
    if (connected()) linkStateChanged();
    else {
      onState('connecting');
      requestBackup(3200);
      scheduleRecovery(7000);
    }
  }

  return {
    id,
    outgoing,
    get stream() { return stream; },
    setMuted: muted => audioRoute.setMuted(muted),
    setTranslationOnly: enabled => audioRoute.setTranslationOnly(enabled),
    get closed() { return closed; },
    sendTranslation: (text, source, target, lastSpeech) => translations?.send(text, source, target, lastSpeech) ?? false,
    async start(to) {
      const config = await prepare();
      if (!config) return null;
      await pc.setLocalDescription(await pc.createOffer());
      if (closed) return null;
      const result = await requestSignal(socket, 'call-start', { id, to, offer: pc.localDescription });
      if (closed) return null;
      enableIce();
      onPeer(result.peer);
      if (!established) onState('ringing');
      return config;
    },
    async accept(offer) {
      const config = await prepare();
      if (!config) return null;
      await installRemote(offer, 0);
      if (closed) return null;
      await pc.setLocalDescription(await pc.createAnswer());
      if (closed) return null;
      await requestSignal(socket, 'call-accept', { id, answer: pc.localDescription });
      if (closed) return null;
      enableIce();
      beginMedia();
      return config;
    },
    async receiveAnswer(answer) {
      if (closed || !outgoing || established || pc?.signalingState !== 'have-local-offer') return;
      await installRemote(answer, 0);
      if (!closed) beginMedia();
    },
    async receiveIce(packet) {
      if (closed || usingBackup || packet.generation < remoteGeneration || !packet.candidate) return;
      if (!pc?.remoteDescription || packet.generation > remoteGeneration) {
        if (remoteCandidates.length < 128) remoteCandidates.push(packet);
        return;
      }
      await pc.addIceCandidate(packet.candidate).catch(() => {});
    },
    restart: sendRestartOffer,
    async receiveRestart({ generation: revision, offer }) {
      if (closed || usingBackup || outgoing || !established || revision <= generation) return;
      generation = revision;
      iceReady = false;
      localCandidates = [];
      await installRemote(offer, generation);
      if (closed) return;
      await pc.setLocalDescription(await pc.createAnswer());
      if (closed) return;
      await requestSignal(socket, 'call-reanswer', { id, generation, answer: pc.localDescription });
      if (!closed) enableIce();
    },
    async receiveRestartAnswer({ generation: revision, answer }) {
      if (closed || usingBackup || !outgoing || generation !== revision || pc?.signalingState !== 'have-local-offer') return;
      await installRemote(answer, revision);
    },
    signalingLost() {
      if (closed) return;
      window.clearTimeout(signalTimer);
      signalTimer = window.setTimeout(() => onFailure('The connection to the call service was lost.'), 17000);
    },
    async signalingRestored() {
      if (closed || !established && !iceReady) return;
      window.clearTimeout(signalTimer);
      await requestSignal(socket, 'call-status', { id });
      if (closed) return;
      if (keys && !usingBackup) socket.emit('backup-key', { id, key: keys.publicKey });
      if (backup && !usingBackup && !preparingBackup) socket.emit('backup-ready', { id });
      if (connected()) linkStateChanged();
      else networkRestored();
    },
    close() {
      if (closed) return;
      closed = true;
      window.clearTimeout(backupTimer);
      if (backupEnabled) {
        socket.off('backup-offer', offerBackup);
        socket.off('backup-active', activateBackup);
      }
      backup?.close();
      audioRoute?.close();
      window.removeEventListener('online', networkRestored);
      navigator.connection?.removeEventListener?.('change', networkRestored);
      window.clearTimeout(signalTimer);
      window.clearTimeout(restartTimer);
      if (pc) {
        translations?.close();
        pc.ondatachannel = null;
        pc.onicecandidate = null;
        pc.onconnectionstatechange = null;
        pc.ontrack = null;
        pc.close();
      }
      stream?.getTracks().forEach(track => {
        track.onended = null;
        track.stop();
      });
    }
  };
}

const { performance } = require('node:perf_hooks');
const { verifyToken } = require('../middleware/auth');
const CallLog = require('../models/CallLog');
const Contact = require('../models/Contact');
const User = require('../models/User');
const { canTranscribe } = require('./captions');
const { isSupportedLanguage } = require('./translation');
const { backupBudget } = require('./backupBudget');
const { speechBudget, speechAllowance } = require('./speechBudget');
const { needsReview } = require('./bangla');

const RING_TIMEOUT_MS = 35000;
const SIGNAL_TIMEOUT_MS = 15000;
const MAX_CANDIDATES = 64;
const MAX_CALL_MS = 2 * 60 * 60 * 1000;
const roomForUser = id => 'user:' + id;
const presenceRoom = id => 'presence:' + id;
const validCallId = id => typeof id === 'string' && /^[\da-f-]{36}$/i.test(id);
const validUserId = id => typeof id === 'string' && /^[\da-f]{24}$/i.test(id);
const validDescription = (value, type) => value?.type === type &&
  typeof value.sdp === 'string' && value.sdp.length > 0 && value.sdp.length <= 24000;
const accepted = { ok: true };
const failure = error => ({ ok: false, error });
const publicProfile = user => ({
  userId: String(user._id),
  name: user.name,
  language: isSupportedLanguage(user.language) ? user.language : 'en'
});

function configureSignaling(io, { transcribe, translate, captions, push }) {
  const byId = new Map();
  const byUser = new Map();
  const logWrites = new Set();
  const callAttempts = new Map();
  const cloudSessions = new Set();
  const relayed = new Set();
  const relayLimit = process.env.TURN_RELAY_ONLY === 'true' ? 0 : Number(process.env.MAX_BACKUP_CALLS ?? 4) || 0;
  const relayBudget = backupBudget();
  const maxCloud = Math.max(1, Number(process.env.MAX_CLOUD_STREAMS) || 8);
  let quotaUntil = 0;
  let closing = false;

  function allowRing(key, limit) {
    const now = Date.now();
    let entry = callAttempts.get(key);
    if (!entry || now >= entry.expires) {
      entry = { count: 0, expires: now + 60000 };
      callAttempts.set(key, entry);
    }
    return ++entry.count <= limit;
  }
  const sweep = setInterval(() => {
    for (const [key, entry] of callAttempts) if (entry.expires <= Date.now()) callAttempts.delete(key);
  }, 60000);
  sweep.unref();

  function notify(call, event) {
    if (!call.devices?.length) return;
    const deadline = event === 'ring' ? call.ringUntil : Date.now() + RING_TIMEOUT_MS;
    push.notify(call.devices, call.id, event, deadline)
      .catch(error => console.warn('Call notification failed', error.name));
    if (event === 'cancel') call.devices = [];
  }

  const isOnline = id => Boolean(io.sockets.adapter.rooms.get(roomForUser(id))?.size);
  const publishPresence = id => io.to(presenceRoom(id)).emit('presence-change', { id, online: isOnline(id) });
  const emitTo = (participant, event, payload) => {
    if (participant.socketId) io.to(participant.socketId).emit(event, payload);
    else io.to(roomForUser(participant.profile.userId)).emit(event, payload);
  };

  function stopCaption(participant) {
    const caption = participant.caption;
    participant.caption = null;
    cloudSessions.delete(caption);
    caption?.stream?.close();
    caption?.decoder?.delete();
  }

  function finish(call, reason) {
    if (!byId.delete(call.id)) return;
    relayed.delete(call.id);
    clearTimeout(call.backupTimer);
    clearTimeout(call.timeout);
    notify(call, 'cancel');
    for (const p of [call.caller, call.callee]) {
      byUser.delete(p.profile.userId);
      clearTimeout(p.disconnectTimer);
      stopCaption(p);
      emitTo(p, 'call-ended', { id: call.id, reason });
    }

    if (!call.connectedAt) return;
    const from = call.caller.profile;
    const to = call.callee.profile;
    const write = CallLog.updateOne({ callId: call.id }, {
      $setOnInsert: {
        callId: call.id,
        callerId: from.userId,
        callerName: from.name,
        calleeId: to.userId,
        calleeName: to.name,
        fromLang: from.language,
        toLang: to.language,
        duration: Math.floor((Date.now() - call.connectedAt) / 1000),
        type: 'outgoing'
      }
    }, { upsert: true }).catch(err => console.error('Call history write failed', err.name))
      .finally(() => logWrites.delete(write));
    logWrites.add(write);
  }

  io.use(async (socket, next) => {
    try {
      const { id, exp } = verifyToken(socket.handshake.auth?.token);
      if ((socket.recovered && socket.data.userId !== id) || !await User.exists({ _id: id })) {
        return next(new Error('Sign in again'));
      }
      socket.data.userId = id;
      socket.data.expiresAt = exp * 1000;
      return next();
    } catch {
      return next(new Error('Sign in again'));
    }
  });

  io.on('connection', socket => {
    const userId = socket.data.userId;
    const expiry = setTimeout(() => socket.disconnect(true), socket.data.expiresAt - Date.now());
    expiry.unref();
    let tokens = 150;
    let refill = performance.now();
    socket.use(([event], next) => {
      const now = performance.now();
      tokens = Math.min(150, tokens + (now - refill) * 0.05);
      refill = now;
      tokens -= event === 'presence-refresh' || event === 'check-incoming' ? 15 : 1;
      if (tokens < 0) return socket.disconnect(true);
      next();
    });
    let lastRingAt = 0;
    let pendingRing;
    let presenceRequest = 0;
    let lastCaptionStart = 0;
    socket.join(roomForUser(userId));
    publishPresence(userId);

    function participantOf(call) {
      if (call?.caller.socketId === socket.id) return call.caller;
      if (call?.callee.socketId === socket.id) return call.callee;
      return null;
    }

    function active(id) {
      const call = byId.get(id);
      const me = participantOf(call);
      if (!me || call.phase !== 'accepted') return null;
      const peer = me === call.caller ? call.callee : call.caller;
      return { call, me, peer };
    }

    function respond(event, handler) {
      socket.on(event, (payload, reply) => {
        const send = typeof reply === 'function' ? reply : () => {};
        Promise.resolve().then(() => handler(payload || {}))
          .then(result => send(result || accepted))
          .catch(err => {
            console.error('Call action failed', event, err.name);
            send(failure('The call service is temporarily unavailable.'));
          });
      });
    }

    const refreshPresence = async () => {
      const request = ++presenceRequest;
      const contacts = await Contact.find({ userId }).select('contactUserId').limit(500).lean();
      if (!socket.connected || request !== presenceRequest) return;
      const ids = contacts.map(contact => String(contact.contactUserId));
      for (const room of socket.rooms) {
        if (room.startsWith('presence:')) socket.leave(room);
      }
      socket.join(ids.map(presenceRoom));
      socket.emit('presence-list', ids.filter(isOnline));
    };
    refreshPresence().catch(err => console.error('Presence lookup failed', err.name));
    respond('presence-refresh', refreshPresence);

    const returning = byUser.get(userId);
    const participant = participantOf(returning);
    if (participant) clearTimeout(participant.disconnectTimer);
    function replayIncoming() {
      const ringing = byUser.get(userId);
      if (ringing?.phase === 'ringing' && ringing.callee.profile.userId === userId) {
        socket.emit('incoming-call', { id: ringing.id, peer: ringing.caller.profile, offer: ringing.offer });
      }
    }
    replayIncoming();
    socket.on('check-incoming', replayIncoming);

    respond('call-start', async ({ id, to, offer }) => {
      if (closing) return failure('The call service is restarting.');
      if (!validCallId(id) || !validUserId(to) || to === userId || !validDescription(offer, 'offer')) {
        return failure('Unable to start this call.');
      }
      if (pendingRing || Date.now() - lastRingAt < 1500) return failure('Wait a moment before calling again.');
      lastRingAt = Date.now();
      if (!allowRing(userId, 12) || !allowRing(userId + ':' + to, 4)) {
        return failure('Too many calls. Wait a minute before trying again.');
      }
      if (!isOnline(to) && !push) return failure('This contact is offline.');
      const ring = { id, cancelled: false };
      pendingRing = ring;
      let contact, caller, callee, devices;
      try {
        [contact, caller, callee, devices] = await Promise.all([
          Contact.exists({ userId, contactUserId: to }),
          User.findById(userId).select('name language').lean(),
          User.findById(to).select('name language').lean(),
          push ? push.devicesFor(userId, to) : []
        ]);
      } finally {
        pendingRing = null;
      }
      if (ring.cancelled) return failure('The call was cancelled.');
      if (!contact || !caller || !callee) return failure('This call requires a saved contact.');
      if (!socket.connected || closing || (!isOnline(to) && !devices.length)) return failure('This contact is unavailable.');
      if (byId.has(id) || byUser.has(userId) || byUser.has(to)) return failure('Someone is already on a call.');
      const call = {
        id,
        devices,
        ringUntil: Date.now() + RING_TIMEOUT_MS,
        phase: 'ringing',
        caller: { socketId: socket.id, profile: publicProfile(caller) },
        callee: { profile: publicProfile(callee) },
        offer,
        generation: 0,
        sequence: 0,
        candidates: []
      };
      byId.set(id, call);
      byUser.set(userId, call);
      byUser.set(to, call);
      call.timeout = setTimeout(() => finish(call, 'unanswered'), RING_TIMEOUT_MS);
      emitTo(call.callee, 'incoming-call', { id, peer: call.caller.profile, offer });
      notify(call, 'ring');
      return { ok: true, peer: call.callee.profile };
    });

    respond('call-accept', ({ id, answer }) => {
      const call = byId.get(id);
      if (call?.phase !== 'ringing' || call.callee.profile.userId !== userId ||
          !validDescription(answer, 'answer')) return failure('This call is no longer available.');

      call.phase = 'accepted';
      notify(call, 'cancel');
      call.offer = null;
      call.callee.socketId = socket.id;
      clearTimeout(call.timeout);
      call.timeout = setTimeout(() => finish(call, 'unreachable'), 32000);
      socket.to(roomForUser(userId)).emit('incoming-cleared', { id });
      emitTo(call.caller, 'call-accepted', { id, peer: call.callee.profile, answer });
      for (const candidate of call.candidates) {
        emitTo(call.callee, 'call-ice', { id, generation: 0, candidate });
      }
      call.candidates = [];
    });

    socket.on('call-decline', payload => {
      const { id } = payload || {};
      const call = byId.get(id);
      if (call?.phase === 'ringing' && call.callee.profile.userId === userId) finish(call, 'declined');
    });

    socket.on('call-end', payload => {
      const { id } = payload || {};
      if (pendingRing && pendingRing.id === id) pendingRing.cancelled = true;
      const call = byId.get(id);
      if (participantOf(call)) finish(call, call.phase === 'ringing' ? 'cancelled' : 'ended');
    });

    respond('call-status', ({ id }) => {
      const call = byId.get(id);
      return participantOf(call) ? accepted : failure('The call has ended.');
    });

    function offerBackup(call) {
      if (!call.requestedBackup || !call.caller.key || !call.callee.key ||
          relayed.has(call.id) || relayed.size >= relayLimit) return;
      relayed.add(call.id);
      call.backupTimer = setTimeout(() => {
        if (!call.backupActive) relayed.delete(call.id);
      }, 10000);
      emitTo(call.caller, 'backup-offer', { id: call.id, key: call.callee.key });
      emitTo(call.callee, 'backup-offer', { id: call.id, key: call.caller.key });
    }

    socket.on('backup-key', payload => {
      const { id, key } = payload || {};
      const state = active(id);
      if (!state || state.me.key || typeof key !== 'string' || !/^[A-Za-z0-9+/]{87}=$/.test(key)) return;
      state.me.key = key;
      offerBackup(state.call);
    });
    socket.on('backup-request', payload => {
      const state = active(payload?.id);
      if (!state || !state.me.key) return;
      state.call.requestedBackup = true;
      offerBackup(state.call);
    });
    socket.on('backup-ready', async payload => {
      const state = active(payload?.id);
      if (!state || !relayed.has(state.call.id) || state.call.backupActive) return;
      state.me.backupReady = true;
      if (!state.peer.backupReady || state.call.activating) return;
      state.call.activating = true;
      const available = await relayBudget.available();
      state.call.activating = false;
      if (!available || !relayed.has(state.call.id) || byId.get(state.call.id) !== state.call) return;
      state.call.backupActive = true;
      clearTimeout(state.call.backupTimer);
      for (const p of [state.me, state.peer]) emitTo(p, 'backup-active', { id: state.call.id });
    });
    socket.on('backup-audio', (id, packet) => {
      const state = active(id);
      if (!state?.call.backupActive || (state.me.caption && state.me.profile.language !== state.peer.profile.language) ||
          typeof packet !== 'string' ||
          packet.length !== 892 || !/^[a-zA-Z0-9+/]{891}=$/.test(packet)) return;
      const budget = state.me.relayBudget ??= { bytesPerMs: 1, credit: 400, updatedAt: performance.now() };
      if (!consumeCredit(budget, 40)) return;
      if (!relayBudget.take()) return finish(state.call, 'backup-limit');
      io.sockets.sockets.get(state.peer.socketId)?.volatile.emit('backup-audio', id, packet);
    });

    socket.on('call-connected', payload => {
      const { id } = payload || {};
      const state = active(id);
      if (!state) return;
      const { call, me, peer } = state;
      me.connected = true;
      if (!call.connectedAt && peer.connected) {
        call.connectedAt = Date.now();
        clearTimeout(call.timeout);
        call.timeout = setTimeout(() => finish(call, 'limit'), MAX_CALL_MS);
      }
    });

    socket.on('call-ice', payload => {
      const { id, generation, candidate } = payload || {};
      const call = byId.get(id);
      const me = participantOf(call);
      if (!me || generation !== call.generation || typeof candidate?.candidate !== 'string' ||
          candidate.candidate.length > 2048) return;
      if (me.candidateGeneration !== generation) {
        me.candidateGeneration = generation;
        me.candidateCount = 0;
      }
      if (++me.candidateCount > MAX_CANDIDATES) return;
      if (call.phase === 'ringing') {
        call.candidates.push(candidate);
        return;
      }
      const peer = me === call.caller ? call.callee : call.caller;
      emitTo(peer, 'call-ice', { id, generation, candidate });
    });

    socket.on('call-recover', payload => {
      const { id } = payload || {};
      const state = active(id);
      if (!state || state.me !== state.call.callee) return;
      const now = Date.now();
      if (now - (state.me.lastRecovery || 0) < 2500) return;
      state.me.lastRecovery = now;
      emitTo(state.peer, 'call-recover', { id });
    });

    respond('call-reoffer', ({ id, generation, offer }) => {
      const state = active(id);
      if (!state || state.me !== state.call.caller || !validDescription(offer, 'offer') ||
          generation !== state.call.generation + 1 || state.call.awaitingAnswer) {
        return failure('Unable to reconnect this call.');
      }
      const now = Date.now();
      if (now - (state.call.lastOffer || 0) < 2500) return failure('A reconnect is already in progress.');
      state.call.lastOffer = now;
      state.call.generation = generation;
      state.call.awaitingAnswer = true;
      emitTo(state.peer, 'call-reoffer', { id, generation, offer });
    });

    respond('call-reanswer', ({ id, generation, answer }) => {
      const state = active(id);
      if (!state || state.me !== state.call.callee || !state.call.awaitingAnswer ||
          generation !== state.call.generation || !validDescription(answer, 'answer')) {
        return failure('Unable to reconnect this call.');
      }
      state.call.awaitingAnswer = false;
      emitTo(state.peer, 'call-reanswer', { id, generation, answer });
    });

    respond('caption-start', async ({ id, sampleRate, context, review }) => {
      const state = active(id);
      if (!captions || !state || !state.me.connected ||
          !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) {
        return failure('Voice translation is unavailable.');
      }
      const { call, me, peer } = state;
      if (process.env.FREE_MVP !== 'true' && !canTranscribe(me.profile.language)) {
        return failure('Voice translation is unavailable in your language.');
      }
      if (Date.now() < quotaUntil) return failure('Cloud translation is cooling down. Try on-device translation.');
      if (cloudSessions.size >= maxCloud) return failure('Cloud translation is busy. Try again shortly.');
      if (me.caption || Date.now() - lastCaptionStart < 1500) return failure('Wait a moment and try again.');
      lastCaptionStart = Date.now();
      const caption = { bytesPerMs: sampleRate * 2 / 1000, credit: sampleRate * 4, updatedAt: performance.now(), pending: 0 };
      me.caption = caption;
      cloudSessions.add(caption);
      const source = me.profile.language;
      const target = peer.profile.language;
      const topic = ['work', 'abroad'].includes(context) ? context : 'general';
      // Only reuse exact phrases within this speaker's active session.
      const recent = new Map();
      async function prepareTranslation(original, signal) {
        if (source === target) return { text: original, translated: false };
        const cached = recent.get(original);
        if (cached && !cached.signal?.aborted) return cached.task;
        const task = translate(original, source, target, signal, topic)
          .then(text => ({ text, translated: true }))
          .catch(error => {
            if (recent.get(original)?.task === task) recent.delete(original);
            if (error.code === 'QUOTA' || error.code === 'AUTH') throw error;
            return { text: original, translated: false };
          });
        if (recent.size >= 24) recent.delete(recent.keys().next().value);
        recent.set(original, { task, signal });
        return task;
      }
      try {
        if (process.env.FREE_MVP === 'true') {
          const { seconds } = await speechAllowance(userId);
          if (me.caption !== caption) return failure('Translation was stopped.');
          if (!seconds) {
            stopCaption(me);
            return failure('Daily online limit reached. Resets at midnight UTC.');
          }
          caption.budget = speechBudget(userId);
          caption.writes = Promise.resolve();
          caption.queuedMs = 0;
        }
        caption.stream = await transcribe({
          prepareTranslation,
          language: source,
          target,
          topic,
          sampleRate,
          onWarning(message) {
            if (me.caption === caption) socket.emit('caption-warning', { id, message });
          },
          async onText(transcript, signal, prepared) {
            if (me.caption !== caption || caption.pending >= 3) return;
            const original = transcript.slice(0, 1000);
            const sequence = ++call.sequence;
            caption.pending += 1;
            let text = original;
            let translated = false;
            try {
              ({ text, translated } = prepared || await prepareTranslation(original, signal));
            } catch (error) {
              if (error.code === 'QUOTA' && me.caption === caption) {
                quotaUntil = Date.now() + 60000;
                stopCaption(me);
                socket.emit('caption-error', { id, message: 'Free translation limit reached. Try later.' });
                return;
              }
              console.warn('Caption translation unavailable');
            } finally {
              caption.pending -= 1;
            }
            if (me.caption !== caption) return;
            // New speech supersedes an unconfirmed name. Never speak stale
            // offers after another phrase, a disconnect or a translation stop.
            if (caption.review) {
              socket.emit('review-expired', { id, sequence: caption.review });
              caption.review = null;
            }
            const base = { id, sequence, speaker: me.profile.name, source, target };
            socket.emit('caption-text', { ...base, yours: true, text: original, translated: false });
            if (translated && source === 'bn' && target === 'en' && (prepared?.review || needsReview(original, text))) {
              if (review !== true) {
                socket.emit('caption-warning', { id, message: 'Please repeat the name or update the app to check it.' });
                return;
              }
              caption.review = sequence;
              socket.timeout(12000).emit('caption-review', { id, sequence, original, text }, (error, approved) => {
                if (me.caption !== caption || caption.review !== sequence) return;
                caption.review = null;
                socket.emit('review-expired', { id, sequence });
                if (!error && approved === true && socket.connected) {
                  io.sockets.sockets.get(peer.socketId)?.emit('caption-text', {
                    ...base, yours: false, text, translated: true
                  });
                }
              });
              return;
            }
            if (!translated && source !== target) {
              socket.emit('caption-warning', { id, message: 'Translation unclear. Please say that again.' });
            }
            // Never substitute the speaker's transcript for a failed translation.
            io.sockets.sockets.get(peer.socketId)?.emit('caption-text', {
              ...base, yours: false, text: translated || source === target ? text : '', translated
            });
          },
          onError(error) {
            if (me.caption !== caption) return;
            if (error?.code === 'QUOTA') quotaUntil = Date.now() + 60000;
            stopCaption(me);
            const reasons = {
              QUOTA: 'Translation rate or quota limit reached. Try later.',
              AUTH: 'The translation service needs a valid server API token.'
            };
            socket.emit('caption-error', { id, message: reasons[error?.code] || 'Translation paused. Try turning it on again.' });
          }
        });
      } catch {
        if (me.caption === caption) stopCaption(me);
        return failure('Speech recognition is unavailable.');
      }
      if (me.caption !== caption) {
        caption.stream.close();
        return failure('Captions were stopped.');
      }
      return { ok: true, opus: sampleRate === 16000 };
    });

    function writeSpeech(id, caption, pcm, packet) {
      if (!caption.budget) return caption.stream.write(pcm, packet);
      const ms = pcm.length / caption.bytesPerMs;
      const live = () => active(id)?.me.caption === caption;
      function fail(message) {
        if (!live()) return;
        stopCaption(active(id).me);
        socket.emit('caption-error', { id, message });
      }
      caption.queuedMs += ms;
      if (caption.queuedMs > 3000) return fail('Online translation is busy. Please retry.');
      // Serialize reservations so simultaneous PCM and Opus packets cannot overspend.
      caption.writes = caption.writes.then(async () => {
        if (!live()) return;
        if (!await caption.budget.consume(ms)) {
          return fail('Daily online limit reached. Resets at midnight UTC.');
        }
        caption.queuedMs -= ms;
        if (live()) caption.stream.write(pcm, packet);
      }).catch(() => fail('Online translation is temporarily unavailable.'));
    }

    // Negotiate compressed frames separately so older apps can still send PCM.
    socket.on('caption-opus', (id, data) => {
      const caption = active(id)?.me.caption;
      if (!caption?.stream || caption.bytesPerMs !== 32 || typeof data !== 'string' ||
          data.length < 4 || data.length > 1704 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)) return;
      if (!consumeCredit(caption, 1280)) return;
      let pcm, packet;
      try {
        if (!caption.decoder) {
          const Opus = require('opusscript');
          caption.decoder = new Opus(16000, 1, Opus.Application.VOIP);
        }
        packet = Buffer.from(data, 'base64');
        pcm = caption.decoder.decode(packet);
      } catch {
        socket.emit('caption-use-pcm', { id });
        return;
      }
      if (pcm.length !== 1280) {
        socket.emit('caption-use-pcm', { id });
        return;
      }
      writeSpeech(id, caption, pcm, packet);
    });

    function consumeCredit(caption, bytes) {
      const now = performance.now();
      caption.credit = Math.min(caption.bytesPerMs * 2000, caption.credit + (now - caption.updatedAt) * caption.bytesPerMs * 1.2);
      caption.updatedAt = now;
      if (caption.credit < bytes) return false;
      caption.credit -= bytes;
      return true;
    }

    socket.on('caption-audio', (id, frame) => {
      const caption = active(id)?.me.caption;
      if (!caption?.stream || !Buffer.isBuffer(frame) || frame.length % 2 || frame.length > 24000) return;
      if (!frame.length || !consumeCredit(caption, frame.length)) return;
      writeSpeech(id, caption, frame);
    });

    socket.on('caption-stop', payload => {
      const { id } = payload || {};
      const state = active(id);
      if (state) stopCaption(state.me);
    });

    socket.on('disconnect', reason => {
      clearTimeout(expiry);
      publishPresence(userId);
      const call = byUser.get(userId);
      const me = participantOf(call);
      if (!me) return;
      stopCaption(me);
      if (reason === 'client namespace disconnect' || reason === 'server namespace disconnect' || closing) {
        finish(call, 'ended');
      } else {
        me.disconnectTimer = setTimeout(() => finish(call, 'disconnected'), SIGNAL_TIMEOUT_MS);
      }
    });
  });

  return async () => {
    closing = true;
    clearInterval(sweep);
    for (const call of byId.values()) finish(call, 'disconnected');
    await Promise.all(logWrites);
  };
}

module.exports = { configureSignaling };

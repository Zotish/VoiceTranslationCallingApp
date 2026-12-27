import { createCaptionCapture } from './captionCapture';

const banglaSetting = 'vt-bangla-stream-v1';

export function setBanglaEngine(enabled) {
  if (enabled) window.localStorage.setItem(banglaSetting, 'enabled');
  else window.localStorage.removeItem(banglaSetting);
}

export function banglaEnabled() {
  return Boolean(window.BanglaSpeech && window.localStorage.getItem(banglaSetting) === 'enabled');
}

function speechBridge(source, target) {
  if (source === 'bn' && target === 'en') return banglaEnabled() ? window.BanglaSpeech : window.DeviceSpeech;
  if (source === 'en' && target === 'bn') return window.DeviceSpeech;
}

// ML Kit output is never sent to the server for review. Keep risky
// translations on the speaker's phone until they explicitly approve.
export function checkBanglaPhrase(original, translated) {
  if (!/[a-z]/i.test(translated)) return 'repeat';
  // A time followed by an implausible noun can be an ASR error. Never
  // silently replace it with a guessed meeting, person or destination.
  if (/(?:সকালে|বিকেলে|দুপুরে|রাতে)\s+মৃত(?:্যুন)?\s+আছে/u.test(original)) return 'repeat';
  const negative = /(?:^|[\s\p{P}])(?:না|নেই|নাই|করিনি|করোনা|কোরোনা|করবেননা|হয়নি)(?=$|[\s\p{P}])/u.test(original);
  if (negative && !/\b(?:no|not|never|cannot|without|avoid)\b|n['’]t\b/i.test(translated)) return 'repeat';
  if (negative || /[০-৯0-9]/.test(original) || /\d/.test(translated) ||
      /\b(?:to|from|at|near|for|with|meet|call|in)\s+[A-Z][\w'-]+/.test(translated) ||
      /\b(?:invoice|payment|cancel|transfer|amount|visa|account|deadline|address)\b/i.test(translated) ||
      /(?:ইনভ|ইন্ভ|ক্যানসেল|ক্যান্সেল|বাতিল|স্থগিত|রিশিডিউল|টাকা|ক্লায়েন্ট|ক্লায়েন্ট|ঠিকানা|ভিসা|পেমেন্ট|মৃত|ঋণ|লোন)/u.test(original)) return 'review';
  return 'send';
}

export const canTranslateLocally = (source, target) => Boolean(speechBridge(source, target));

export function probeDeviceSpeech(source, target, done) {
  const bridge = speechBridge(source, target);
  if (bridge && bridge === window.BanglaSpeech) {
    // This bridge owns its recognizer and does not require an Android language pack.
    done(true);
    return;
  }
  if (!canTranslateLocally(source, target) || !bridge?.probe) {
    done(false);
    return;
  }
  const id = window.crypto.randomUUID();
  const timeout = setTimeout(() => finish(false), 4500);
  function cancel() {
    clearTimeout(timeout);
    window.removeEventListener('vt-local', handle);
    bridge.stop(id);
  }
  function finish(supported) {
    cancel();
    done(supported);
  }
  function handle({ detail }) {
    if (detail?.id === id && detail.type === 'support') finish(detail.value === 'available');
  }
  window.addEventListener('vt-local', handle);
  try { bridge.probe(id, source, target); }
  catch { finish(false); }
  return cancel;
}

export function startDeviceSpeech({ stream, source, target, onReady, onStatus, onPhrase, onError, setupOnly = false }) {
  const bridge = setupOnly ? window.BanglaSpeech : speechBridge(source, target);
  const bangla = Boolean(bridge && bridge === window.BanglaSpeech);
  if (!bridge || (setupOnly && !bangla)) throw new Error('Local speech unavailable.');
  const id = window.crypto.randomUUID();
  let closed = false;
  let ready = false;
  let capture;
  let lastSpeech = null;
  const timeout = setTimeout(() => fail('Offline setup timed out. Try again.'), bangla ? (setupOnly ? 900000 : 75000) : 185000);

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    window.removeEventListener('vt-local', handle);
    capture?.close();
    bridge.stop(id);
  }

  function fail(message) {
    if (closed) return;
    close();
    onError(message);
  }

  function handle({ detail }) {
    if (closed || detail?.id !== id) return;
    switch (detail.type) {
      case 'ready':
        clearTimeout(timeout);
        if (setupOnly) close();
        ready = true;
        onReady();
        break;
      case 'status': onStatus(detail.value); break;
      case 'error': fail(detail.value); break;
      case 'phrase':
        if (ready && !setupOnly && detail.value && detail.original) {
          onPhrase(detail.original, detail.value, detail.endMs > 0 ? detail.endMs : lastSpeech);
          lastSpeech = null;
        }
        break;
      default: break;
    }
  }

  window.addEventListener('vt-local', handle);
  try {
    if (setupOnly) {
      bridge.prepare(id);
      return { close };
    }
    capture = createCaptionCapture(stream, frame => {
      if (closed || !ready) return;
      const samples = new Int16Array(frame);
      let energy = 0;
      for (const sample of samples) energy += sample * sample;
      if (energy > samples.length * 180 ** 2) lastSpeech = performance.now();
      const encoded = btoa(String.fromCharCode(...new Uint8Array(frame)));
      if (bangla) bridge.frame(id, encoded, performance.now());
      else bridge.frame(id, encoded);
    }, { continuous: true });
    capture.ready.then(rate => {
      if (closed) return;
      if (rate !== 16000) return fail('This phone cannot supply 16 kHz audio for offline recognition.');
      bridge.start(id, source, target);
    }).catch(error => fail(error.message));
  } catch (error) {
    close();
    throw error;
  }
  return { close };
}

// Both endpoints opt into the protocol. Old clients can continue using the cloud.
export function bindTranslations(channel, onReady, onMessage, onTiming) {
  let ready = false;
  let lastSequence = 0;
  let sequence = 0;
  const pending = new Map();
  const hello = JSON.stringify({ type: 'hello' });
  channel.onopen = () => channel.send(hello);
  channel.onmessage = ({ data }) => {
    if (typeof data !== 'string' || data.length > 4096) return;
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (message?.type === 'hello') {
      if (!ready) {
        ready = true;
        onReady(true);
      }
      return;
    }
    if (message?.type === 'playing' && pending.has(message.sequence)) {
      const elapsed = performance.now() - pending.get(message.sequence);
      pending.delete(message.sequence);
      onTiming?.(Math.round(elapsed));
      return;
    }
    if (!ready || message?.type !== 'phrase' || !Number.isSafeInteger(message.sequence) ||
        message.sequence <= lastSequence || typeof message.text !== 'string' ||
        !message.text.trim() || message.text.length > 2000) return;
    lastSequence = message.sequence;
    onMessage({ ...message, onStart() {
      if (ready && channel.readyState === 'open') {
        channel.send(JSON.stringify({ type: 'playing', sequence: message.sequence }));
      }
    } });
  };
  channel.onclose = () => { ready = false; onReady(false); };
  if (channel.readyState === 'open') channel.send(hello);
  return {
    send(text, source, target, lastSpeech) {
      if (!ready || channel.readyState !== 'open' || channel.bufferedAmount > 16000 ||
          !text.trim() || text.length > 2000) return false;
      try {
        channel.send(JSON.stringify({ type: 'phrase', text, source, target, sequence: ++sequence }));
        if (Number.isFinite(lastSpeech)) {
          pending.set(sequence, lastSpeech);
          if (pending.size > 16) pending.delete(pending.keys().next().value);
        }
        return true;
      } catch {
        return false;
      }
    },
    close() {
      pending.clear();
      channel.onmessage = channel.onopen = channel.onclose = null;
      ready = false;
      channel.close();
    }
  };
}

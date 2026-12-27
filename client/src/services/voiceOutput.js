const locales = { bn: 'bn-BD', en: 'en-US', zh: 'zh-CN', hi: 'hi-IN', pt: 'pt-BR' };
let nextId = 0;

export function prepareVoice(language) {
  window.VoiceOutput?.prepare?.(locales[language] || language);
  window.speechSynthesis?.getVoices();
}

// Each call owns its queue. A late callback must never advance a different call.
export function voiceOutput(onPlaying, onError) {
  const native = window.VoiceOutput;
  const synth = window.speechSynthesis;
  const queue = [];
  let active = null;
  let closed = false;

  function finish(id, ok) {
    if (closed || active?.id !== id) return;
    clearTimeout(active.timer);
    active = null;
    onPlaying(false);
    if (!ok) {
      onError();
      playNext();
      return;
    }
    playNext();
  }

  function nativeResult({ detail }) {
    finish(detail.id, detail.ok);
  }

  function nativeStart({ detail }) {
    if (!closed && active?.id === detail) active.started();
  }

  function cancel() {
    if (native) native.stop();
    else synth?.cancel();
  }

  function playNext() {
    if (closed || active || !queue.length) return;
    const { text, target, onStart, device } = queue.shift();
    const lang = locales[target] || target;
    const id = ++nextId;
    const timeout = () => {
      if (closed || active?.id !== id) return;
      cancel();
      finish(id, false);
    };
    const duration = Math.max(20000, text.length * 200);
    function started() {
      if (closed || active?.id !== id) return;
      onStart?.();
      clearTimeout(active.timer);
      active.timer = setTimeout(timeout, duration);
    }
    active = { id, started, timer: setTimeout(timeout, 4500) };
    onPlaying(true);
    try {
      if (native) {
        if (device && target === 'en' && native.playOffline) native.playOffline(String(id), lang, text);
        else native.play(String(id), lang, text);
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang;
      const voices = synth.getVoices();
      const voice = voices.find(v => v.lang === lang) ||
        voices.find(v => v.lang.split(/[-_]/)[0] === target);
      if (voice) utterance.voice = voice;
      else if (voices.length) return finish(id, false);
      active.utterance = utterance;
      utterance.onstart = started;
      utterance.onend = () => finish(id, true);
      utterance.onerror = () => finish(id, false);
      synth.speak(utterance);
    } catch {
      finish(id, false);
    }
  }

  if (native) {
    window.addEventListener('vt-speech', nativeResult);
    window.addEventListener('vt-speech-start', nativeStart);
  }
  else synth?.getVoices();
  return {
    enqueue(message) {
      if (closed || message.yours || !message.translated || !message.text?.trim()) return;
      queue.push(message);
      playNext();
    },
    close() {
      closed = true;
      window.removeEventListener('vt-speech', nativeResult);
      window.removeEventListener('vt-speech-start', nativeStart);
      queue.length = 0;
      if (active) {
        clearTimeout(active.timer);
        cancel();
        onPlaying(false);
      }
    }
  };
}

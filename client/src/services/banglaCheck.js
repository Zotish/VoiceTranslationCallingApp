import { banglaEnabled, checkBanglaPhrase, startDeviceSpeech } from './localSpeech';
import { prepareVoice, voiceOutput } from './voiceOutput';

// One local utterance. No socket, call setup, storage, or cloud fallback.
export function checkOnPhone(update) {
  let closed = false;
  let stream, capture, timer, output;
  function releaseMic() {
    clearTimeout(timer);
    capture?.close();
    capture = null;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
  }
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('visibilitychange', visibility);
    releaseMic();
    output?.close();
  }
  function finish(message, details) {
    if (closed) return;
    close();
    update({ message, ...details, done: true });
  }
  function visibility() {
    if (document.hidden && (stream || output)) finish('Test stopped.');
  }
  async function run() {
    if (!banglaEnabled() || !window.VoiceOutput?.playOffline) {
      finish('Enable Bangla speech and update the Android app first.');
      return;
    }
    prepareVoice('en');
    update({ message: 'Preparing the microphone...' });
    timer = setTimeout(() => finish('Microphone permission timed out.'), 25000);
    const media = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    if (closed) return media.getTracks().forEach(track => track.stop());
    clearTimeout(timer);
    stream = media;
    if (document.hidden) return finish('Test stopped.');
    capture = startDeviceSpeech({
      stream, source: 'bn', target: 'en',
      onStatus: message => { if (!closed) update({ message }); },
      onError: message => finish(message),
      onReady() {
        if (closed) return;
        update({ message: 'Listening. Say one sentence in Bangla.' });
        timer = setTimeout(() => finish('No complete sentence. Please retry.'), 20000);
      },
      onPhrase(original, text, end) {
        if (closed || !stream) return;
        releaseMic();
        const action = checkBanglaPhrase(original, text);
        const details = { original, text, action };
        if (action === 'repeat') return finish('Unclear meaning. Try again.', { original, action });
        const error = () => finish('Install an offline English voice in Android and retry.', details);
        output = voiceOutput(playing => {
          if (!playing) queueMicrotask(() => finish('Test complete', details));
        }, error);
        output.enqueue({
          device: true, translated: true, target: 'en', text,
          onStart() {
            if (closed) return;
            const now = performance.now();
            if (Number.isFinite(end) && end > 0 && end < now) details.ms = Math.round(now - end);
            update({ message: 'Playing on this phone', ...details });
          }
        });
      }
    });
  }
  document.addEventListener('visibilitychange', visibility);
  run().catch(error => finish(error.name === 'NotAllowedError' ?
    'Allow microphone access to run a voice test.' : 'Could not start the offline voice test.'));
  return { close };
}

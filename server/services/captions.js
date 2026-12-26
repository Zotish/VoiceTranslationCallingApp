const { isSupportedLanguage } = require('./translation');

function canTranscribe(language) {
  return isSupportedLanguage(language) && language !== 'ur';
}

function openSpeechStream({ language, sampleRate, onText, onError }) {
  const params = new URLSearchParams({
    model: 'nova-3',
    language: 'multi',
    language_hint: language,
    encoding: 'linear16',
    sample_rate: String(sampleRate),
    channels: '1',
    smart_format: 'true',
    endpointing: '300'
  });
  const ws = new WebSocket('wss://api.deepgram.com/v1/listen?' + params, ['token', process.env.DEEPGRAM_API_KEY]);
  let opened = false;
  let closed = false;
  let keepAlive;

  function close() {
    closed = true;
    clearInterval(keepAlive);
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
  }

  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => {
      close();
      reject(new Error('Speech recognition timed out'));
    }, 4500);

    function failure() {
      if (closed) return;
      close();
      clearTimeout(deadline);
      if (opened) onError();
      else reject(new Error('Speech recognition is unavailable'));
    }

    ws.addEventListener('open', () => {
      if (closed) return;
      opened = true;
      clearTimeout(deadline);
      keepAlive = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 32768) {
          ws.send(JSON.stringify({ type: 'KeepAlive' }));
        }
      }, 3500);
      resolve({
        write(frame) {
          if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 32768) ws.send(frame);
        },
        close
      });
    });
    ws.addEventListener('message', ({ data }) => {
      if (closed || typeof data !== 'string') return;
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      const text = message.channel?.alternatives?.[0]?.transcript?.trim();
      if (message.type === 'Results' && message.is_final && text) onText(text);
    });
    ws.addEventListener('error', failure);
    ws.addEventListener('close', failure);
  });
}

module.exports = { canTranscribe, openSpeechStream };

async function infer(model, input, signal) {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const endpoint = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/ai/run/@cf/' + model;
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.CLOUDFLARE_API_TOKEN,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(input),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  });
  if (response.status === 429) throw Object.assign(new Error('Caption quota reached'), { code: 'QUOTA' });
  if (!response.ok) throw new Error('Caption provider unavailable');
  const data = await response.json();
  if (!data.success || !data.result) throw new Error('Invalid caption response');
  return data.result;
}

async function translate(text, source, target) {
  const result = await infer('meta/m2m100-1.2b', { text, source_lang: source, target_lang: target });
  if (!result.translated_text?.trim()) throw new Error('Missing translation');
  return result.translated_text.trim();
}

function wav(samples, rate) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]).toString('base64');
}

function openStream({ language, sampleRate, onText, onError }) {
  const controller = new AbortController();
  const { signal } = controller;
  let chunks = [];
  let bytes = 0;
  let voiced = 0;
  let previous;
  let timer;
  let pending = 0;
  let chain = Promise.resolve();

  function close() {
    clearTimeout(timer);
    controller.abort();
    chunks = [];
    previous = null;
  }

  function flush() {
    clearTimeout(timer);
    const phrase = voiced >= sampleRate * 0.3 ? Buffer.concat(chunks) : null;
    chunks = [];
    bytes = voiced = 0;
    if (!phrase || signal.aborted) return;
    if (pending >= 3) {
      close();
      onError(new Error('Speech processing is delayed'));
      return;
    }
    pending++;
    chain = chain.then(async () => {
      if (signal.aborted) return;
      const result = await infer('openai/whisper-large-v3-turbo', {
        audio: wav(phrase, sampleRate), language, task: 'transcribe'
      }, signal);
      if (!signal.aborted && result.text?.trim()) await onText(result.text.trim());
    }).catch(error => {
      if (!signal.aborted) {
        close();
        onError(error);
      }
    }).finally(() => { pending--; });
  }

  return {
    close,
    write(frame) {
      if (signal.aborted || !frame.length) return;
      // Keep one frame before speech and end each phrase at a pause or four seconds.
      let energy = 0;
      for (let i = 0; i < frame.length; i += 2) energy += frame.readInt16LE(i) ** 2;
      if (energy > 240 ** 2 * frame.length / 2) {
        if (previous) {
          chunks.push(previous);
          bytes += previous.length;
          previous = null;
        }
        voiced += frame.length;
        clearTimeout(timer);
        timer = setTimeout(flush, 450);
      } else if (!bytes) {
        previous = frame;
        return;
      }
      chunks.push(frame);
      bytes += frame.length;
      if (bytes >= sampleRate * 8) flush();
    }
  };
}

module.exports = { openStream, translate };

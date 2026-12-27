const WebSocket = require('ws');
const { openStream } = require('./cloudflare');

// Some hosted streaming endpoints silently default to English for unsupported tags.
const scripts = {
  hi: /\p{Script=Devanagari}/u, ta: /\p{Script=Tamil}/u,
  ar: /\p{Script=Arabic}/u, ru: /\p{Script=Cyrillic}/u, th: /\p{Script=Thai}/u,
  zh: /\p{Script=Han}/u, ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
  ko: /\p{Script=Hangul}/u
};

function connect(language, sampleRate) {
  const params = new URLSearchParams({
    language, encoding: 'linear16', sample_rate: String(sampleRate),
    channels: '1', interim_results: 'true', endpointing: '150', punctuate: 'true'
  });
  const url = 'wss://api.cloudflare.com/client/v4/accounts/' + process.env.CLOUDFLARE_ACCOUNT_ID +
    '/ai/run/@cf/deepgram/nova-3?' + params;
  return new WebSocket(url, {
    headers: { Authorization: 'Bearer ' + process.env.CLOUDFLARE_API_TOKEN },
    handshakeTimeout: 3000,
    maxPayload: 256 * 1024
  });
}

function startLiveSpeech(options, dial = connect) {
  const { language, sampleRate, onText, onError, onWarning, prepareTranslation } = options;
  // The deployed Cloudflare Nova endpoint rejects the bn tag (HTTP 400).
  if (['bn', 'ur'].includes(language) || process.env.STREAM_SPEECH === 'false') return openStream(options);
  const controller = new AbortController();
  const { signal } = controller;
  let socket;
  try { socket = dial(language, sampleRate); }
  catch { return openStream(options); }
  const bytesPerSecond = sampleRate * 2;
  let fallback;
  let lead = [];
  let buffer = [];
  let sent = 0;
  let quiet = 0;
  let watchdog;
  const predictions = new Map();
  let interim = '';
  let predictionTimer;
  let delivery = Promise.resolve();
  let pending = 0;
  let lastFinal = -1;
  let lastVoice = 0;
  const heartbeat = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN && !socket.bufferedAmount) {
      socket.send(JSON.stringify({ type: 'KeepAlive' }));
    }
  }, 4000);

  function disconnect() {
    clearInterval(heartbeat);
    clearTimeout(watchdog);
    clearTimeout(predictionTimer);
    if (socket.readyState <= WebSocket.OPEN) socket.close();
  }

  function close() {
    controller.abort();
    disconnect();
    fallback?.close();
    buffer = [];
    lead = [];
  }

  function fail(error) {
    if (signal.aborted) return;
    if (error.code === 'AUTH' || error.code === 'QUOTA') {
      close();
      onError(error);
    } else {
      onWarning('Missed a phrase. Please repeat.');
    }
  }

  function switchToBatch(reason) {
    if (signal.aborted || fallback) return;
    console.warn('Speech stream fallback', language, reason);
    fallback = openStream({
      ...options,
      onText: async (...args) => {
        await delivery;
        if (!signal.aborted) return onText(...args);
      }
    });
    disconnect();
    for (const frame of buffer) fallback.write(frame);
    buffer = [];
  }

  function prepare(text) {
    return prepareTranslation(text, signal).then(value => ({ value }), error => ({ error }));
  }

  // Final ASR adds sentence punctuation and capitalization after the interim words.
  // Keep questions and numbers distinct when deciding whether to reuse a prediction.
  const normalize = text => text.toLowerCase().replace(/([a-z])[.,!]+(?=\s|$)/g, '$1').trim();
  function predict() {
    if (!interim || signal.aborted || fallback || pending >= 3) return;
    const key = normalize(interim);
    if (predictions.has(key) || predictions.size >= 2) return;
    // Reserve the second request for the newest hypothesis at a speech boundary.
    if (predictions.size && quiet < bytesPerSecond * 0.08 && !/[.?!]$/.test(interim)) return;
    predictions.set(key, prepare(interim));
  }
  socket.on('message', raw => {
    if (signal.aborted || fallback) return;
    let packet;
    try { packet = JSON.parse(raw.toString()); } catch { return; }
    if (packet.type === 'Error' || packet.errors) return switchToBatch('provider error');
    const text = packet.channel?.alternatives?.[0]?.transcript?.trim().slice(0, 1000);
    if (!text || packet.type !== 'Results') return;
    if (scripts[language] && /\p{Letter}/u.test(text) && !scripts[language].test(text)) {
      if (packet.is_final) switchToBatch('unexpected transcript language');
      return;
    }
    if (!packet.is_final) {
      // Speak only a hypothesis confirmed by the final transcript.
      if (text !== interim) {
        interim = text;
        clearTimeout(predictionTimer);
        if (quiet >= bytesPerSecond * 0.08 || /[.?!]$/.test(text)) predict();
        else if (text.length >= 10) predictionTimer = setTimeout(predict, 100);
      }
      return;
    }
    const end = packet.start + packet.duration;
    if (Number.isFinite(end)) {
      if (end <= lastFinal) return;
      lastFinal = end;
    }
    clearTimeout(predictionTimer);
    interim = '';
    clearTimeout(watchdog);
    watchdog = null;
    buffer = [];
    sent = 0;
    const prediction = predictions.get(normalize(text));
    predictions.clear();
    if (pending >= 3) return onWarning('Translation is catching up. Please repeat.');
    const start = performance.now();
    const gap = Math.round(start - lastVoice);
    const task = prediction ? prediction.then(outcome => {
      if (outcome.error || outcome.value.translated || outcome.value.text === text) return outcome;
      return prepare(text);
    }) : prepare(text);
    pending++;
    delivery = delivery.then(async () => {
      const { value, error } = await task;
      if (signal.aborted) return;
      if (error) throw error;
      console.info('Stream timing (ms)', language, gap, Math.round(performance.now() - start));
      await onText(text, signal, value);
    }).catch(fail).finally(() => { pending--; });
  });

  socket.on('unexpected-response', (request, response) => {
    response.resume();
    if (response.statusCode === 429) return fail({ code: 'QUOTA' });
    switchToBatch(response.statusCode);
  });
  socket.on('error', () => switchToBatch('network'));
  socket.on('close', () => switchToBatch('closed'));
  socket.on('open', () => {
    if (signal.aborted || fallback) return;
    for (const frame of buffer) socket.send(frame);
  });

  return {
    close,
    write(frame) {
      if (signal.aborted || !frame.length) return;
      if (fallback) return fallback.write(frame);
      let energy = 0;
      for (let i = 0; i < frame.length; i += 2) energy += frame.readInt16LE(i) ** 2;
      if (energy > 180 ** 2 * frame.length / 2) {
        lastVoice = performance.now();
        quiet = 0;
        clearTimeout(watchdog);
        watchdog = null;
      } else if (!sent || quiet >= bytesPerSecond * 0.8) {
        lead.push(frame);
        if (lead.length > Math.min(10, Math.ceil(bytesPerSecond * 0.2 / frame.length))) lead.shift();
        return;
      } else {
        quiet += frame.length;
        if (quiet >= bytesPerSecond * 0.08) predict();
        // Start the timeout only after the recognizer has received a real pause.
        // Packet stalls during speech must not make us replay a partial sentence.
        if (quiet >= bytesPerSecond * 0.32 && !watchdog) {
          watchdog = setTimeout(() => switchToBatch('no final transcript'), 1050);
        }
      }
      for (const part of [...lead, frame]) {
        buffer.push(part);
        sent += part.length;
        if (socket.readyState === WebSocket.OPEN) socket.send(part);
      }
      lead = [];
      if (sent > bytesPerSecond * 10 || buffer.length > 300 || socket.bufferedAmount > bytesPerSecond * 2) {
        switchToBatch('stream backlog');
      }
    }
  };
}

module.exports = { startLiveSpeech };

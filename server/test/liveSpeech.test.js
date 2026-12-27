const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { startLiveSpeech } = require('../services/liveSpeech');

function setup(language = 'en') {
  const socket = new EventEmitter();
  const frames = [];
  const heard = [];
  const translated = [];
  socket.readyState = 1;
  socket.send = data => frames.push(data);
  socket.close = () => { socket.readyState = 3; };
  const stream = startLiveSpeech({
    language, sampleRate: 16000, onError: assert.fail, onWarning: assert.fail,
    prepareTranslation: async text => { translated.push(text); return { text, translated: true }; },
    onText: (text, signal, result) => heard.push(result.text)
  }, () => socket);
  const result = (text, final) => socket.emit('message', JSON.stringify({
    type: 'Results', is_final: final, start: 0, duration: 2,
    channel: { alternatives: [{ transcript: text }] }
  }));
  return { stream, result, frames, heard, translated, socket };
}

test('stream sends speech immediately, trims idle silence and only plays confirmed text once', async t => {
  const { stream, result, frames, heard, translated } = setup();
  t.after(stream.close);
  const silence = Buffer.alloc(3200);
  for (let i = 0; i < 40; i++) stream.write(silence);
  assert.equal(frames.length, 0);
  stream.write(Buffer.alloc(3200, 10));
  assert.equal(frames.length, 3);
  stream.write(silence);
  result('তোমার দিন কেমন গেল', false);
  assert.equal(heard.length, 0);
  result('তোমার দিন কেমন গেল', true);
  result('তোমার দিন কেমন গেল', true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(translated.length, 1);
  assert.deepEqual(heard, translated);
});

test('revised speech replaces interim text and closing cancels pending playback', async () => {
  const { stream, result, heard, socket } = setup();
  stream.write(Buffer.alloc(3200, 10));
  stream.write(Buffer.alloc(3200));
  result('তোমার দিন কেমন', false);
  result('তোমার দিন কেমন গেল?', true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(heard, ['তোমার দিন কেমন গেল?']);
  stream.close();
  assert.equal(socket.readyState, 3);
});

test('Bengali bypasses the rejected streaming endpoint and pins the requested language', () => {
  const stream = startLiveSpeech({ language: 'bn', sampleRate: 16000 }, assert.fail);
  stream.close();
});

test('a wrong-script Hindi final replays the buffered speech through language-pinned recognition', async t => {
  const request = t.mock.method(global, 'fetch', async (_, options) => {
    assert.equal(JSON.parse(options.body).language, 'hi');
    return Response.json({ success: true, result: { text: 'नमस्ते' } });
  });
  const { stream, result, heard, translated } = setup('hi');
  for (let i = 0; i < 5; i++) stream.write(Buffer.alloc(3200, 10));
  result('Wrong language', false);
  result('Wrong language', true);
  for (let i = 0; i < 6; i++) stream.write(Buffer.alloc(3200));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(heard, ['नमस्ते']);
  assert.deepEqual(translated, heard);
  stream.close();
});

test('confirmed non-English streams use the selected language without waiting for batch ASR', async () => {
  for (const [lang, phrase] of [['hi', 'नमस्ते'], ['es', 'Buenos días'], ['ar', 'مرحبا']]) {
    const { stream, result, heard } = setup(lang);
    result(phrase, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(heard, [phrase]);
    stream.close();
  }
});

test('slow network delivery alone does not switch speech models', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { socket, stream, result, heard } = setup();
  t.after(stream.close);
  stream.write(Buffer.alloc(1280, 10));
  t.mock.timers.tick(4000);
  assert.equal(socket.readyState, 1);
  for (let n = 0; n < 8; n++) stream.write(Buffer.alloc(1280));
  result('Complete sentence', true);
  t.mock.timers.tick(2000);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(heard, ['Complete sentence']);
  assert.equal(socket.readyState, 1);
});

test('the final punctuated text reuses a prepared translation and waits for confirmation', async t => {
  const { stream, result, translated, heard } = setup();
  t.after(stream.close);
  result('Yes I understand.', false);
  assert.equal(translated.length, 1);
  assert.equal(heard.length, 0);
  result('Yes, I understand.', true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(translated.length, 1);
  assert.equal(heard.length, 1);
});

test('an updated English hypothesis starts translating at the pause, before confirmation', async t => {
  const { stream, result, heard, translated } = setup();
  t.after(stream.close);
  stream.write(Buffer.alloc(1280, 10));
  stream.write(Buffer.alloc(1280));
  stream.write(Buffer.alloc(1280));
  result('Please call', false);
  result('Please call tomorrow', false);
  assert.deepEqual(translated, ['Please call', 'Please call tomorrow']);
  assert.deepEqual(heard, []);
  result('Please call tomorrow.', true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(translated.length, 2);
  assert.deepEqual(heard, ['Please call tomorrow']);
});

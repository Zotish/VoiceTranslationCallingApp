const test = require('node:test');
const assert = require('node:assert/strict');
const { openStream, translate } = require('../services/cloudflare');

test('a slow Bengali recognizer pins both attempts and cancels the late result', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    calls.push({ url, signal: options.signal, body: JSON.parse(options.body) });
    if (calls.length === 1) return new Promise(() => {});
    return Response.json({ success: true, result: { text: 'কেমন আছো?' } });
  });
  const heard = [];
  const stream = openStream({ language: 'bn', sampleRate: 16000, onText: text => heard.push(text),
    onError: assert.fail, onWarning: assert.fail });
  for (let i = 0; i < 12; i++) stream.write(Buffer.alloc(3200, i < 5 ? 10 : 0));
  t.mock.timers.tick(1100);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.language, 'bn');
  assert.equal(calls[0].body.language, 'bn');
  assert.equal(calls[1].body.audio, calls[0].body.audio);
  assert.equal(calls[1].body.initial_prompt, undefined);
  assert.equal(calls[0].signal.aborted, true);
  assert.deepEqual(heard, ['কেমন আছো?']);
  stream.close();
});

test('a stalled phrase cannot indefinitely block the next completed phrase', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  t.mock.method(global, 'fetch', async (_, { signal }) => {
    calls.push(signal);
    if (calls.length === 1) return new Promise(() => {});
    return Response.json({ success: true, result: { text: 'second' } });
  });
  const messages = [];
  const stream = openStream({ language: 'hi', sampleRate: 16000, onText: text => messages.push(text),
    onError: assert.fail, onWarning: () => messages.push('missed') });
  for (let i = 0; i < 24; i++) stream.write(Buffer.alloc(3200, i % 12 < 5 ? 10 : 0));
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(4900);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(messages, ['missed', 'second']);
  assert.equal(calls[0].aborted, true);
  stream.close();
});

test('silence is skipped, speech is sent as WAV and translated, then capture stops', async t => {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    calls.push([url, JSON.parse(options.body)]);
    return Response.json({ success: true, result: calls.length === 1 ? { text: 'হ্যালো' } : { choices: [{ message: { content: 'Hello' } }] } });
  });
  let result;
  const stream = openStream({
    language: 'bn', sampleRate: 16000,
    async onText(text) { result = await translate(text, 'bn', 'en'); },
    onError: assert.fail
  });
  for (let i = 0; i < 44; i++) stream.write(Buffer.alloc(3200));
  assert.equal(calls.length, 0);
  for (let i = 0; i < 39; i++) stream.write(Buffer.alloc(3200, 10));
  for (let i = 0; i < 7; i++) stream.write(Buffer.alloc(3200));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result, 'Hello');
  assert.equal(Buffer.from(calls[0][1].audio, 'base64').toString('ascii', 0, 4), 'RIFF');
  assert.equal(calls[1][1].messages[1].content, 'হ্যালো');
  stream.close();
  for (let i = 0; i < 40; i++) stream.write(Buffer.alloc(3200, 10));
  assert.equal(calls.length, 2);
});

test('a fast translation timeout uses the alternative model', async t => {
  const urls = [];
  t.mock.method(global, 'fetch', async url => {
    urls.push(url);
    if (urls.length === 1) throw new DOMException('late', 'TimeoutError');
    return Response.json({ success: true, result: { translated_text: 'ধন্যবাদ' } });
  });
  assert.equal(await translate('Thanks', 'en', 'bn'), 'ধন্যবাদ');
  assert.equal(urls.length, 2);
  assert.match(urls[1], /m2m100/);
});

test('discard a truncated translation rather than playing half a sentence', async t => {
  let n = 0;
  t.mock.method(global, 'fetch', async () => Response.json({ success: true, result: ++n === 1
    ? { choices: [{ finish_reason: 'length', message: { content: 'I will' } }] }
    : { translated_text: 'I will not go.' } }));
  assert.equal(await translate('আমি যাব না।', 'bn', 'en'), 'I will not go.');
  assert.equal(n, 2);
});

test('quota exhaustion stops transcription without paid fallback', async t => {
  const request = t.mock.method(global, 'fetch', async () => new Response(null, { status: 429 }));
  let failure;
  const stream = openStream({
    language: 'en', sampleRate: 16000, onText: assert.fail, onError(error) { failure = error; }
  });
  for (let i = 0; i < 40; i++) stream.write(Buffer.alloc(3200, 10));
  for (let i = 0; i < 7; i++) stream.write(Buffer.alloc(3200));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(failure.code, 'QUOTA');
  assert.equal(request.mock.callCount(), 1);
});

test('a gap in packet delivery and a short pause both preserve the phrase', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const request = t.mock.method(global, 'fetch', async () => Response.json({ success: true, result: { text: 'ok' } }));
  const stream = openStream({ language: 'bn', sampleRate: 16000, onText() {}, onError: assert.fail });
  const send = (n, byte) => {
    for (let i = 0; i < n; i++) stream.write(Buffer.alloc(3200, byte));
  };
  send(25, 10);
  t.mock.timers.tick(3500);
  send(5, 0);
  send(18, 10);
  send(7, 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(request.mock.callCount(), 2);
  assert.ok(request.mock.calls[0].arguments[1].signal.aborted);
  const body = JSON.parse(request.mock.calls[1].arguments[1].body);
  // The first short pause after sustained speech ends the phrase.
  assert.equal(Buffer.from(body.audio, 'base64').length, 44 + 49 * 3200);
  stream.close();
});

test('recognition retries a timeout once and delivers the phrase only once', async t => {
  let attempts = 0;
  t.mock.method(global, 'fetch', async () => {
    if (++attempts === 1) throw new DOMException('late', 'TimeoutError');
    return Response.json({ success: true, result: { text: 'hello' } });
  });
  const messages = [];
  const stream = openStream({ language: 'en', sampleRate: 16000,
    onText: text => messages.push(text), onError: assert.fail, onWarning: assert.fail });
  for (let i = 0; i < 10; i++) stream.write(Buffer.alloc(3200, i < 5 ? 10 : 0));
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.deepEqual(messages, ['hello']);
  assert.equal(attempts, 2);
  stream.close();
});

test('a failed phrase does not stop the next one', async t => {
  t.mock.method(global, 'fetch', async (url, options) =>
    Buffer.from(JSON.parse(options.body).audio, 'base64')[44] === 10 ? new Response(null, { status: 503 })
    : Response.json({ success: true, result: { text: 'recovered' } }));
  const messages = [];
  const stream = openStream({ language: 'en', sampleRate: 16000, onText: text => messages.push(text),
    onError: assert.fail, onWarning: () => messages.push('missed') });
  for (let phrase = 0; phrase < 2; phrase++) {
    for (let i = 0; i < 10; i++) stream.write(Buffer.alloc(3200, i < 5 ? 10 + phrase : 0));
  }
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.deepEqual(messages, ['missed', 'recovered']);
  stream.close();
});

test('overlapping recognition preserves the order of replies', async t => {
  const requests = [];
  t.mock.method(global, 'fetch', () => new Promise(resolve => requests.push(text =>
    resolve(Response.json({ success: true, result: { text } })))));
  const messages = [];
  const stream = openStream({ language: 'bn', sampleRate: 16000, onText: text => messages.push(text), onError: assert.fail });
  for (let phrase = 0; phrase < 2; phrase++) {
    for (let i = 0; i < 12; i++) stream.write(Buffer.alloc(3200, i < 5 ? 10 : 0));
  }
  assert.equal(requests.length, 2);
  requests[1]('second');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(messages, []);
  requests[0]('first');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(messages, ['first', 'second']);
  stream.close();
});

test('a slow first translation does not block the next request or reorder playback', async t => {
  let count = 0;
  t.mock.method(global, 'fetch', async () => Response.json({ success: true, result: { text: String(++count) } }));
  const pending = [];
  const heard = [];
  const stream = openStream({
    language: 'bn', sampleRate: 16000, onError: assert.fail,
    prepareTranslation: text => new Promise(resolve => pending.push(() => resolve('reply ' + text))),
    onText: (_, signal, translated) => heard.push(translated)
  });
  for (let i = 0; i < 24; i++) stream.write(Buffer.alloc(3200, i % 12 < 5 ? 10 : 0));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 2);
  pending[1]();
  pending[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(heard, ['reply 1', 'reply 2']);
  stream.close();
});

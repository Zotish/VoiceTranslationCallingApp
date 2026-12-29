const test = require('node:test');
const assert = require('node:assert/strict');
const { openStream, translate } = require('../services/cloudflare');
const { normalizeBangla, validEnglish, needsReview } = require('../services/bangla');

test('colloquial Bangla keeps names, numbers and negative instructions distinct', () => {
  assert.equal(normalizeBangla('আমি যামু।'), 'আমি যাব।');
  assert.equal(normalizeBangla('কল করোনা।'), 'কল কোরো না।');
  assert.equal(normalizeBangla('করোনা ভাইরাস'), 'করোনা ভাইরাস');
  assert.equal(validEnglish('কানশেল করোনা।', 'Cancel it due to Corona.'), false);
  assert.equal(validEnglish('ক্যানসেল, কোরো না।', 'The meeting is cancelled, not corona.'), false);
  for (const text of ['মিটিং, কোরোনা,', 'cancel,করোনা…', 'মিটিং কোরোনা!', 'কোরোনা, প্লিজ']) {
    assert.equal(validEnglish(normalizeBangla(text), 'The meeting is cancelled.'), false);
  }
  assert.equal(validEnglish('ক্যানসেল কোরো না।', "Don't cancel the meeting."), true);
  assert.equal(needsReview('আমি বাসায় যাব', 'I will go to Bashundhara tomorrow.'), true);
  assert.equal(needsReview('কাল সকালে মিটিং আছে', 'Mithun is coming tomorrow morning.'), true);
  assert.equal(needsReview('কাল সকালে মিটিং আছে', 'There is a meeting tomorrow morning.'), false);
  assert.equal(needsReview('আমি বাসায় যাব', 'I will go home tomorrow.'), false);
  assert.equal(needsReview('Rahim কে ফোন দিন', 'Call Rahim.'), false);
  assert.equal(needsReview('তুমি কেমন আছ?', 'You are not well.'), true);
  assert.equal(needsReview('Rahim কে ইনভয়েস দিন', 'Send the invoice to Rahim.'), true);
  assert.equal(normalizeBangla('করিমকে ৫০০ পাঠামু'), 'করিমকে ৫০০ পাঠাব');
  assert.equal(validEnglish('আজ ৫০০ পাঠাব না।', 'I will send 500 today.'), false);
  assert.equal(validEnglish('আমি কালকে অফিসে যাব', 'I will go to the office today.'), false);
  assert.equal(validEnglish('আমি কালকে অফিসে যাব', 'I will go to the office tomorrow.'), true);
  assert.equal(validEnglish('আজ ৫০০ পাঠাব না।', 'I will not send 50 today.'), false);
  assert.equal(validEnglish('আজ ৫০০ পাঠাব না।', "I won't send 500 today."), true);
});

test('a dropped negative must not reach speech, including on the backup model', async t => {
  const responses = [{ response: 'Cancel the call.' }, { translated_text: 'Cancel the call.' }];
  t.mock.method(global, 'fetch', async () => Response.json({ success: true, result: responses.shift() }));
  await assert.rejects(translate('কল ক্যানসেল কোরোনা', 'bn', 'en'), /Meaning check/);
  assert.equal(responses.length, 0);
});

test('ambiguous spoken commands are never sent to either translation model', async t => {
  const fetch = t.mock.method(global, 'fetch', assert.fail);
  await assert.rejects(translate('আজকের মিটুতা কেন্শেল, কোরোনা,', 'bn', 'en'), /Unclear negative/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(normalizeBangla('কল কোরোনা।'), 'কল কোরো না।');
});

test('an uncertain result does not become an invented spoken translation', async t => {
  const fetch = t.mock.method(global, 'fetch', async () => Response.json({ success: true, result: { response: '[UNCLEAR]' } }));
  await assert.rejects(translate('অস্পষ্ট', 'bn', 'en'), { code: 'UNCLEAR' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('low confidence Bangla retries with default beam width before translating', async t => {
  const inputs = [];
  const heard = [];
  t.mock.method(global, 'fetch', async (_, { body }) => {
    inputs.push(JSON.parse(body));
    const first = inputs.length === 1;
    return Response.json({ success: true, result: { text: first ? 'uncertain' : 'ready', segments: [
      { avg_logprob: first ? -1.1 : -0.2 }
    ] } });
  });
  const stream = openStream({ language: 'bn', sampleRate: 16000,
    onText: text => heard.push(text), onWarning: assert.fail, onError: assert.fail });
  for (let i = 0; i < 12; i++) stream.write(Buffer.alloc(3200, i < 5 ? 10 : 0));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(inputs[0].beam_size, 3);
  assert.equal(inputs[1].beam_size, undefined);
  assert.deepEqual(heard, ['ready']);
  stream.close();
});

test('Bangla reuses Opus packets and retries WAV if the provider rejects Ogg', async t => {
  const inputs = [];
  const heard = [];
  t.mock.method(global, 'fetch', async (_, { body }) => {
    const input = JSON.parse(body);
    inputs.push(Buffer.from(input.audio, 'base64'));
    assert.match(input.initial_prompt, /মিটিং/);
    return inputs.length === 1 ? new Response(null, { status: 415 }) :
      Response.json({ success: true, result: { text: 'ইনভয়েস' } });
  });
  const stream = openStream({ language: 'bn', sampleRate: 16000, topic: 'work',
    onText: text => heard.push(text), onWarning: assert.fail, onError: assert.fail });
  for (let i = 0; i < 30; i++) stream.write(Buffer.alloc(1280, i < 14 ? 10 : 0), Buffer.alloc(160, 42));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(inputs[0].toString('ascii', 0, 4), 'OggS');
  assert.ok(inputs[0].includes(Buffer.from('OpusHead')));
  assert.equal(inputs[1].toString('ascii', 0, 4), 'RIFF');
  assert.equal(inputs[1].length, 44 + 16 * 1280);
  assert.ok(inputs[0].length < inputs[1].length / 4);
  assert.deepEqual(heard, ['ইনভয়েস']);
  stream.close();
});

test('work calls request Banglish support without supplying earlier conversations', async t => {
  t.mock.method(global, 'fetch', async (_, { body }) => {
    const { messages } = JSON.parse(body);
    assert.equal(messages.length, 2);
    assert.match(messages[0].content, /Banglish/);
    assert.match(messages[0].content, /deadlines/);
    assert.equal(messages[1].content, 'আজকে meeting হবে না');
    return Response.json({ success: true, result: { response: 'There is no meeting today.' } });
  });
  assert.equal(await translate('আজকে meeting হবে না', 'bn', 'en', undefined, 'work'), 'There is no meeting today.');
});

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

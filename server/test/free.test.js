const test = require('node:test');
const assert = require('node:assert/strict');
const { openStream, translate } = require('../services/cloudflare');

test('silence is skipped, speech is sent as WAV and translated, then capture stops', async t => {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    calls.push([url, JSON.parse(options.body)]);
    return Response.json({ success: true, result: calls.length === 1 ? { text: 'হ্যালো' } : { translated_text: 'Hello' } });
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
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result, 'Hello');
  assert.equal(Buffer.from(calls[0][1].audio, 'base64').toString('ascii', 0, 4), 'RIFF');
  assert.deepEqual(calls[1][1], { text: 'হ্যালো', source_lang: 'bn', target_lang: 'en' });
  stream.close();
  for (let i = 0; i < 40; i++) stream.write(Buffer.alloc(3200, 10));
  assert.equal(calls.length, 2);
});

test('quota exhaustion stops transcription without paid fallback', async t => {
  const request = t.mock.method(global, 'fetch', async () => new Response(null, { status: 429 }));
  let failure;
  const stream = openStream({
    language: 'en', sampleRate: 16000, onText: assert.fail, onError(error) { failure = error; }
  });
  for (let i = 0; i < 40; i++) stream.write(Buffer.alloc(3200, 10));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(failure.code, 'QUOTA');
  assert.equal(request.mock.callCount(), 1);
});

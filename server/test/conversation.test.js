const { test } = require('node:test');
const assert = require('node:assert/strict');
const { conversation, uncertain, englishConversation } = require('../services/conversation');
const { openStream } = require('../services/cloudflare');
const { createBanglaWorker } = require('../services/banglaWorker');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('English feedback preserves negation, object, question and qualification', () => {
  assert.equal(englishConversation('Yes. I can hear you clearly.'), 'হ্যাঁ, আমি আপনাকে স্পষ্টভাবে শুনতে পাচ্ছি।');
  assert.equal(englishConversation('No, I cannot see them.'), 'না, আমি তাদেরকে দেখতে পাচ্ছি না।');
  assert.equal(englishConversation('My flight was bad. Thanks.'), 'আমার ফ্লাইটটা খারাপ ছিল। ধন্যবাদ।');
  for (const phrase of ['I can hear you?', 'Yes, I cannot hear you.', 'I can see her now', 'My day was great but long']) {
    assert.equal(englishConversation(phrase), null);
  }
});

test('conversation slots preserve roles, time, polarity and regional inflections', () => {
  const examples = [
    ['আপনি কি আমারে শুনতে পাচ্ছেন', 'Can you hear me?', false],
    ['তুমিকি আমাকে শুন্তে পাতছো।', 'Can you hear me?', false],
    ['তুমি কেমো নাছো।', 'How are you?', false],
    ['পেমেন্ট পাইছি।', 'I received the payment.', true],
    ['আমি সকালে আটটায় তোমাকে মেসেজ পাথাভো না', 'I will not send the message to you at 8 AM.', true],
    ['তুমি কি আমা কি শুন্তে পাতছো।', 'Can you hear me?', false],
    ['আজকের মিটুটা কেন্শেল, কোরোনা,', "Please do not cancel today's meeting.", true],
    ['আমিকাল কে আফিসে জামো', 'I will go to the office tomorrow.', false],
    ['আমি কাল কে আফিসে জামু।', 'I will go to the office tomorrow.', false],
    ['তুমি কি আমাদের দেখতে পাচ্ছ', 'Can you see us?', false],
    ['আজকে তুমার দিন কেমন গেল?', 'How was your day today?', false],
    ['আমি কালকে অফিসে যামু', 'I will go to the office tomorrow.', false],
    ['আমি আজ বাসায় ফিরমু না', 'I will not return home today.', true],
    ['আমি পেমেন্ট পাইনি', 'I have not received the payment.', true],
    ['আজকের মিটিংটা ক্যানসেল করো না', "Please do not cancel today's meeting.", true],
    ['অর্ডারটি কনফার্ম করবেন', 'Please confirm the order.', true],
    ['আমি কাল দুপুরে তিনটা লাজেন তোকে ইনভোস পাঠাব', 'I will send the invoice to the client tomorrow at 3 PM.', true],
    ['আমি কাল দুপুর তিনতাজ লাজেন্টকে ইন্ভয়েশ পাথাবো।', 'I will send the invoice to the client tomorrow at 3 PM.', true],
    ['কাল কে শোকালে মিতুন আছে।', 'There is a meeting tomorrow morning.', true],
    ['আমি আজ সকালে দশটায় তোমাকে ফাইলটা পাঠাবো না', 'I will not send the file to you today at 10 AM.', true],
    ['আমি আগামীকাল বিকেলে পাঁচটায় টিমকে রিপোর্ট পাঠামু', 'I will send the report to the team tomorrow at 5 PM.', true],
    ['কালকে সকালে মৃত আছে', 'There is a meeting tomorrow morning.', true]
  ];
  for (const [text, english, review] of examples) {
    assert.deepEqual(conversation(text), { text: english, review, translated: true }, text);
  }
  for (const phrase of ['আমি কালকে বাসা থেকে যাব', 'আমি আজ রহিমকে ফাইল পাঠাব', 'আমি বাসায় যাব?',
    'সকালে মৃত ব্যক্তি আছে', 'আজকের মিটিং ক্যানসেল করো না প্লিজ', 'আমি বিকেলে দশটায় ফাইল পাঠাব']) {
    assert.equal(conversation(phrase), null, phrase);
  }
  assert.ok(uncertain('আমি কালকে অফিসের জাম'));
});

test('a fast preview never speaks a command before a late negative', async t => {
  t.mock.method(global, 'fetch', assert.fail);
  const heard = [];
  const words = ['কল ক্যানসেল করো', 'কল ক্যানসেল করো না'];
  const fastSpeech = { create() { return {
    write() {}, close() {}, finish: async () => words.shift()
  }; } };
  const stream = openStream({ language: 'bn', sampleRate: 16000, fastSpeech,
    onText: (_, signal, result) => heard.push(result), onError: assert.fail });
  const write = (n, value) => {
    for (let i = 0; i < n; ++i) stream.write(Buffer.alloc(1280, value));
  };
  write(15, 9);
  write(6, 0);
  await tick();
  assert.equal(heard.length, 0);
  write(6, 9);
  write(15, 0);
  await tick();
  assert.deepEqual(heard, [{ text: 'Please do not cancel the call.', translated: true, review: true }]);
  stream.close();
});

test('a second mid-phrase pause does not disable the final recognizer', async t => {
  t.mock.method(global, 'fetch', assert.fail);
  const heard = [];
  const words = ['আমি', 'আমি কালকে', 'আমি কালকে বাসায় যামু'];
  const fastSpeech = { create() { return {
    write() {}, close() {}, finish: async () => words.shift()
  }; } };
  const stream = openStream({ language: 'bn', sampleRate: 16000, fastSpeech,
    onText: (_, signal, result) => heard.push(result), onError: assert.fail });
  for (const n of [3, 4, 16]) {
    for (let i = 0; i < 13; i++) stream.write(Buffer.alloc(1280, 9));
    for (let i = 0; i < n; i++) stream.write(Buffer.alloc(1280));
  }
  await tick();
  assert.deepEqual(heard, [{ text: 'I will go home tomorrow.', translated: true, review: false }]);
  stream.close();
});

test('a delayed local result can still win after the fallback starts without duplicate speech', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let finish;
  const result = new Promise(resolve => { finish = resolve; });
  const fetch = t.mock.method(global, 'fetch', async (_, { signal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
  const heard = [];
  const stream = openStream({ language: 'bn', sampleRate: 16000,
    fastSpeech: { create: () => ({ write() {}, close() {}, finish: () => result }) },
    onText: (_, signal, prepared) => heard.push(prepared.text), onError: assert.fail });
  for (let i = 0; i < 30; i++) stream.write(Buffer.alloc(1280, i < 14 ? 10 : 0));
  t.mock.timers.tick(450);
  await tick();
  assert.equal(fetch.mock.callCount(), 1);
  finish('আমি বাসায় যামু');
  await tick();
  assert.ok(fetch.mock.calls[0].arguments[1].signal.aborted);
  assert.deepEqual(heard, ['I will go home.']);
  stream.close();
});

test('worker is bounded, isolates sources, drops cancelled audio and terminates', { timeout: 40000 }, async t => {
  const worker = createBanglaWorker();
  t.after(() => worker.stop());
  worker.start();
  for (let i = 0; i < 300 && !worker.ready; ++i) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(worker.ready);
  const a = worker.create(), b = worker.create();
  assert.equal(worker.create(), null);
  a.write(Buffer.alloc(1280));
  a.close();
  assert.equal(await a.finish(), null);
  const c = worker.create();
  assert.ok(c);
  b.close();
  c.close();
  worker.stop();
  assert.equal(worker.create(), null);
});

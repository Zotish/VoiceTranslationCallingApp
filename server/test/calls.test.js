const assert = require('node:assert/strict');
const { createHash, createHmac, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const test = require('node:test');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../index');
const { getIceConfig } = require('../services/ice');
const { createPush } = require('../services/push');
const { backupBudget } = require('../services/backupBudget');
const { speechAllowance, speechBudget } = require('../services/speechBudget');

function nextEvent(socket, name, filter = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(name, receive);
      reject(new Error('Timed out waiting for ' + name));
    }, 4000);
    function receive(payload) {
      if (!filter(payload)) return;
      clearTimeout(timeout);
      socket.off(name, receive);
      resolve(payload);
    }
    socket.on(name, receive);
  });
}

test('TURN config uses expiring signed credentials', () => {
  const keys = ['TURN_URLS', 'TURN_SHARED_SECRET', 'TURN_RELAY_ONLY'];
  const previous = keys.map(key => process.env[key]);
  try {
    process.env.TURN_URLS = 'turn:relay.example.test:3478,turns:relay.example.test:443?transport=tcp';
    process.env.TURN_SHARED_SECRET = 'test-secret';
    process.env.TURN_RELAY_ONLY = 'true';
    const config = getIceConfig('test-user');
    const relay = config.iceServers[1];
    assert.equal(config.iceTransportPolicy, 'relay');
    assert.equal(relay.urls.length, 2);
    assert.match(relay.username, /^\d+:test-user$/);
    assert.ok(Number(relay.username.split(':')[0]) > Date.now() / 1000);
    assert.equal(relay.credential, createHmac('sha1', 'test-secret').update(relay.username).digest('base64'));
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
});

test('two authenticated callers can ring, reconnect media, share captions, and read one call record', { timeout: 35000 }, async t => {
  const database = await MongoMemoryServer.create();
  let app;
  const sockets = [];
  t.after(async () => {
    await app?.shutdownCalls();
    sockets.forEach(socket => socket.disconnect());
    await app?.io.close();
    await mongoose.disconnect();
    await database.stop();
  });
  await mongoose.connect(database.getUri());
  const fixture = randomUUID();
  const consumers = [speechBudget(fixture, 1), speechBudget(fixture, 1)];
  const reservations = await Promise.all(consumers.map(c => c.consume(40)));
  assert.equal(reservations.filter(Boolean).length, 1);
  const winner = consumers[reservations.indexOf(true)];
  assert.equal(await winner.consume(4960), true);
  assert.equal(await winner.consume(40), false);
  assert.equal(await speechBudget(fixture, 1).consume(40), false);
  const usage = await speechAllowance(fixture);
  assert.equal(usage.dailySeconds - usage.seconds, 5);
  const speechFrames = [];
  const providers = new Map();
  const alerts = [];
  const push = createPush({
    FCM_ANDROID_CONFIG: JSON.stringify({ appId: 'test', projectId: 'fixture', apiKey: 'test', senderId: '123' }),
    FCM_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'fixture', client_email: 'test@example.test', private_key: 'fixture' })
  });
  push.notify = async (devices, id, event) => alerts.push([devices.length, id, event]);
  app = createServer({
    push,
    captionsEnabled: true,
    transcribe: async ({ language, onText, onError }) => {
      providers.set(language, onError);
      return {
        write(frame) {
          speechFrames.push({ language, bytes: frame.length });
          onText(frame[0] === 2 ? 'place' : frame[0] === 1 ? 'private phrase' : language === 'bn' ? 'Bangla phrase' : 'English phrase');
        },
        close() {}
      };
    },
    translate: async (text, from, to) => {
      if (text === 'private phrase') throw new Error('Mock provider failure');
      if (text === 'place') return 'Travel to London.';
      return to + ' caption for ' + text;
    }
  });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const release = await (await fetch(base + '/api/android/latest')).json();
  const apk = await fetch(base + '/api/android/download');
  assert.equal(apk.status, 200);
  assert.ok(release.versionCode > 5);
  assert.equal(createHash('sha256').update(Buffer.from(await apk.arrayBuffer())).digest('hex'), release.sha256);

  async function api(path, { token, data, method } = {}) {
    const response = await fetch(base + '/api' + path, {
      method: method || (data ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: data && JSON.stringify(data)
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  const register = async (name, language) => {
    const response = await api('/auth/register', {
      data: { name, language, email: name.toLowerCase() + '@example.test', password: 'test-password' }
    });
    assert.equal(response.status, 201);
    return response.body;
  };
  const caller = await register('Caller', 'bn');
  const callee = await register('Callee', 'en');
  const profile = await api('/auth/profile', { token: caller.token, method: 'PUT', data: { name: 'Caller One' } });
  assert.equal(profile.body.name, 'Caller One');
  assert.equal((await api('/auth/me', { token: caller.token })).body.id, caller.user.id);
  assert.equal((await api('/calls/config')).status, 401);
  assert.equal((await api('/calls/allowance')).status, 401);
  assert.equal((await api('/contacts', { token: caller.token, data: { email: callee.user.email } })).status, 201);
  const path = '/calls/notifications';
  const registration = { token: callee.token, method: 'PUT', data: { installation: randomUUID(), token: randomUUID() } };
  assert.equal((await api(path)).status, 401);
  assert.deepEqual((await api(path, { token: caller.token })).body, { config: push.config });
  assert.equal((await api(path, { ...registration, data: {} })).status, 400);
  assert.equal((await api(path, registration)).status, 204);
  registration.data.token = randomUUID();
  assert.equal((await api(path, registration)).status, 204);
  assert.deepEqual(await push.devicesFor(caller.user.id, callee.user.id), []);
  assert.equal((await api('/contacts', { token: callee.token, data: { email: caller.user.email } })).status, 201);
  assert.equal((await api('/contacts', { token: caller.token })).body[0].canRing, true);

  const denied = connect(base, { transports: ['websocket'], reconnection: false });
  sockets.push(denied);
  assert.match((await nextEvent(denied, 'connect_error')).message, /sign in/i);

  const open = account => {
    const socket = connect(base, { auth: { token: account.token }, transports: ['websocket'], reconnectionDelay: 200 });
    sockets.push(socket);
    return socket;
  };
  const a = open(caller);
  await nextEvent(a, 'connect');
  const id = randomUUID();
  const request = (socket, event, data) => socket.timeout(4500).emitWithAck(event, { id, ...data });
  const offer = { type: 'offer', sdp: 'offer fixture' };
  const answer = { type: 'answer', sdp: 'answer fixture' };
  assert.equal((await request(a, 'call-start', { to: callee.user.id, offer })).ok, true);
  assert.deepEqual(alerts, [[1, id, 'ring']]);
  const b = open(callee);
  const invite = nextEvent(b, 'incoming-call');
  const busyTab = open(callee);
  const secondInvite = nextEvent(busyTab, 'incoming-call');
  assert.equal((await invite).peer.userId, caller.user.id);
  assert.equal((await secondInvite).id, id);

  const firstCandidate = { candidate: 'candidate fixture', sdpMid: '0' };
  a.emit('call-ice', { id, generation: 0, candidate: firstCandidate });
  const gotCandidate = nextEvent(b, 'call-ice');
  const accepted = nextEvent(a, 'call-accepted');
  const cleared = nextEvent(busyTab, 'incoming-cleared');
  assert.equal((await request(b, 'call-accept', { answer })).ok, true);
  assert.deepEqual(alerts[1], [1, id, 'cancel']);
  assert.equal((await api(path, { ...registration, method: 'DELETE' })).status, 204);
  assert.deepEqual(await push.devicesFor(caller.user.id, callee.user.id), []);
  assert.deepEqual((await accepted).answer, answer);
  assert.deepEqual((await gotCandidate).candidate, firstCandidate);
  assert.equal((await cleared).id, id);
  assert.equal((await request(busyTab, 'call-status')).ok, false);
  a.emit('call-connected', { id });
  b.emit('call-connected', { id });

  const keyA = Buffer.alloc(65, 1).toString('base64');
  const keyB = Buffer.alloc(65, 2).toString('base64');
  const offerA = nextEvent(a, 'backup-offer');
  const offerB = nextEvent(b, 'backup-offer');
  a.emit('backup-key', { id, key: keyA });
  a.emit('backup-request', { id });
  b.emit('backup-key', { id, key: keyB });
  assert.equal((await offerA).key, keyB);
  assert.equal((await offerB).key, keyA);
  const activated = nextEvent(a, 'backup-active');
  a.emit('backup-ready', { id });
  b.emit('backup-ready', { id });
  await activated;
  const audio = once(b, 'backup-audio', { signal: AbortSignal.timeout(3000) });
  const frame = Buffer.alloc(668, 9).toString('base64');
  busyTab.emit('backup-audio', id, Buffer.alloc(668, 7).toString('base64'));
  a.emit('backup-audio', id, frame);
  assert.deepEqual(await audio, [id, frame]);

  assert.equal((await request(a, 'caption-start', { sampleRate: 16000, review: true })).opus, true);
  assert.equal((await request(b, 'caption-start', { sampleRate: 16000 })).ok, true);
  const receivedA = nextEvent(a, 'caption-text', event => !event.yours);
  const receivedB = nextEvent(b, 'caption-text', event => !event.yours);
  let leaked = false;
  b.on('backup-audio', () => { leaked = true; });
  a.emit('backup-audio', id, frame);
  const Opus = require('opusscript');
  const encoder = new Opus(16000, 1, Opus.Application.VOIP);
  const packet = encoder.encode(Buffer.alloc(1280), 640);
  encoder.delete();
  a.emit('caption-opus', id, packet.toString('base64'));
  b.emit('caption-audio', id, Buffer.alloc(3200));
  const toA = await receivedA;
  const toB = await receivedB;
  assert.equal(toA.text, 'bn caption for English phrase');
  assert.equal(toB.text, 'en caption for Bangla phrase');
  assert.equal('original' in toA, false);
  assert.equal('original' in toB, false);
  assert.equal(leaked, false);
  assert.equal(speechFrames.length, 2);
  assert.equal(speechFrames.find(frame => frame.language === 'bn').bytes, 1280);
  const failed = nextEvent(a, 'caption-text', event => !event.yours);
  b.emit('caption-audio', id, Buffer.alloc(3200, 1));
  const missing = await failed;
  assert.equal(missing.translated, false);
  assert.equal(missing.text, '');
  assert.equal('original' in missing, false);
  const reviews = [];
  b.on('caption-text', value => { if (value.text === 'Travel to London.') reviews.push(value); });
  for (const approved of [false, true]) {
    const check = once(a, 'caption-review', { signal: AbortSignal.timeout(3500) });
    a.emit('caption-audio', id, Buffer.alloc(3200, 2));
    const [proposed, reply] = await check;
    assert.equal(proposed.text, 'Travel to London.');
    assert.equal(reviews.length, 0);
    const resolved = nextEvent(a, 'review-expired');
    const sent = approved && nextEvent(b, 'caption-text', value => value.text === proposed.text);
    reply(approved);
    await resolved;
    if (sent) await sent;
    assert.equal(reviews.length, Number(approved));
  }
  const paused = nextEvent(a, 'caption-error');
  providers.get('bn')({ code: 'QUOTA' });
  assert.match((await paused).message, /quota/);
  assert.match((await request(a, 'caption-start', { sampleRate: 16000 })).error, /cooling down/);
  assert.ok((await request(a, 'call-status')).ok);

  const oldSocketId = b.id;
  const reconnected = nextEvent(b, 'connect');
  b.io.engine.close();
  await reconnected;
  assert.equal(b.id, oldSocketId);
  assert.equal((await request(b, 'call-status')).ok, true);
  const newOffer = nextEvent(b, 'call-reoffer');
  assert.equal((await request(a, 'call-reoffer', { generation: 1, offer })).ok, true);
  assert.equal((await newOffer).generation, 1);
  const newAnswer = nextEvent(a, 'call-reanswer');
  assert.equal((await request(b, 'call-reanswer', { generation: 1, answer })).ok, true);
  assert.equal((await newAnswer).generation, 1);

  const ended = nextEvent(b, 'call-ended');
  a.emit('call-end', { id });
  assert.equal((await ended).reason, 'ended');
  await app.shutdownCalls();
  for (const account of [caller, callee]) {
    const history = await api('/calls/history', { token: account.token });
    assert.equal(history.status, 200);
    assert.equal(history.body.length, 1);
    assert.equal(history.body[0].callId, id);
  }
  // One block was already reserved by the backup connection.
  assert.equal(await backupBudget(1).available(), false);
  const extra = backupBudget(2);
  assert.ok(await extra.available());
  for (let i = 0; i < 800; i++) assert.ok(extra.take());
  assert.equal(extra.take(), false);
  assert.equal(await extra.available(), false);
});

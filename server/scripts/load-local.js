// Isolated signaling benchmark. Never target a supplied URL, database or provider.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const { io } = require('socket.io-client');
process.env.JWT_SECRET = randomUUID();
const { createServer } = require('../index');
const User = require('../models/User');
const Contact = require('../models/Contact');
const CallLog = require('../models/CallLog');

async function main() {
  const pairs = Number(process.argv[2] || 25);
  assert(Number.isInteger(pairs) && pairs > 0 && pairs <= 100);
  const db = await MongoMemoryServer.create();
  const sockets = [];
  let app;
  const wait = async (socket, event) => {
    const [data] = await once(socket, event, { signal: AbortSignal.timeout(10000) });
    return data;
  };
  try {
    await mongoose.connect(db.getUri());
    const users = await User.insertMany(Array.from({ length: pairs * 2 }, (_, i) => ({
      name: 'Fixture ' + i, email: i + '@example.test', password: randomUUID()
    })));
    const calls = Array.from({ length: pairs }, (_, i) => ({
      id: randomUUID(), userId: users[2 * i].id, contactUserId: users[2 * i + 1].id
    }));
    await Contact.insertMany(calls.map(({ userId, contactUserId }) => ({ userId, contactUserId })));
    app = createServer({ captionsEnabled: false, push: null });
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const url = 'http://127.0.0.1:' + app.server.address().port;
    for (const { id } of users) {
      const token = jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '5m' });
      sockets.push(io(url, { auth: { token }, transports: ['websocket'], reconnection: false }));
    }
    await Promise.all(sockets.map(s => wait(s, 'connect')));
    const times = await Promise.all(calls.map(async ({ id, contactUserId }, i) => {
      const a = sockets[2 * i], b = sockets[2 * i + 1];
      const start = performance.now();
      const invite = wait(b, 'incoming-call');
      const accepted = wait(a, 'call-accepted');
      const request = (socket, event, data) => socket.timeout(10000).emitWithAck(event, { id, ...data });
      assert.ok((await request(a, 'call-start', { to: contactUserId, offer: { type: 'offer', sdp: 'fixture' } })).ok);
      assert.equal((await invite).id, id);
      assert.ok((await request(b, 'call-accept', { answer: { type: 'answer', sdp: 'fixture' } })).ok);
      assert.equal((await accepted).id, id);
      const elapsed = performance.now() - start;
      const ice = [wait(a, 'call-ice'), wait(b, 'call-ice')];
      for (const socket of [a, b]) {
        socket.emit('call-connected', { id });
        socket.emit('call-ice', { id, generation: 0, candidate: { candidate: 'fixture' } });
      }
      for (const item of await Promise.all(ice)) assert.equal(item.id, id);
      return elapsed;
    }));
    await Promise.all(calls.map(async ({ id }, i) => {
      const ended = wait(sockets[2 * i + 1], 'call-ended');
      sockets[2 * i].emit('call-end', { id });
      assert.equal((await ended).id, id);
    }));
    await app.shutdownCalls();
    assert.equal(await CallLog.countDocuments(), pairs);
    times.sort((a, b) => a - b);
    const ms = p => Math.round(times[Math.ceil(p * times.length) - 1]);
    console.log({ clients: sockets.length, pairs, offerToAcceptMs: { p50: ms(.5), p95: ms(.95) } });
  } finally {
    sockets.forEach(s => s.disconnect());
    await app?.shutdownCalls();
    await app?.io.close();
    await mongoose.disconnect();
    await db.stop();
  }
}

main().catch(error => { console.error(error.name, error.message); process.exitCode = 1; });

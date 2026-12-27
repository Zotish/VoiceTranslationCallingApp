// @vitest-environment node
import { afterEach, expect, test, vi } from 'vitest';
import { backupAudio, backupKeys } from './backupAudio';
import { createCaptionCapture } from './captionCapture';

vi.mock('./captionCapture', () => ({ createCaptionCapture: vi.fn() }));
afterEach(() => vi.unstubAllGlobals());

test('backup plays once only on the opposite side and honors the gated track', async () => {
  const played = [];
  vi.stubGlobal('MediaStream', class { constructor([track]) { this.track = track; } });
  vi.stubGlobal('AudioContext', class {
    currentTime = 0;
    resume() {}
    async close() {}
    createBuffer() { return { duration: 0.04, getChannelData: () => new Float32Array(640) }; }
    createBufferSource() { return { connect() {}, start() { played.push(true); } }; }
  });
  createCaptionCapture.mockImplementation((stream, send) => {
    stream.track.send = send;
    return { ready: Promise.resolve(16000), close: vi.fn() };
  });
  const a = await backupKeys();
  const b = await backupKeys();
  const sent = [];
  const sides = [];
  for (const outgoing of [true, false]) {
    const key = outgoing ? await a.connect(b.publicKey) : await b.connect(a.publicKey);
    const track = { enabled: true };
    const socket = {
      connected: true, io: { engine: { writeBuffer: [] } },
      on(_, fn) { this.receive = fn; }, off: vi.fn(),
      volatile: { emit: (_, id, data) => sent.push([id, data]) }
    };
    const audio = backupAudio({ socket, id: 'call', outgoing, track, key, onFailure: message => { throw Error(message); } });
    await audio.ready;
    audio.activate();
    sides.push({ track, socket, audio });
  }
  const [caller, receiver] = sides;
  const frame = new Int16Array(640).fill(2000).buffer;
  await caller.track.send(frame);
  expect(sent).toHaveLength(1);
  await caller.socket.receive(...sent[0]);
  expect(played).toHaveLength(0);
  await receiver.socket.receive(...sent[0]);
  await receiver.socket.receive(...sent[0]);
  expect(played).toHaveLength(1);
  caller.track.enabled = false;
  await caller.track.send(frame);
  expect(sent).toHaveLength(1);
  for (const { audio } of sides) audio.close();
});

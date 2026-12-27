import { createCaptionCapture } from './captionCapture';

const curve = { name: 'ECDH', namedCurve: 'P-256' };
const encode = bytes => btoa(String.fromCharCode(...bytes));
const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));

// Per-call ephemeral keys. Like the WebRTC offer, peer identity relies on
// authenticated signaling. The relay forwards ciphertext, never PCM.
export async function backupKeys() {
  const pair = await crypto.subtle.generateKey(curve, false, ['deriveKey']);
  const publicKey = encode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  return {
    publicKey,
    async connect(remote) {
      const peer = await crypto.subtle.importKey('raw', decode(remote), curve, false, []);
      return crypto.subtle.deriveKey({ name: 'ECDH', public: peer }, pair.privateKey,
        { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }
  };
}

// One 40 ms frame, mono 16 kHz, 8-bit logarithmic companding.
function pack(frame) {
  const samples = new Int16Array(frame);
  const bytes = new Uint8Array(640);
  let peak = 0;
  for (let i = 0; i < bytes.length; i++) {
    const value = samples[Math.floor(i * samples.length / bytes.length)];
    peak = Math.max(peak, Math.abs(value));
    bytes[i] = (value < 0 ? 128 : 0) | Math.round(127 * Math.log1p(Math.abs(value) * 255 / 32768) / Math.log(256));
  }
  return peak >= 100 ? bytes : null;
}

export function backupAudio({ socket, id, outgoing, track, key, onFailure }) {
  const output = new AudioContext();
  const context = side => new TextEncoder().encode(id + (side ? ':caller' : ':callee'));
  const sendContext = context(outgoing);
  const receiveContext = context(!outgoing);
  let active = false;
  let closed = false;
  let nextAt = 0;
  let sent = 0;
  let received = 0;
  let pending = 0;
  const ok = () => active && !closed && track.enabled && socket.connected;

  async function send(frame) {
    if (!ok() || pending >= 3 || socket.io.engine.writeBuffer.length > 4) return;
    const samples = pack(frame);
    if (!samples) return;
    pending++;
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      new DataView(iv.buffer).setUint32(8, ++sent);
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: sendContext }, key, samples);
      const packet = new Uint8Array(12 + data.byteLength);
      packet.set(iv);
      packet.set(new Uint8Array(data), 12);
      if (ok()) socket.volatile.emit('backup-audio', id, encode(packet));
    } catch {
      if (!closed) onFailure('Backup audio could not be sent.');
    } finally { pending--; }
  }

  async function receive(callId, frame) {
    if (!active || closed || callId !== id || typeof frame !== 'string' || frame.length !== 892) return;
    try {
      const packet = decode(frame);
      const seq = new DataView(packet.buffer).getUint32(8);
      const pcm = await crypto.subtle.decrypt({
        name: 'AES-GCM', iv: packet.subarray(0, 12), additionalData: receiveContext
      }, key, packet.subarray(12));
      if (closed || seq <= received || pcm.byteLength !== 640) return;
      received = seq;
      const buffer = output.createBuffer(1, 640, 16000);
      const samples = buffer.getChannelData(0);
      new Uint8Array(pcm).forEach((b, i) => {
        samples[i] = ((256 ** ((b & 127) / 127) - 1) / 255) * (b & 128 ? -1 : 1);
      });
      if (nextAt - output.currentTime > 0.25) return;
      if (nextAt < output.currentTime) nextAt = output.currentTime + 0.075;
      const source = output.createBufferSource();
      source.buffer = buffer;
      source.connect(output.destination);
      source.start(nextAt);
      nextAt += buffer.duration;
    } catch { /* Drop invalid frames without terminating the call. */ }
  }

  // Read only the same gated copy used by WebRTC, never the recognition track.
  let capture;
  try {
    capture = createCaptionCapture(new MediaStream([track]), send, { continuous: true });
  } catch (error) {
    output.close();
    throw error;
  }
  socket.on('backup-audio', receive);
  return {
    ready: Promise.all([capture.ready, output.resume()]),
    activate() { active = true; },
    close() {
      closed = true;
      socket.off('backup-audio', receive);
      capture.close();
      output.close().catch(() => {});
    }
  };
}

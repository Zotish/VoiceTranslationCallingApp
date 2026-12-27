import { afterEach, expect, test, vi } from 'vitest';
import { createPeerCall, routeMicrophone } from './peerCall';
import { getCallConfig } from './api';

vi.mock('./api', () => ({ getCallConfig: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

test('a network handoff reuses ICE settings and merges duplicate restart requests', async () => {
  const outbound = { stop: vi.fn() };
  const track = { enabled: true, clone: () => outbound, stop: vi.fn() };
  const media = { getTracks: () => [track], getAudioTracks: () => [track] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => media } });
  vi.stubGlobal('MediaStream', class {});
  const pc = {
    signalingState: 'stable', connectionState: 'connected', close: vi.fn(),
    addTrack: vi.fn(), createDataChannel: label => ({ label, close: vi.fn() }),
    createOffer: vi.fn(async () => ({ type: 'offer', sdp: 'fixture' })),
    setLocalDescription: async offer => { pc.localDescription = offer; }
  };
  vi.stubGlobal('RTCPeerConnection', class { constructor() { return pc; } });
  getCallConfig.mockResolvedValueOnce({ rtc: { iceServers: [] } });
  const socket = { connected: true, timeout: () => socket, emitWithAck: vi.fn(async () => ({ ok: true })) };
  const call = createPeerCall({ id: 'id', outgoing: true, socket, onState: vi.fn(), onPeer: vi.fn() });
  try {
    await call.start('peer');
    call.setTranslationOnly(true);
    await call.restart();
    await call.restart();
    expect(getCallConfig).toHaveBeenCalledOnce();
    expect(pc.createOffer).toHaveBeenCalledTimes(2);
    expect(pc.createOffer).toHaveBeenLastCalledWith({ iceRestart: true });
    expect(outbound.enabled).toBe(false);
  } finally { call.close(); }
});

test('translation gates the WebRTC copy through mute and restores it only on request', () => {
  const outbound = { enabled: true, stop: vi.fn() };
  const microphone = { enabled: true, clone: () => outbound };
  const pc = { addTrack: vi.fn() };
  vi.stubGlobal('MediaStream', class {
    constructor(tracks) { this.tracks = tracks; }
  });
  const route = routeMicrophone(pc, microphone);
  expect(pc.addTrack.mock.calls[0][0]).toBe(outbound);
  expect(pc.addTrack.mock.calls[0][1].tracks).toEqual([outbound]);
  expect(outbound.enabled).toBe(true);
  route.setTranslationOnly(true);
  expect(outbound.enabled).toBe(false);
  expect(microphone.enabled).toBe(true);
  route.setMuted(true);
  expect(microphone.enabled).toBe(false);
  route.setMuted(false);
  expect(microphone.enabled).toBe(true);
  expect(outbound.enabled).toBe(false);
  route.setMuted(true);
  route.setTranslationOnly(false);
  expect(outbound.enabled).toBe(false);
  route.setMuted(false);
  expect(outbound.enabled).toBe(true);
  route.close();
  expect(outbound.stop).toHaveBeenCalledOnce();
});

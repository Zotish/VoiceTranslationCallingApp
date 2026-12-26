import { afterEach, expect, test, vi } from 'vitest';
import { routeMicrophone } from './peerCall';

afterEach(() => vi.unstubAllGlobals());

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

import { afterEach, expect, test, vi } from 'vitest';
import { checkOnPhone } from './banglaCheck';
import { startDeviceSpeech } from './localSpeech';

vi.mock('./localSpeech', async original => ({
  ...await original(), banglaEnabled: () => true, startDeviceSpeech: vi.fn()
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function fixture() {
  const stop = vi.fn(), close = vi.fn(), update = vi.fn();
  const stream = { getTracks: () => [{ stop }] };
  const native = { play: vi.fn(), playOffline: vi.fn(), stop: vi.fn() };
  vi.stubGlobal('VoiceOutput', native);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
  startDeviceSpeech.mockReturnValue({ close });
  const job = checkOnPhone(update);
  return { job, stop, close, native, update };
}

test('offline test releases the mic before English speech and uses the playback callback for timing', async () => {
  const { stop, close, native, update } = fixture();
  await Promise.resolve();
  const capture = startDeviceSpeech.mock.calls[0][0];
  capture.onReady();
  capture.onPhrase('আমি যাব', 'I will go', 1);
  expect(stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(native.play).not.toHaveBeenCalled();
  expect(native.playOffline).toHaveBeenCalledOnce();
  const id = Number(native.playOffline.mock.calls[0][0]);
  expect(update.mock.lastCall[0].ms).toBeUndefined();
  window.dispatchEvent(new CustomEvent('vt-speech-start', { detail: id }));
  expect(update.mock.lastCall[0].ms).toBeGreaterThan(0);
  window.dispatchEvent(new CustomEvent('vt-speech', { detail: { id, ok: true } }));
  await Promise.resolve();
  expect(update.mock.lastCall[0].done).toBe(true);
});

test('a late permission grant cannot restart a cancelled microphone', async () => {
  const { stop, job } = fixture();
  job.close();
  await Promise.resolve();
  expect(stop).toHaveBeenCalledOnce();
  expect(startDeviceSpeech).not.toHaveBeenCalled();
});

test('the test never plays an instruction with missing negation', async () => {
  const { native, update, stop } = fixture();
  await Promise.resolve();
  startDeviceSpeech.mock.calls[0][0].onPhrase('যাবে না', 'Go.', 1);
  expect(native.playOffline).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledOnce();
  expect(update.mock.lastCall[0].action).toBe('repeat');
});

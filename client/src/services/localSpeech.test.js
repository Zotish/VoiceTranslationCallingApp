import { afterEach, expect, test, vi } from 'vitest';
import { bindTranslations, probeDeviceSpeech, startDeviceSpeech } from './localSpeech';
import { createCaptionCapture } from './captionCapture';

vi.mock('./captionCapture', () => ({ createCaptionCapture: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('a phone without offline Bangla is detected without starting audio capture', () => {
  const native = { probe: vi.fn(), start: vi.fn(), stop: vi.fn() };
  vi.stubGlobal('DeviceSpeech', native);
  const done = vi.fn();
  probeDeviceSpeech('bn', 'en', done);
  const id = native.probe.mock.calls[0][0];
  const report = (id, value) => window.dispatchEvent(new CustomEvent('vt-local', {
    detail: { type: 'support', id, value }
  }));
  report('stale', 'available');
  expect(done).not.toHaveBeenCalled();
  report(id, 'unavailable');
  report(id, 'available');
  expect(done).toHaveBeenCalledExactlyOnceWith(false);
  expect(native.start).not.toHaveBeenCalled();
  expect(native.stop).toHaveBeenCalledWith(id);
});

test('two direct channels exchange translations and acknowledge only spoken results', () => {
  const a = { readyState: 'connecting', bufferedAmount: 0, close: vi.fn() };
  const b = { ...a };
  a.send = vi.fn(data => b.onmessage({ data }));
  b.send = vi.fn(data => a.onmessage({ data }));
  const receive = vi.fn();
  const timing = vi.fn();
  const caller = bindTranslations(a, vi.fn(), vi.fn(), timing);
  const callee = bindTranslations(b, vi.fn(), receive);
  expect(caller.send('Hello', 'bn', 'en')).toBe(false);
  a.readyState = b.readyState = 'open';
  a.onopen();
  b.onopen();
  expect(caller.send('Hello', 'bn', 'en', performance.now())).toBe(true);
  expect(receive).toHaveBeenCalledTimes(1);
  expect(timing).not.toHaveBeenCalled();
  receive.mock.calls[0][0].onStart();
  expect(timing).toHaveBeenCalledTimes(1);
  b.onmessage({ data: a.send.mock.calls[1][0] });
  b.onmessage({ data: 'invalid' });
  expect(receive).toHaveBeenCalledTimes(1);
  caller.close();
  callee.close();
  expect(caller.send('late', 'bn', 'en')).toBe(false);
});

test('only an active device session can process PCM or deliver a phrase', async () => {
  const native = { start: vi.fn(), stop: vi.fn(), frame: vi.fn() };
  vi.stubGlobal('DeviceSpeech', native);
  const close = vi.fn();
  createCaptionCapture.mockReturnValue({ ready: Promise.resolve(16000), close });
  const onPhrase = vi.fn();
  const capture = startDeviceSpeech({
    stream: {}, source: 'en', target: 'bn', onReady: vi.fn(), onStatus: vi.fn(), onError: vi.fn(), onPhrase
  });
  await Promise.resolve();
  const id = native.start.mock.calls[0][0];
  const audio = createCaptionCapture.mock.calls[0][1];
  const say = (type, session = id) => window.dispatchEvent(new CustomEvent('vt-local', {
    detail: { type, id: session, original: 'Hello', value: 'হ্যালো' }
  }));
  const frame = new Int16Array(640).fill(500).buffer;
  audio(frame);
  expect(native.frame).not.toHaveBeenCalled();
  say('ready');
  audio(frame);
  expect(native.frame).toHaveBeenCalledTimes(1);
  say('phrase', 'stale');
  expect(onPhrase).not.toHaveBeenCalled();
  say('phrase');
  expect(onPhrase).toHaveBeenCalledWith('Hello', 'হ্যালো', expect.any(Number));
  capture.close();
  say('phrase');
  audio(frame);
  expect(onPhrase).toHaveBeenCalledTimes(1);
  expect(native.frame).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledOnce();
  expect(native.stop).toHaveBeenCalledWith(id);
});

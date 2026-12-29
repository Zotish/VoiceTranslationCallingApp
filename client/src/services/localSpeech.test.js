import { afterEach, expect, test, vi } from 'vitest';
import { bindTranslations, probeDeviceSpeech, startDeviceSpeech, checkBanglaPhrase, setBanglaEngine, preloadBangla } from './localSpeech';
import { createCaptionCapture } from './captionCapture';

vi.mock('./captionCapture', () => ({ createCaptionCapture: vi.fn() }));

afterEach(() => {
  setBanglaEngine(false);
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('prewarming is opt-in, direction-specific and never starts audio or a download', () => {
  const bridge = { prepare: vi.fn(), start: vi.fn(), preload: vi.fn() };
  vi.stubGlobal('BanglaSpeech', bridge);
  preloadBangla('bn', 'en');
  setBanglaEngine(true);
  preloadBangla('en', 'bn');
  preloadBangla('bn', 'hi');
  expect(bridge.preload).not.toHaveBeenCalled();
  preloadBangla('bn', 'en');
  expect(bridge.preload).toHaveBeenCalledOnce();
  expect(bridge.prepare).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
  expect(createCaptionCapture).not.toHaveBeenCalled();
});

test('Bangla works without an Android speech service and setup never opens a microphone', () => {
  const native = { prepare: vi.fn(), start: vi.fn(), frame: vi.fn(), stop: vi.fn() };
  vi.stubGlobal('BanglaSpeech', native);
  const support = vi.fn();
  probeDeviceSpeech('bn', 'en', support);
  expect(support).toHaveBeenCalledExactlyOnceWith(false);
  expect(native.prepare).not.toHaveBeenCalled();
  const ready = vi.fn();
  startDeviceSpeech({ source: 'bn', target: 'en', setupOnly: true, onReady: ready });
  const id = native.prepare.mock.calls[0][0];
  window.dispatchEvent(new CustomEvent('vt-local', { detail: { id, type: 'ready' } }));
  expect(ready).toHaveBeenCalledOnce();
  expect(native.stop).toHaveBeenCalledWith(id);
  expect(createCaptionCapture).not.toHaveBeenCalled();
  setBanglaEngine(true);
  probeDeviceSpeech('bn', 'en', support);
  expect(support).toHaveBeenLastCalledWith(true);
  probeDeviceSpeech('en', 'bn', support);
  expect(support).toHaveBeenLastCalledWith(false);
});

test('Bangla on-device results carry their original end time and stop on hangup', async () => {
  const native = { start: vi.fn(), frame: vi.fn(), stop: vi.fn() };
  vi.stubGlobal('BanglaSpeech', native);
  vi.stubGlobal('DeviceSpeech', { start: vi.fn() });
  setBanglaEngine(true);
  createCaptionCapture.mockReturnValueOnce({ ready: Promise.resolve(16000), close: vi.fn() });
  const onPhrase = vi.fn();
  const capture = startDeviceSpeech({ source: 'bn', target: 'en', stream: {}, onPhrase, onReady: vi.fn() });
  await Promise.resolve();
  const id = native.start.mock.calls[0][0];
  const signal = type => window.dispatchEvent(new CustomEvent('vt-local', {
    detail: { type, id, value: 'Hello', original: 'হ্যালো', endMs: 42 }
  }));
  signal('ready');
  createCaptionCapture.mock.calls[0][1](new Int16Array(640).fill(512).buffer);
  expect(native.frame).toHaveBeenCalledWith(id, expect.any(String), expect.any(Number));
  expect(window.DeviceSpeech.start).not.toHaveBeenCalled();
  signal('phrase');
  capture.close();
  signal('phrase');
  expect(onPhrase).toHaveBeenCalledExactlyOnceWith('হ্যালো', 'Hello', 42);
});

test('local Bangla asks for confirmation on names and amounts and blocks reversed instructions', () => {
  expect(checkBanglaPhrase('করো না', 'Do it.')).toBe('repeat');
  expect(checkBanglaPhrase('করো না', 'Do not do it.')).toBe('review');
  expect(checkBanglaPhrase('দশ টাকা', 'Ten taka.')).toBe('review');
  expect(checkBanglaPhrase('ক্লায়েন্টকে ফাইল পাঠাবো', 'I will send the file to the client.')).toBe('review');
  expect(checkBanglaPhrase('মিটিংটা ক্যানসেল করো না', 'Cancel the meeting.')).toBe('repeat');
  expect(checkBanglaPhrase('কালকে সকালে মৃত আছে', 'There is a death tomorrow morning.')).toBe('repeat');
  expect(checkBanglaPhrase('কালকে সকালে মৃত আছে', 'There is a meeting tomorrow morning.')).toBe('review');
  expect(checkBanglaPhrase('ফাইল গাছ পাতা বোনা', 'Weave leaves.')).toBe('repeat');
  expect(checkBanglaPhrase('আমি যাব', 'I will go to London.')).toBe('review');
  expect(checkBanglaPhrase('তুমি কেমন আছো', 'How are you?')).toBe('send');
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

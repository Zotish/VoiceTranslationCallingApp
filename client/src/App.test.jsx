import React from 'react';
import { gateSilence, speechEncoder } from './services/captionCapture';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Call from './pages/Call';
import { useCall } from './context/CallContext';
import { voiceOutput } from './services/voiceOutput';

vi.mock('./context/CallContext', () => ({ useCall: vi.fn() }));

test('unsupported frame sizes switch to PCM and preserve the buffered frames in order', () => {
  const send = vi.fn();
  const first = new ArrayBuffer(1280);
  const second = new ArrayBuffer(1280);
  let callback;
  vi.stubGlobal('AudioData', class { close() {} });
  vi.stubGlobal('AudioEncoder', class {
    constructor({ output }) { callback = output; }
    configure() {}
    encode() {}
    close() {}
  });
  const codec = speechEncoder(send);
  codec.write(first);
  codec.write(second);
  callback({ duration: 20000 });
  expect(send.mock.calls[0][0]).toBe(first);
  expect(send.mock.calls[1][0]).toBe(second);
  codec.close();
  callback({ duration: 20000 });
  expect(send).toHaveBeenCalledTimes(2);
});

test('silent capture preserves speech edges and stops sending idle audio', () => {
  const send = vi.fn();
  const write = gateSilence(send);
  const silence = new Int16Array(640).buffer;
  const word = new Int16Array(640).fill(800).buffer;
  for (let n = 0; n < 100; n++) write(silence);
  expect(send).not.toHaveBeenCalled();
  write(word);
  expect(send).toHaveBeenNthCalledWith(6, word);
  for (let n = 0; n < 100; n++) write(silence);
  expect(send).toHaveBeenCalledTimes(28);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('voice translation works independently of caption visibility', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const toggleMute = vi.fn();
  const toggleCaptions = vi.fn();
  const toggleTranslation = vi.fn();
  const remoteStream = { id: 'remote-microphone' };
  useCall.mockReturnValue({
    call: {
      peer: { name: 'Rasel', language: 'en' },
      phase: 'connected',
      startedAt: Date.now(),
      captionsEnabled: true,
      captionStatus: 'off'
    },
    remoteStream,
    toggleMute,
    toggleTranslation,
    toggleCaptions,
    captions: [{ sequence: 1, speaker: 'Rasel', text: 'Bengali caption', source: 'en', target: 'bn', translated: true }]
  });

  const { container } = render(<MemoryRouter><Call /></MemoryRouter>);
  expect(container.querySelectorAll('audio')).toHaveLength(1);
  expect(container.querySelector('audio').muted).toBe(false);
  expect(container.querySelector('audio').srcObject).toBe(remoteStream);
  expect(play).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Bengali caption')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Translate my voice' }));
  expect(toggleTranslation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Allow and translate' }));
  expect(toggleTranslation).toHaveBeenCalledTimes(1);
  expect(toggleCaptions).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
  fireEvent.click(screen.getByRole('button', { name: 'Captions' }));
  expect(toggleMute).toHaveBeenCalledTimes(1);
  expect(toggleCaptions).toHaveBeenCalledTimes(1);
});

test('setup never advertises active translation before the server acknowledges it', () => {
  useCall.mockReturnValue({
    call: {
      peer: { name: 'Rasel', language: 'en' }, phase: 'connected', startedAt: Date.now(),
      captionsEnabled: true, captionStatus: 'starting'
    },
    captions: []
  });
  render(<MemoryRouter><Call /></MemoryRouter>);
  expect(screen.getByText('Starting translation')).toBeTruthy();
  expect(screen.queryByText('Translating to English')).toBeNull();
});

test('offline failure keeps original voice off with explicit recovery options', () => {
  const useOriginalVoice = vi.fn();
  const toggleTranslation = vi.fn();
  useCall.mockReturnValue({
    call: {
      peer: { name: 'Rasel', language: 'en' }, phase: 'connected', startedAt: Date.now(),
      captionsEnabled: true, deviceAvailable: false, captionStatus: 'off', translationOnly: true,
      captionMessage: 'Offline speech unavailable.'
    },
    captions: [], useOriginalVoice, toggleTranslation
  });
  render(<MemoryRouter><Call /></MemoryRouter>);
  expect(screen.getByText(/Your voice stays off/)).toBeTruthy();
  expect(toggleTranslation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Resume translation'));
  expect(toggleTranslation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Allow and translate'));
  expect(toggleTranslation).toHaveBeenCalledWith(false);
  expect(useOriginalVoice).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Speak without translation'));
  expect(useOriginalVoice).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Switch to my voice'));
  expect(useOriginalVoice).toHaveBeenCalledOnce();
});

test('Bangla direct translations select a local English voice and never retry online', () => {
  const native = { play: vi.fn(), playOffline: vi.fn(), stop: vi.fn() };
  vi.stubGlobal('VoiceOutput', native);
  const error = vi.fn();
  const output = voiceOutput(vi.fn(), error);
  output.enqueue({ device: true, translated: true, target: 'en', text: 'Call tomorrow.' });
  expect(native.playOffline).toHaveBeenCalledWith(expect.any(String), 'en-US', 'Call tomorrow.');
  const id = Number(native.playOffline.mock.calls[0][0]);
  window.dispatchEvent(new CustomEvent('vt-speech', { detail: { id, ok: false } }));
  expect(error).toHaveBeenCalledOnce();
  expect(native.play).not.toHaveBeenCalled();
  output.close();
});

test('Android reads only remote translations, in order, and stops on hangup', () => {
  const native = { play: vi.fn(), stop: vi.fn() };
  vi.stubGlobal('VoiceOutput', native);
  const output = voiceOutput(vi.fn(), vi.fn());
  const phrase = { translated: true, target: 'bn', text: 'হ্যালো' };
  output.enqueue({ ...phrase, yours: true });
  output.enqueue({ ...phrase, translated: false });
  output.enqueue(phrase);
  output.enqueue({ ...phrase, text: 'কেমন আছো?' });
  expect(native.play).toHaveBeenCalledTimes(1);
  expect(native.play).toHaveBeenCalledWith(expect.any(String), 'bn-BD', 'হ্যালো');
  const id = Number(native.play.mock.calls[0][0]);
  window.dispatchEvent(new CustomEvent('vt-speech', { detail: { id, ok: true } }));
  expect(native.play).toHaveBeenCalledTimes(2);
  output.close();
  expect(native.stop).toHaveBeenCalledOnce();
});

test('browser speech uses the listener language and releases audio on error', () => {
  vi.stubGlobal('SpeechSynthesisUtterance', class {
    constructor(text) { this.text = text; }
  });
  const speak = vi.fn();
  vi.stubGlobal('speechSynthesis', { speak, getVoices: () => [{ lang: 'en-GB' }] });
  const error = vi.fn();
  const playing = vi.fn();
  const output = voiceOutput(playing, error);
  output.enqueue({ translated: true, target: 'en', text: 'Hello' });
  const utterance = speak.mock.calls[0][0];
  expect(utterance.voice.lang).toBe('en-GB');
  utterance.onerror();
  expect(error).toHaveBeenCalledOnce();
  expect(playing).toHaveBeenLastCalledWith(false);
  output.close();
});

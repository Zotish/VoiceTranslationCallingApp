import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Call from './pages/Call';
import { useCall } from './context/CallContext';
import { voiceOutput } from './services/voiceOutput';

vi.mock('./context/CallContext', () => ({ useCall: vi.fn() }));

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
  expect(toggleTranslation).toHaveBeenCalledTimes(1);
  expect(toggleCaptions).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
  fireEvent.click(screen.getByRole('button', { name: 'Captions' }));
  expect(toggleMute).toHaveBeenCalledTimes(1);
  expect(toggleCaptions).toHaveBeenCalledTimes(1);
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

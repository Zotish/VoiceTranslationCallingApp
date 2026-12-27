import React from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCall } from '../context/CallContext';
import Call from './Call';

vi.mock('../context/CallContext', () => ({ useCall: vi.fn() }));
vi.mock('../services/api', () => ({ getAllowance: async () => ({ data: null }) }));

test('the speaker can choose work vocabulary without sending audio before consent', () => {
  const { toggleTranslation } = show({});
  click('Translate my voice');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'work' } });
  expect(toggleTranslation).not.toHaveBeenCalled();
  click('Allow and translate');
  expect(toggleTranslation).toHaveBeenCalledExactlyOnceWith(false, 'work');
});

test('exhausted online minutes do not prevent a direct call or on-device translation', () => {
  const { toggleTranslation } = show({ deviceAvailable: true, allowance: { seconds: 0, dailySeconds: 300 } });
  click('Translate my voice');
  click('Translate online instead');
  expect(screen.getByRole('button', { name: 'Allow and translate' }).disabled).toBe(true);
  click('Cancel');
  click('Translate my voice');
  click('Start translation');
  expect(toggleTranslation).toHaveBeenCalledExactlyOnceWith(true);
});

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(cleanup);

function show(fields) {
  const actions = { toggleTranslation: vi.fn(), useOriginalVoice: vi.fn(), decideReview: vi.fn() };
  useCall.mockReturnValue({
    ...actions, captions: [],
    call: { id: 'test', startedAt: Date.now(), phase: 'connected', source: 'bn',
      peer: { name: 'Jacky', language: 'en' }, captionsEnabled: true,
      captionProvider: 'cloudflare', captionStatus: 'off', ...fields }
  });
  render(<Call />);
  return actions;
}

const click = name => fireEvent.click(screen.getByRole('button', { name }));

test('an unconfirmed name stays private until the speaker chooses', () => {
  const { decideReview } = show({ review: 'Send it to London.', translationOnly: true, captionStatus: 'on' });
  expect(decideReview).not.toHaveBeenCalled();
  click('Discard');
  expect(decideReview).toHaveBeenCalledExactlyOnceWith(false);
  click('Send voice');
  expect(decideReview).toHaveBeenLastCalledWith(true);
});

test('unsupported Bangla offers consent before online processing even during ICE recovery', () => {
  const { toggleTranslation, useOriginalVoice } = show({ offlineUnavailable: true, phase: 'reconnecting' });
  expect(screen.queryByText(/Cloudflare/)).toBeNull();
  click('Translate my voice');
  expect(screen.getByText(/Offline Bangla.*Cloudflare/)).toBeTruthy();
  click('Cancel');
  expect(toggleTranslation).not.toHaveBeenCalled();
  click('Translate my voice');
  click('Allow and translate');
  expect(toggleTranslation).toHaveBeenCalledExactlyOnceWith(false);
  expect(useOriginalVoice).not.toHaveBeenCalled();
});

test('supported offline speech stays on the device', () => {
  const { toggleTranslation } = show({ deviceAvailable: true });
  click('Translate my voice');
  click('Start translation');
  expect(toggleTranslation).toHaveBeenCalledExactlyOnceWith(true);
});

test('paused translation never restores microphone audio without confirmation', () => {
  const { useOriginalVoice } = show({ translationOnly: true, offlineUnavailable: true });
  click('Speak without translation');
  click('Cancel');
  expect(useOriginalVoice).not.toHaveBeenCalled();
  click('Speak without translation');
  click('Switch to my voice');
  expect(useOriginalVoice).toHaveBeenCalledOnce();
});

test('online use stays disabled when signaling is lost', () => {
  show({ signalingLost: true, phase: 'reconnecting' });
  expect(screen.getByRole('button', { name: 'Translate my voice' }).disabled).toBe(true);
});

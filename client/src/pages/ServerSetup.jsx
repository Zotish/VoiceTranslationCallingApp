import React, { useState } from 'react';
import AuthLayout from '../components/AuthLayout';

export default function ServerSetup() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function connect(event) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('url').trim().replace(/\/$/, '');
    if (!/^https:\/\/[a-z0-9-]+\.onrender\.com$/i.test(value)) {
      setError('Enter the HTTPS address of your Render service.');
      return;
    }
    setBusy(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
      const response = await fetch(value + '/api/health', {
        signal: controller.signal, credentials: 'omit', redirect: 'error'
      });
      const data = await response.json();
      if (!response.ok || data.status !== 'ok' || data.service !== 'VoiceTranslate' || data.protocol !== 1) {
        throw new Error('Invalid server');
      }
      localStorage.removeItem('token');
      localStorage.setItem('serverOrigin', new URL(value).origin);
      window.location.replace('/login');
    } catch {
      setError('Could not reach VoiceTranslate. Check the address and try again.');
      setBusy(false);
    } finally {
      clearTimeout(timer);
    }
  }
  return (
    <AuthLayout title="Connect to your server">
      <form className="form-stack" onSubmit={connect}>
        <label>Render URL
          <input type="url" name="url" required placeholder="https://your-app.onrender.com" disabled={busy} />
          <small>Use only your own trusted server. It receives your sign-in details and call metadata.</small>
        </label>
        {!busy && error && <p className="notice error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy}>{busy ? 'Connecting...' : 'Connect'}</button>
      </form>
    </AuthLayout>
  );
}

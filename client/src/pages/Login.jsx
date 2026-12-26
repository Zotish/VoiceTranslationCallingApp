import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AuthLayout from '../components/AuthLayout';
import { errorMessage } from '../services/api';

export default function Login() {
  const { loginUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signIn(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await loginUser(form.get('email'), form.get('password'));
    } catch (err) {
      setError(errorMessage(err, 'Could not sign in. Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Welcome back">
      <form onSubmit={signIn} className="form-stack">
        <label>Email address<input name="email" type="email" autoComplete="username" maxLength={254} required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p className="notice error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
      </form>
      <p className="auth-switch">New to VoiceTranslate? <Link to="/register">Create an account</Link></p>
    </AuthLayout>
  );
}

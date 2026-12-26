import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AuthLayout from '../components/AuthLayout';
import { LANGUAGES } from '../services/languages';
import { errorMessage } from '../services/api';

export default function Register() {
  const { registerUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function createAccount(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await registerUser(form.get('name'), form.get('email'), form.get('password'), form.get('language'));
    } catch (err) {
      setError(errorMessage(err, 'Could not create the account. Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Create account">
      <form onSubmit={createAccount} className="form-stack">
        <label>Full name<input name="name" autoComplete="name" maxLength={80} required /></label>
        <label>Email address<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
        <label>Password
          <input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={72} aria-describedby="password-note" required />
          <small id="password-note">Use at least 8 characters.</small>
        </label>
        <label>Preferred language
          <select name="language" defaultValue="bn">
            {Object.entries(LANGUAGES).map(([code, name]) => <option value={code} key={code}>{name}</option>)}
          </select>
        </label>
        {error && <p className="notice error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy}>{busy ? 'Creating account...' : 'Create account'}</button>
      </form>
      <p className="auth-switch">Already have an account? <Link to="/login">Sign in</Link></p>
    </AuthLayout>
  );
}

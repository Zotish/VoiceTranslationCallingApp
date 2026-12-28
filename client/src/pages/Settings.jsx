import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { Avatar, Icon } from '../components/Icon';
import { LANGUAGES } from '../services/languages';
import { errorMessage } from '../services/api';
import { startDeviceSpeech, banglaEnabled, setBanglaEngine } from '../services/localSpeech';
import { checkOnPhone } from '../services/banglaCheck';

function OfflineCheck() {
  const job = useRef(null);
  const [result, setResult] = useState(null);
  const running = result && !result.done;
  useEffect(() => () => job.current?.close(), []);
  function toggle() {
    job.current?.close();
    if (running) setResult(null);
    else job.current = checkOnPhone(setResult);
  }
  return <section className="form-stack" aria-label="Offline test">
    <small>One sentence, played only on this phone. Allow the microphone and install an offline English voice.</small>
    <button className="button primary" onClick={toggle}>
      {running ? 'Stop test' : result ? 'Test again' : 'Test offline'}
    </button>
    {result && <div className="notice" role="status">
      <strong>{result.message}</strong>
      {result.original && <p lang="bn">{result.original}</p>}
      {result.text && <p lang="en">{result.text}</p>}
      {result.ms != null && <small>{result.ms} ms · End of speech to local playback start</small>}
      {result.action === 'review' && <small>In a call, this needs your approval before sending.</small>}
    </div>}
  </section>;
}

function BanglaSetup() {
  const job = useRef(null);
  const [enabled, setEnabled] = useState(banglaEnabled);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => () => job.current?.close(), []);
  function prepare() {
    if (enabled) {
      setBanglaEngine(false);
      setEnabled(false);
      setStatus('Using the standard speech options. Downloaded files stay on this phone.');
      return;
    }
    if (busy) {
      job.current?.close();
      setBusy(false);
      setStatus('Setup stopped. You can resume later.');
      return;
    }
    setBusy(true);
    setStatus('Checking language files...');
    const finish = message => { setBusy(false); setStatus(message); };
    try {
      job.current = startDeviceSpeech({
        source: 'bn', target: 'en', setupOnly: true, onStatus: setStatus, onError: finish,
        onReady: () => {
          setBanglaEngine(true);
          setEnabled(true);
          finish('Ready. Choose Translate my voice during a direct call.');
        }
      });
    } catch { finish('Setup unavailable. Please retry.'); }
  }
  return <div className="sheet form-stack">
    <h2>Bangla to English · Beta</h2>
    <p>Recognize Bangla on this phone without Android speech packs. Names and regional speech may be misheard.</p>
    <small>Use Wi-Fi to install the speech and translation packs. Your contact needs an offline English voice. Calls still need a connection.</small>
    {status && <p role="status" className="notice">{status}</p>}
    {enabled && <OfflineCheck />}
    <button className={enabled ? 'button' : 'button primary'} onClick={prepare}>{busy ? 'Cancel setup' : enabled ? 'Turn off beta' :
      window.BanglaSpeech.installed() ? 'Check and enable' : 'Download and enable'}</button>
    <small>Vosk by Alpha Cephei, int8 conversion by bbbipul. Recognition powered by sherpa-onnx.</small>
  </div>;
}

export default function Settings() {
  const { user, updateUserProfile, saveTelegram, saveWhatsapp, logout } = useAuth();
  const { alertsAvailable, alertStatus, toggleAlerts } = useAuth();
  const [panel, setPanel] = useState('');
  const [pending, setPending] = useState('');
  const [notice, setNotice] = useState(null);

  async function save(event, section, request) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setNotice(null);
    setPending(section);
    try {
      await request(fields);
      setNotice({ section, message: 'Changes saved.' });
    } catch (error) {
      setNotice({ section, message: errorMessage(error, 'Could not save these changes.'), error: true });
    } finally {
      setPending('');
    }
  }

  function feedback(section) {
    if (notice?.section !== section) return null;
    return <p className={notice.error ? 'notice error' : 'notice success'} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>;
  }

  const messaging = panel === 'Messaging profiles';
  function openPanel(name) {
    setNotice(null);
    setPanel(name);
  }

  return (
    <main id="main" className="workspace settings">
      {panel && <button className="back" disabled={Boolean(pending)} onClick={() => openPanel('')}>Back to settings</button>}
      <h1>{panel || 'Settings'}</h1>
      {!panel ? (
        <>
          <div className="person">
            <Avatar name={user.name} />
            <div className="detail"><strong>{user.name}</strong><small>{user.email}</small></div>
            <button onClick={() => openPanel('Edit profile')}>Edit</button>
          </div>
          <div className="sheet options">
            <button onClick={() => openPanel('Language')}>
              <Icon name="globe" /> Language <small>{LANGUAGES[user.language]}</small><Icon name="next" />
            </button>
            {window.BanglaSpeech && <button onClick={() => openPanel('Bangla speech')}>
              <Icon name="voice" /> Bangla speech <small>Beta</small><Icon name="next" />
            </button>}
            <button onClick={() => openPanel('Messaging profiles')}>
              <Icon name="link" /> Messaging profiles <Icon name="next" />
            </button>
            {alertsAvailable && <button onClick={toggleAlerts} disabled={alertStatus === 'pending'}
              role="switch" aria-checked={alertStatus === 'on'}>
              Background call alerts <small>{alertStatus === 'pending' ? 'Checking...' : alertStatus === 'on' ? 'On' : 'Off'}</small>
            </button>}
          </div>
          {alertsAvailable && <small>Get alerts from mutual contacts via Firebase. No caller name or speech is sent with alerts.</small>}
          {alertsAvailable && alertStatus === 'error' && <p role="alert" className="notice error">Check Android notification permissions and Google Play services, then retry.</p>}
          <small>Hear translations in your preferred language. Captions are optional.</small>
          <button className="warn push" onClick={logout}>Sign out</button>
        </>
      ) : panel === 'Bangla speech' ? <BanglaSetup /> : messaging ? (
        <div className="form-stack">
          <form className="form-stack" onSubmit={event => save(event, 'telegram', fields => saveTelegram(fields.username))}>
            <label>Telegram username<input name="username" defaultValue={user.linkedTelegram || ''} maxLength={64} placeholder="@username" /></label>
            {feedback('telegram')}
            <button className="button primary" disabled={Boolean(pending)}>Save Telegram</button>
          </form>
          <form className="form-stack" onSubmit={event => save(event, 'whatsapp', fields => saveWhatsapp(fields.phone))}>
            <label>WhatsApp phone number<input name="phone" type="tel" defaultValue={user.linkedWhatsapp || ''} maxLength={32} /></label>
            {feedback('whatsapp')}
            <button className="button primary" disabled={Boolean(pending)}>Save WhatsApp</button>
          </form>
        </div>
      ) : (
        <form className="form-stack" onSubmit={event => save(event, 'profile', updateUserProfile)}>
          {panel === 'Edit profile' && <>
            <label>Full name<input name="name" autoComplete="name" defaultValue={user.name} maxLength={80} required /></label>
            <label>Email address<input type="email" value={user.email} readOnly /></label>
          </>}
          <label>Preferred language
            <select name="language" defaultValue={user.language}>
              {Object.entries(LANGUAGES).map(([code, name]) => <option value={code} key={code}>{name}</option>)}
            </select>
          </label>
          {feedback('profile')}
          <button className="button primary" disabled={Boolean(pending)}>{pending ? 'Saving...' : 'Save changes'}</button>
        </form>
      )}
    </main>
  );
}

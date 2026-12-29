import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Avatar, Icon, Wave } from '../components/Icon';
import { useCall } from '../context/CallContext';
import { formatDuration, languageName } from '../services/languages';
import { getAllowance } from '../services/api';
import { banglaEnabled } from '../services/localSpeech';

const phases = {
  preparing: 'Preparing microphone',
  ringing: 'Calling...',
  connecting: 'Connecting audio...',
  connected: 'Connected',
  reconnecting: 'Reconnecting audio...',
  ended: 'Call ended'
};

function CallTimer({ startedAt }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const update = () => setSeconds(Math.floor((Date.now() - startedAt) / 1000));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return <span className="call-timer" aria-label="Call duration">{formatDuration(seconds)}</span>;
}

function Captions({ captions }) {
  const list = useRef(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [captions]);

  return (
    <section className="sheet caption-panel" aria-labelledby="captions-title">
      <div className="surface-heading"><h2 id="captions-title"><Icon name="captions" size={19} /> Live captions</h2></div>
      {captions.length > 0 ? (
        <ol className="caption-list" role="log" aria-label="Call captions" ref={list}>
          {captions.map(caption => (
            <li key={caption.sequence}>
              <small>{caption.yours ? 'You' : caption.speaker}
                {' \u00b7 '}{languageName(caption.translated ? caption.target : caption.source)}
              </small>
              <p dir="auto" lang={caption.translated ? caption.target : caption.source}>{caption.text}</p>
              {caption.device && <GoogleTranslation />}
              {!caption.yours && !caption.translated && caption.source !== caption.target && <small>Translation unavailable</small>}
            </li>
          ))}
        </ol>
      ) : <p className="caption-empty">Waiting for speech...</p>}
    </section>
  );
}

function GoogleTranslation() {
  return (
    <a href="https://translate.google.com/" target="_blank" rel="noreferrer">
      <img className="translation-credit" src="/google-translation.png" alt="Powered by Google Translate" />
    </a>
  );
}

function VoiceControl({ call, start, stop }) {
  const [panel, setPanel] = useState('');
  const [topic, setTopic] = useState('general');
  const [allowance, setAllowance] = useState(call.allowance);
  const dialog = useRef(null);
  useEffect(() => {
    if (panel !== 'online' || call.captionProvider !== 'cloudflare' || !call.allowance) return;
    let current = true;
    setAllowance(call.allowance);
    getAllowance().then(({ data }) => { if (current && data) setAllowance(data); }).catch(() => {});
    return () => { current = false; };
  }, [panel, call.allowance, call.captionProvider]);
  const sameLanguage = call.source === call.peer.language;
  const active = call.captionStatus === 'on' || call.captionStatus === 'starting';
  const paused = call.translationOnly && !active;
  const local = call.deviceAvailable && call.phase === 'connected';
  const online = call.captionsEnabled && !call.signalingLost;
  const target = languageName(call.peer.language);
  const action = local ? 'device' : 'online';
  const canStart = !call.muted && !call.checkingSpeech && (local || online);
  const busy = call.captionStatus === 'starting';
  const label = sameLanguage ? (active ? 'Sharing captions' : 'Share my captions')
    : active ? (busy ? 'Starting translation' : 'Translating to ' + target)
    : paused ? 'Resume translation' : 'Translate my voice';
  const status = call.muted ? 'Microphone muted'
    : call.checkingSpeech && !active ? 'Checking language support...'
    : busy ? call.progress || call.captionMessage || 'Preparing speech...'
    : paused ? (call.captionMessage || 'Translation paused.') + ' Your voice stays off.'
    : call.captionMessage || (active ? (sameLanguage ? 'Speech and captions on' : 'Only translated speech is shared')
      : !local && !online ? 'Translation unavailable' : '');

  useEffect(() => {
    const element = dialog.current;
    if (!element.showModal) element.open = Boolean(panel);
    else if (panel && !element.open) element.showModal();
    else if (!panel && element.open) element.close();
  }, [panel]);

  function confirm(mode) {
    setPanel('');
    if (mode === 'direct') stop();
    else if (mode === 'online' && topic !== 'general') start(false, topic);
    else start(mode === 'device');
  }

  const direct = panel === 'direct';
  const device = panel === 'device';
  const title = direct ? (sameLanguage ? 'Stop sharing captions?' : 'Speak without translation?')
    : sameLanguage ? 'Share captions?' : device ? 'Translate on this phone?' : 'Translate online?';
  const privacy = call.captionProvider === 'cloudflare'
    ? 'Cloudflare processes your speech and text for this call.'
    : 'Deepgram processes your speech and Google Cloud processes the text.';
  const offlineNote = call.offlineUnavailable ? 'Offline ' + languageName(call.source) + ' is unavailable. ' : '';
  const description = direct ? (sameLanguage ? 'Your voice call will continue.' :
    'Your contact will hear your own voice when your microphone is on.')
    : device && call.source === 'bn' && banglaEnabled() ?
      'Your speech stays on this phone. Your contact needs an offline English voice. Check names, numbers and instructions.'
    : device ? 'Speech stays on this phone. First use may download a language model.'
    : offlineNote + privacy;

  return (
    <section className="voice-control" aria-label="Voice translation">
      <button className={'button ' + (active ? 'voice-active' : 'primary')}
        disabled={!active && !canStart} onClick={() => setPanel(active ? 'direct' : action)}>
        <Icon name={active && !busy ? 'check' : 'globe'} />{label}
        {active && <Icon name="chevron" size={16} />}
      </button>
      {status && <small role="status">{status}</small>}
      {paused && <button className="voice-resume" onClick={() => setPanel('direct')}>Speak without translation</button>}
      {call.local && active && <GoogleTranslation />}
      <dialog className="voice-dialog" ref={dialog} aria-labelledby="voice-heading"
        aria-describedby="voice-info" onCancel={() => setPanel('')}>
        {panel && <div className="form-stack">
          <h2 id="voice-heading">{title}</h2>
          <p id="voice-info">{description}</p>
          {panel === 'online' && !sameLanguage && call.captionProvider === 'cloudflare' &&
            [call.source, call.peer.language].includes('en') && (
            <label>Conversation
              <select value={topic} onChange={event => setTopic(event.target.value)}>
                <option value="general">Everyday</option>
                <option value="work">Work &amp; clients</option>
                <option value="abroad">Living abroad</option>
              </select>
            </label>
          )}
          {!direct && !sameLanguage && <strong>Only the {target} translation goes to your contact.</strong>}
          {panel === 'online' && allowance && <small role="status">
            {formatDuration(allowance.seconds)} of {formatDuration(allowance.dailySeconds)} free online audio left.
            Resets at 00:00 UTC.
          </small>}
          {device && <GoogleTranslation />}
          {direct && call.local && Number.isFinite(call.playbackMs) &&
            <small>Last playback confirmation: {call.playbackMs} ms</small>}
          <button className="button primary" disabled={!direct && (call.muted || (device ? !local : !online || allowance?.seconds === 0) || active)}
            onClick={() => confirm(panel)}>
            {direct ? (sameLanguage ? 'Stop sharing' : 'Switch to my voice') :
              sameLanguage ? 'Share captions' : device ? 'Start translation' : 'Allow and translate'}
          </button>
          {device && online && <button onClick={() => setPanel('online')}>Translate online instead</button>}
          <button onClick={() => setPanel('')}>Cancel</button>
        </div>}
      </dialog>
    </section>
  );
}

export default function Call() {
  const { call, remoteStream, captions, startCall, endCall, toggleMute, toggleCaptions, toggleTranslation, useOriginalVoice, retryVoice, decideReview } = useCall();
  const player = useRef(null);
  const [needsPlayback, setNeedsPlayback] = useState(false);

  useEffect(() => {
    const element = player.current;
    if (!element || !remoteStream) return undefined;
    let current = true;
    setNeedsPlayback(false);
    element.srcObject = remoteStream;
    element.play().catch(() => { if (current) setNeedsPlayback(true); });
    return () => {
      current = false;
      element.srcObject = null;
    };
  }, [remoteStream]);

  if (!call) return <Navigate to="/contacts" replace />;
  const ended = call.phase === 'ended';
  const device = call.local || call.deviceAvailable;

  const live = call.startedAt && !ended;
  const { peer } = call;
  const duration = call.startedAt && ended ? formatDuration(Math.floor((call.endedAt - call.startedAt) / 1000)) : '';
  return (
    <main className={'workspace call' + (live ? ' live-call' : '') + (live && (call.review || call.showCaptions) ? ' compact-call' : '')} id="main">
      {!ended && <audio autoPlay playsInline muted={Boolean(call.voicePlaying)} ref={player} />}
      {live ? (
        <>
          <div className="call-meta">
            <small role="status" className={call.phase === 'connected' && !call.signalingLost ? 'linked' : ''}>
              {call.signalingLost ? 'Reconnecting...' : phases[call.phase]}
            </small>
            <CallTimer startedAt={call.startedAt} />
          </div>
          <div className="live-person">
            <Avatar name={peer.name} className="halo" />
            <div><h1>{peer.name}</h1><small>{languageName(peer.language)}</small></div>
            <Wave />
          </div>
          <VoiceControl key={call.id} call={call} start={toggleTranslation} stop={useOriginalVoice} />
          {call.review && <section className="sheet" aria-label="Check translation" aria-live="polite">
            <small>Possible meaning. Send only if correct.</small>
            {call.reviewSource && <p lang="bn">{call.reviewSource}</p>}
            <p lang="en">{call.review}</p>
            <div className="row">
              <button onClick={() => decideReview(false)}>Discard</button>
              <button className="button primary" disabled={call.muted} onClick={() => decideReview(true)}>Send voice</button>
            </div>
          </section>}
          {call.voiceError && <div className="notice error" role="alert">{call.voiceError}
            {call.canRetry && <button onClick={retryVoice}>Retry audio</button>}
          </div>}
          {call.showCaptions && <Captions captions={captions} />}
        </>
      ) : (
        <>
          <span className="eyebrow">VoiceTranslate</span>
          <div className="portrait">
            <Avatar name={peer.name} className="halo" />
            <h1>{peer.name}</h1>
            <p>{languageName(peer.language)}{duration && ' · ' + duration}</p>
            <p role="status">{ended ? call.message : phases[call.phase]}</p>
            {call.phase === 'preparing' && <small>Allow microphone access to continue.</small>}
            {!ended && <Wave />}
          </div>
        </>
      )}
      {ended ? (
        <div className="form-stack push">
          <button className="button primary" onClick={() => startCall(peer)}><Icon name="phone" /> Call again</button>
          <Link className="action" to="/dashboard" replace>Done</Link>
        </div>
      ) : (
        <div className="push">
          {needsPlayback && remoteStream && (
            <button className="button primary"
              onClick={() => player.current?.play().then(() => setNeedsPlayback(false)).catch(() => setNeedsPlayback(true))}>
              <Icon name="speaker" /> Play call audio
            </button>
          )}
          <div className="controls">
            {live && <>
              <button className="control" aria-pressed={call.muted} onClick={toggleMute}>
                <b><Icon name={call.muted ? 'micOff' : 'mic'} /></b>{call.muted ? 'Unmute' : 'Mute'}
              </button>
              {(call.captionsEnabled || device || captions.length > 0) && (
                <button className="control" aria-pressed={Boolean(call.showCaptions)} onClick={toggleCaptions}>
                  <b><Icon name="captions" /></b>{call.showCaptions ? 'Hide captions' : 'Captions'}
                </button>
              )}
            </>}
            <button className="control negative" onClick={endCall}>
              <b><Icon name="hangup" size={26} /></b>{live ? 'End call' : 'Cancel call'}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Avatar, Icon, Wave } from '../components/Icon';
import { useCall } from '../context/CallContext';
import { formatDuration, languageName } from '../services/languages';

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

export default function Call() {
  const { call, remoteStream, captions, startCall, endCall, toggleMute, toggleCaptions, toggleTranslation, useOriginalVoice, retryVoice } = useCall();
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
  const connected = call.phase === 'connected';
  const sharing = call.captionStatus === 'on' || call.captionStatus === 'starting';
  const device = call.local || (call.deviceAvailable && !sharing);

  const live = call.startedAt && !ended;
  const { peer } = call;
  const duration = call.startedAt && ended ? formatDuration(Math.floor((call.endedAt - call.startedAt) / 1000)) : '';
  return (
    <main className="workspace call" id="main">
      {!ended && <audio autoPlay playsInline muted={Boolean(call.voicePlaying)} ref={player} />}
      {live ? (
        <>
          <div className="person">
            <Avatar name={peer.name} />
            <div className="detail">
              <h1>{peer.name}</h1>
              <small role="status">{languageName(peer.language)} · {phases[call.phase]}</small>
            </div>
            <CallTimer startedAt={call.startedAt} />
          </div>
          <Wave />
          {call.captionsEnabled || device || call.translationOnly ? (
            <section className="sheet form-stack">
              {!sharing && (device || call.captionsEnabled) && (
                <button className="button primary" disabled={!connected || call.muted} onClick={() => toggleTranslation(device)}>
                  <Icon name="globe" />{device ? 'Translate on this phone' : 'Translate my voice'}
                </button>
              )}
              <small role="status">{call.captionStatus === 'starting' ? call.progress || 'Starting voice translation...' :
                call.muted ? 'Microphone muted' : call.translationOnly
                  ? sharing ? 'Only translated speech is sent.' : 'Your original voice is still off.'
                  : sharing ? 'Same language. Original voice and captions are on.' : 'Original voice is on.'}</small>
              {device && <>
                <small>{sharing ? 'On-device translation · Direct delivery' :
                  'Requires offline speech support. First use may download a language model over mobile data.'}</small>
                <GoogleTranslation />
                {sharing && Number.isFinite(call.playbackMs) && (
                  <small>Last speech to playback confirmation · ~{call.playbackMs} ms</small>
                )}
                {!sharing && call.captionsEnabled && <button disabled={!connected || call.muted} onClick={() => toggleTranslation(false)}>
                  Use cloud translation
                </button>}
              </>}
              {call.captionsEnabled && !sharing && <small>{call.captionProvider === 'cloudflare'
                ? 'Cloud translation sends your speech and text to Cloudflare.'
                : 'Cloud translation sends audio to Deepgram and text to Google Cloud.'}</small>}
              {(sharing || call.translationOnly) && (
                <button className="button" onClick={useOriginalVoice}>
                  {call.translationOnly ? 'Use original voice' : 'Stop sharing captions'}
                </button>
              )}
            </section>
          ) : <small>Voice translation is unavailable on this server. Original audio is on.</small>}
          {call.captionMessage && <p className="notice error" role="status">{call.captionMessage}</p>}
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

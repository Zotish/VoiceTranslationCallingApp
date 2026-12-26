import React, { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCall } from '../context/CallContext';
import { Avatar, Icon, Wave } from './Icon';
import { languageName } from '../services/languages';

export default function IncomingCall() {
  const { incoming, acceptCall, declineCall } = useCall();
  const navigate = useNavigate();
  const dialog = useRef(null);

  useEffect(() => {
    const element = dialog.current;
    if (incoming && element && !element.open) element.showModal();
  }, [incoming]);

  if (!incoming) return null;
  const { id, peer } = incoming;
  return (
    <dialog className="incoming-dialog" ref={dialog} aria-labelledby="caller-title" aria-describedby="caller-description"
      onCancel={event => { event.preventDefault(); declineCall(id); }}>
      <span className="eyebrow">VoiceTranslate</span>
      <div className="portrait">
        <Avatar name={peer.name} className="halo" />
        <h2 id="caller-title">{peer.name}</h2>
        <p id="caller-description">{languageName(peer.language)} &middot; Incoming voice call</p>
        <Wave />
      </div>
      <div className="controls">
        <button className="control negative" onClick={() => declineCall(id)} autoFocus>
          <b><Icon name="hangup" size={24} /></b> Decline
        </button>
        <button className="control positive" onClick={() => { if (acceptCall(incoming)) navigate('/call'); }}>
          <b><Icon name="phone" /></b> Accept
        </button>
      </div>
    </dialog>
  );
}

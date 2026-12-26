import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCall } from '../context/CallContext';
import { useSocket } from '../context/SocketContext';
import { Avatar, Icon } from '../components/Icon';
import { formatDuration } from '../services/languages';
import { getCallHistory, getContacts } from '../services/api';

const callDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function Dashboard() {
  const { user } = useAuth();
  const { startCall } = useCall();
  const { onlineUsers, isConnected } = useSocket();
  const navigate = useNavigate();
  const [history, setHistory] = useState(null);
  const [contacts, setContacts] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    getCallHistory().then(({ data }) => { if (current) setHistory(data); })
      .catch(() => { if (current) setLoadError(true); });
    getContacts().then(({ data }) => { if (current) setContacts(data); })
      .catch(() => { if (current) setContacts([]); });
    return () => { current = false; };
  }, [attempt]);

  const available = contacts?.filter(contact => onlineUsers.has(contact.userId)).slice(0, 3);
  function dial(contact) {
    if (startCall(contact)) navigate('/call');
  }

  return (
    <main className="workspace" id="main">
      <header className="row">
        <h1>Calls</h1>
        <Link className="action" to="/contacts"><Icon name="phone" size={18} /> New call</Link>
      </header>
      <section>
        <div className="row"><h2>Online now</h2><Link className="action" to="/contacts">See all</Link></div>
        {available?.length ? (
          <div className="quick">
            {available.map(contact => (
              <button key={contact.id} onClick={() => dial(contact)} aria-label={'Call ' + contact.name}>
                <Avatar name={contact.name} className="online" />
                <span>{contact.name.split(' ')[0]}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty">
            {!isConnected ? 'Connecting...' : !contacts ? 'Loading contacts...' : !contacts.length
              ? <Link className="action" to="/contacts"><Icon name="add" /> Add your first contact</Link>
              : 'No contacts online'}
          </div>
        )}
      </section>
      <section>
        <h2>Recent calls</h2>
        {loadError ? (
          <div className="empty">Could not load call history.
            <button onClick={() => { setLoadError(false); setAttempt(value => value + 1); }}>Try again</button>
          </div>
        ) : !history ? <p className="empty" role="status">Loading calls...</p> : !history.length ? (
          <div className="empty"><Icon name="history" />No calls yet</div>
        ) : (
          <ul>
            {history.map(call => {
              const outgoing = String(call.callerId) === user.id;
              const peerId = outgoing ? call.calleeId : call.callerId;
              const contact = contacts?.find(item => item.userId === peerId);
              const name = contact?.name || (outgoing ? call.calleeName : call.callerName) || 'Unknown contact';
              const date = new Date(call.createdAt || call.timestamp);
              return (
                <li key={call._id || call.id} className="person">
                  <Avatar name={name} />
                  <div className="detail">
                    <strong>{name}</strong>
                    <small>
                      <Icon name={outgoing ? 'outgoing' : 'incoming'} size={14} />
                      <span className="sr">{outgoing ? 'Outgoing' : 'Incoming'}</span>
                      {Number.isNaN(date.valueOf()) ? 'Date unavailable' : callDate.format(date)} · {formatDuration(call.duration)}
                    </small>
                  </div>
                  {contact && onlineUsers.has(peerId) && (
                    <button className="round" aria-label={'Call back ' + name} onClick={() => dial(contact)}><Icon name="phone" /></button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}

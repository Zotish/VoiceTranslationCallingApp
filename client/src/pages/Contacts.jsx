import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCall } from '../context/CallContext';
import { useSocket } from '../context/SocketContext';
import { Avatar, Icon } from '../components/Icon';
import * as api from '../services/api';
import { languageName } from '../services/languages';

export default function Contacts() {
  const { startCall } = useCall();
  const { onlineUsers, isConnected, refreshPresence } = useSocket();
  const navigate = useNavigate();
  const [contacts, setContacts] = useState(null);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const [addingView, setAddingView] = useState(false);
  const [listError, setListError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [remove, setRemove] = useState(null);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    let current = true;
    api.getContacts().then(({ data }) => { if (current) setContacts(data); })
      .catch(() => { if (current) setListError('Could not load your contacts.'); });
    return () => { current = false; };
  }, [attempt]);

  async function addContact(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = new FormData(form).get('email');
    setAdding(true);
    setAddError('');
    try {
      const { data } = await api.addContact({ email });
      setContacts(previous => [data, ...(previous || [])]);
      form.reset();
      setQuery('');
      setAddingView(false);
      refreshPresence();
    } catch (error) {
      setAddError(api.errorMessage(error, 'Could not add this contact.'));
    } finally {
      setAdding(false);
    }
  }

  async function removeContact(contact) {
    setRemoving(true);
    setListError('');
    try {
      await api.deleteContact(contact.id);
      setContacts(previous => previous.filter(item => item.id !== contact.id));
      setRemove(null);
      refreshPresence();
    } catch (error) {
      setListError(api.errorMessage(error, 'Could not remove this contact.'));
    } finally {
      setRemoving(false);
    }
  }

  const term = query.trim().toLowerCase();
  const visible = contacts?.filter(contact => (contact.name + ' ' + contact.email).toLowerCase().includes(term));

  const groups = isConnected ? ['Online', 'Offline'] : ['Checking availability'];

  if (addingView) return (
    <main className="workspace" id="main">
      <button className="back" disabled={adding} onClick={() => setAddingView(false)}>Back to contacts</button>
      <h1>Add contact</h1>
      <form className="form-stack" onSubmit={addContact}>
        <label>Email address<input autoFocus name="email" type="email" maxLength={254} placeholder="name@example.com" required /></label>
        {addError && <p className="notice error" role="alert">{addError}</p>}
        <button className="button primary" disabled={adding}>{adding ? 'Adding...' : 'Add contact'}</button>
      </form>
    </main>
  );

  return (
    <main className="workspace" id="main">
      <header className="row">
        <h1>Contacts</h1>
        <button className="round" aria-label="Add contact" onClick={() => { setAddingView(true); setAddError(''); }}>
          <Icon name="add" />
        </button>
      </header>
      <label className="search">
        <Icon name="search" />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)}
          placeholder="Search contacts" aria-label="Search contacts" />
      </label>
      {listError && <p className="notice error" role="alert">{listError}</p>}
      {!contacts ? (
        listError ? <button onClick={() => { setListError(''); setAttempt(value => value + 1); }}>Try again</button>
          : <p role="status">Loading contacts...</p>
      ) : !visible.length ? (
        <div className="empty">{term ? 'No matching contacts' : 'No contacts yet'}</div>
      ) : groups.map(group => {
        const online = group === 'Online';
        const members = visible.filter(contact => !isConnected || onlineUsers.has(contact.userId) === online);
        if (!members.length) return null;
        return (
          <section key={group}>
            <h2 className="eyebrow">{group}</h2>
            <ul>
              {members.map(contact => (
                <li key={contact.id}>
                  <div className="person">
                    <button className="contact" aria-expanded={remove === contact.id}
                      onClick={() => setRemove(remove === contact.id ? null : contact.id)}>
                      <Avatar name={contact.name} className={online ? 'online' : ''} />
                      <span className="detail">
                        <strong>{contact.name}</strong>
                        <small>{languageName(contact.language)} · {group}</small>
                      </span>
                      {!online && <Icon name={remove === contact.id ? 'chevron' : 'next'} />}
                    </button>
                    {(online || (isConnected && contact.canRing)) && <button className="round" aria-label={'Call ' + contact.name}
                      onClick={() => { if (startCall(contact)) navigate('/call'); }}><Icon name="phone" /></button>}
                  </div>
                  {remove === contact.id && <div className="sheet">
                    <small>{contact.email}</small>
                    <div className="row">
                      <button disabled={removing} onClick={() => setRemove(null)}>Keep</button>
                      <button className="warn" disabled={removing} onClick={() => removeContact(contact)}>Remove contact</button>
                    </div>
                  </div>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </main>
  );
}

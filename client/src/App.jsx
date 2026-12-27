import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { CallProvider, useCall } from './context/CallContext';
import { Brand } from './components/Icon';
import Navbar from './components/Navbar';
import IncomingCall from './components/IncomingCall';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import Contacts from './pages/Contacts';
import Call from './pages/Call';
import Settings from './pages/Settings';
import './App.css';

function SignedInRoutes() {
  const { call } = useCall();
  const { pathname } = useLocation();
  if (call && call.phase !== 'ended' && pathname !== '/call') return <Navigate to="/call" replace />;
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Navbar />
      <IncomingCall />
      <Routes>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/contacts" element={<Contacts />} />
        <Route path="/call" element={<Call />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </>
  );
}

function LoadingSession() {
  const [slow, setSlow] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(timer);
  }, []);
  return <main className="session-screen"><Brand /><p role="status">
    {slow ? 'Still connecting. The server may need a minute to wake up.' : 'Loading your session...'}
  </p></main>;
}

function AppRoutes() {
  const { user, loading, sessionError, retrySession, logout } = useAuth();
  if (loading) return <LoadingSession />;
  if (sessionError) {
    return (
      <main className="session-screen">
        <Brand />
        <p role="alert">Could not connect to VoiceTranslate.</p>
        <button className="button primary" onClick={retrySession}>Try again</button>
        <button className="button secondary" onClick={logout}>Sign out</button>
      </main>
    );
  }
  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  return (
    <SocketProvider>
      <CallProvider>
        <SignedInRoutes />
      </CallProvider>
    </SocketProvider>
  );
}

export default function App() {
  return <BrowserRouter><AuthProvider><AppRoutes /></AuthProvider></BrowserRouter>;
}

import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { getBackendUrl } from './services/api';

// Keep upgraded sessions only when they belong to this APK's server.
if (window.location.origin === 'https://appassets.androidplatform.net') {
  const previous = localStorage.getItem('serverOrigin');
  const current = getBackendUrl();
  if (previous !== current) localStorage.removeItem('token');
  localStorage.setItem('serverOrigin', current);
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

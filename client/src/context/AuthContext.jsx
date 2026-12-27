import React, { createContext, useContext, useEffect, useState } from 'react';
import * as api from '../services/api';

const AuthContext = createContext();

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [alerts, setAlerts] = useState(null);
  const [alertStatus, setAlertStatus] = useState('off');
  const uid = session?.user.id;

  function disableAlerts() {
    const installation = window.CallAlerts?.disable();
    if (installation && session) api.unregisterDevice(installation, session.token).catch(() => {});
    setAlertStatus('off');
  }

  useEffect(() => {
    const native = window.CallAlerts;
    if (!native || !uid) return;
    let active = true;
    if (native.account() && native.account() !== uid) native.disable();
    window.onCallRegistration = async (account, installation, token) => {
      if (account !== uid) return;
      try {
        if (!token) throw new Error();
        await api.registerDevice({ installation, token });
        if (active && native.account() === uid) setAlertStatus('on');
      } catch {
        if (active) {
          native.disable();
          setAlertStatus('error');
        }
      }
    };
    api.getNotificationConfig().then(({ data }) => {
      if (!active) return;
      setAlerts(data.config);
      if (!data.config) native.disable();
      else if (native.account() === uid) {
        setAlertStatus('pending');
        native.enable(JSON.stringify(data.config), uid);
      }
    }).catch(() => {
      if (active && native.account() === uid) setAlertStatus('on');
    });
    return () => { active = false; delete window.onCallRegistration; };
  }, [uid]);

  useEffect(() => {
    const token = window.localStorage.getItem('token');
    let current = true;
    async function restore() {
      try {
        if (!token) return;
        const { data: user } = await api.getMe();
        if (!user?.id) throw new Error('Invalid session response');
        if (current) setSession({ token, user });
      } catch (error) {
        if (!current) return;
        if (error.response?.status === 401 || error.response?.status === 404) {
          window.CallAlerts?.disable();
          window.localStorage.removeItem('token');
        } else {
          setSessionError(true);
        }
      } finally {
        if (current) setLoading(false);
      }
    }
    restore();
    return () => { current = false; };
  }, [attempt]);

  function storeSession(data) {
    if (!data?.token || !data?.user?.id) throw new Error('Invalid sign-in response');
    window.localStorage.setItem('token', data.token);
    setSession({ token: data.token, user: data.user });
  }

  function logout() {
    disableAlerts();
    setAlerts(null);
    window.localStorage.removeItem('token');
    setSession(null);
    setSessionError(false);
  }

  function retrySession() {
    setSessionError(false);
    setLoading(true);
    setAttempt(value => value + 1);
  }

  async function saveUser(request) {
    const { data: user } = await request;
    setSession(previous => previous ? { ...previous, user } : previous);
  }

  return (
    <AuthContext.Provider value={{
      user: session?.user || null,
      token: session?.token || null,
      loading,
      sessionError,
      retrySession,
      alertsAvailable: Boolean(alerts || alertStatus === 'on'),
      alertStatus,
      toggleAlerts: () => {
        if (alertStatus === 'on') return disableAlerts();
        setAlertStatus('pending');
        window.CallAlerts.enable(JSON.stringify(alerts), uid);
      },
      logout,
      loginUser: async (email, password) => storeSession((await api.login({ email, password })).data),
      registerUser: async (name, email, password, language) =>
        storeSession((await api.register({ name, email, password, language })).data),
      updateUserProfile: data => saveUser(api.updateProfile(data)),
      saveTelegram: telegramUsername => saveUser(api.linkTelegram({ telegramUsername })),
      saveWhatsapp: phoneNumber => saveUser(api.linkWhatsapp({ phoneNumber }))
    }}>
      {children}
    </AuthContext.Provider>
  );
}

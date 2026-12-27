import axios from 'axios';

export function getBackendUrl() {
  const configured = import.meta.env.REACT_APP_BACKEND_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  const { hostname, origin } = window.location;
  return hostname === 'localhost' || hostname === '127.0.0.1'
    ? 'http://' + hostname + ':5000'
    : origin;
}

const api = axios.create({ timeout: 90000 });

api.interceptors.request.use(config => {
  config.baseURL = getBackendUrl() + '/api';
  const token = window.localStorage.getItem('token');
  if (token) config.headers.Authorization = 'Bearer ' + token;
  return config;
});

export function errorMessage(error, fallback) {
  return typeof error.response?.data?.error === 'string' ? error.response.data.error : fallback;
}

export const register = data => api.post('/auth/register', data);
export const login = data => api.post('/auth/login', data);
export const getMe = () => api.get('/auth/me');
export const updateProfile = data => api.put('/auth/profile', data);
export const linkTelegram = data => api.post('/auth/link-telegram', data);
export const linkWhatsapp = data => api.post('/auth/link-whatsapp', data);
export const getContacts = () => api.get('/contacts');
export const addContact = data => api.post('/contacts', data);
export const deleteContact = id => api.delete('/contacts/' + id);
export const getCallHistory = () => api.get('/calls/history');
export const getAllowance = () => api.get('/calls/allowance', { timeout: 4000 });
export const getNotificationConfig = () => api.get('/calls/notifications');
export const registerDevice = data => api.put('/calls/notifications', data, { timeout: 12000 });
export const unregisterDevice = (installation, token) => api.delete('/calls/notifications', {
  data: { installation }, headers: { Authorization: 'Bearer ' + token }
});

export async function getCallConfig() {
  const { data } = await api.get('/calls/config', { timeout: 5000 });
  if (!Array.isArray(data?.rtc?.iceServers)) throw new Error('The call service is unavailable. Try again shortly.');
  return data;
}

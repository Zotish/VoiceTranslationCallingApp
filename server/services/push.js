const mongoose = require('mongoose');
const { JWT } = require('google-auth-library');
const Contact = require('../models/Contact');

const deviceSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  token: { type: String, required: true, unique: true },
  installation: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 }
});
const Device = mongoose.model('CallDevice', deviceSchema);

function createPush(env = process.env) {
  if (!env.FCM_ANDROID_CONFIG || !env.FCM_SERVICE_ACCOUNT) return null;
  const { appId, projectId, apiKey, senderId } = JSON.parse(env.FCM_ANDROID_CONFIG);
  const credentials = JSON.parse(env.FCM_SERVICE_ACCOUNT);
  if (!appId || !apiKey || !senderId || !/^[a-z0-9-]+$/.test(projectId) ||
      projectId !== credentials.project_id || !credentials.client_email || !credentials.private_key) {
    throw new Error('Check Firebase configuration');
  }
  const client = new JWT({
    email: credentials.client_email, key: credentials.private_key,
    scopes: ['https://www.googleapis.com/auth/firebase.messaging']
  });
  const endpoint = 'https://fcm.googleapis.com/v1/projects/' + projectId + '/messages:send';

  async function devicesFor(caller, callee) {
    // Only mutual contacts can ring a phone in the background.
    if (!await Contact.exists({ userId: callee, contactUserId: caller })) return [];
    return Device.find({ userId: callee, expiresAt: { $gt: new Date() } })
      .sort({ expiresAt: -1 }).limit(5).lean();
  }

  async function notify(devices, id, event, expires) {
    const { token } = await client.getAccessToken();
    if (!token || Date.now() >= expires) return;
    await Promise.allSettled(devices.map(async device => {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ message: {
          token: device.token,
          data: { event, id, installation: device.installation, expires: String(expires) },
          android: {
            priority: event === 'ring' ? 'high' : 'normal',
            ttl: Math.max(1, Math.ceil((expires - Date.now()) / 1000)) + 's',
            collapse_key: 'incoming-call'
          }
        } })
      });
      if (response.status === 404) {
        const result = await response.json();
        if (result.error?.details?.some(item => item.errorCode === 'UNREGISTERED')) {
          await Device.deleteOne({ _id: device._id, token: device.token });
        }
      }
      if (!response.ok) console.warn('Push delivery rejected', response.status);
    }));
  }
  return { config: { appId, projectId, apiKey, senderId }, devicesFor, notify };
}

module.exports = { createPush, Device };

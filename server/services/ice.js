const { createHmac } = require('node:crypto');

function turnConfig() {
  const urls = (process.env.TURN_URLS || '').split(',').map(url => url.trim()).filter(Boolean);
  const secret = process.env.TURN_SHARED_SECRET;
  const relayOnly = process.env.TURN_RELAY_ONLY === 'true';
  if (urls.some(url => !/^turns?:[^\s/@?]+(?::\d+)?(?:\?transport=(udp|tcp))?$/.test(url))) {
    throw new Error('TURN_URLS must contain TURN server addresses');
  }
  if (Boolean(secret) !== Boolean(urls.length) || (relayOnly && !urls.length)) {
    throw new Error('Configure TURN_URLS and TURN_SHARED_SECRET together');
  }
  return { urls, secret, relayOnly };
}

function getIceConfig(userId) {
  const { urls, secret, relayOnly } = turnConfig();
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (urls.length) {
    // Match coturn's shared-secret authentication format.
    const expiresAt = Math.floor(Date.now() / 1000) + 3 * 60 * 60;
    const username = expiresAt + ':' + userId;
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    iceServers.push({ urls, username, credential });
  }
  if (!relayOnly) iceServers.push({ urls: 'stun:stun.cloudflare.com:3478' });
  return { iceServers, iceTransportPolicy: relayOnly ? 'relay' : 'all' };
}

module.exports = { getIceConfig, turnConfig };

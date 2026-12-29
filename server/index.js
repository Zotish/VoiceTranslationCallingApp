require('dotenv').config();
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const { rateLimit } = require('express-rate-limit');
const { Server } = require('socket.io');
const authRoutes = require('./routes/auth');
const contactRoutes = require('./routes/contacts');
const callRoutes = require('./routes/calls');
const { configureSignaling } = require('./services/signaling');
const { translateText } = require('./services/translation');
const { openSpeechStream } = require('./services/captions');
const { turnConfig } = require('./services/ice');
const { createPush } = require('./services/push');
const cloudflare = require('./services/cloudflare');
const { startLiveSpeech } = require('./services/liveSpeech');
const { createBanglaWorker } = require('./services/banglaWorker');
const freeMvp = process.env.FREE_MVP === 'true';

const localOrigins = [3000, 3001, 4173].flatMap(port =>
  ['localhost', '127.0.0.1'].map(host => `http://${host}:${port}`)
);

function allowedOrigins() {
  const configured = (process.env.FRONTEND_URL || '').split(',')
    .map(origin => origin.trim().replace(/\/$/, '')).filter(Boolean);
  if (process.env.RENDER_EXTERNAL_URL) configured.push(process.env.RENDER_EXTERNAL_URL.replace(/\/$/, ''));
  if (process.env.ANDROID_CLIENT === 'true') configured.push('https://appassets.androidplatform.net');
  return process.env.NODE_ENV === 'production' ? configured : [...configured, ...localOrigins];
}

function validateConfig() {
  turnConfig();
  if (process.env.NODE_ENV !== 'production') return;

  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  if ((process.env.JWT_SECRET || '').length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters');
  }
  const origins = allowedOrigins();
  if (!origins.length || origins.some(origin => {
    try {
      const url = new URL(origin);
      return url.protocol !== 'https:' || url.origin !== origin;
    } catch {
      return true;
    }
  })) {
    throw new Error('FRONTEND_URL must contain HTTPS origins');
  }
}

async function connectDB() {
  if (process.env.MONGODB_URI) {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    return null;
  }
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  return mongo;
}

function createServer({ transcribe, translate, captionsEnabled, push = createPush() } = {}) {
  const app = express();
  const server = http.createServer(app);
  const origins = new Set(allowedOrigins());
  const originAllowed = origin => !origin || origins.has(origin);
  const socketCors = { origin: (origin, reply) => reply(null, originAllowed(origin)) };
  const io = new Server(server, {
    cors: socketCors,
    allowRequest: (req, reply) => reply(null, originAllowed(req.headers.origin)),
    maxHttpBufferSize: 64 * 1024,
    connectionStateRecovery: { maxDisconnectionDuration: 15000, skipMiddlewares: false }
  });
  const captions = captionsEnabled ?? (freeMvp
    ? Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN)
    : Boolean(process.env.DEEPGRAM_API_KEY && process.env.GOOGLE_TRANSLATE_API_KEY));
  app.locals.freeMvp = freeMvp;

  app.disable('x-powered-by');
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
  if (Number.isInteger(proxyHops) && proxyHops > 0) app.set('trust proxy', proxyHops);
  app.locals.captionsEnabled = captions;
  app.locals.push = push;
  app.use(cors(socketCors));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(express.json({ limit: '16kb' }));
  const releases = path.join(__dirname, 'android-release');
  app.get('/api/android/latest', (req, res) => res.sendFile(path.join(releases, 'latest.json')));
  app.get('/api/android/download', (req, res) => {
    res.download(path.join(releases, 'VoiceTranslate.apk'), 'VoiceTranslate.apk');
  });
  app.get('/api/health', (req, res) => {
    const ready = mongoose.connection.readyState === 1;
    res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'unavailable', service: 'VoiceTranslate', protocol: 1 });
  });
  app.use(['/api/auth/login', '/api/auth/register'], rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 25,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Try again in a few minutes.' }
  }));
  app.use(['/api/auth/search', '/api/calls/config', '/api/calls/allowance', '/api/calls/notifications', '/api/contacts'], rateLimit({
    windowMs: 60000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a minute.' }
  }));
  app.use('/api/auth', authRoutes);
  app.use('/api/contacts', contactRoutes);
  app.use('/api/calls', callRoutes);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  if (process.env.SERVE_WEB === 'true') {
    const web = path.resolve(__dirname, '../client/build');
    app.use((req, res, next) => {
      res.set('Content-Security-Policy', "default-src 'self'; connect-src 'self' wss:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
      res.set('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
      res.set('X-Content-Type-Options', 'nosniff');
      next();
    });
    app.use(express.static(web, { index: false }));
    app.get(['/', '/login', '/register', '/dashboard', '/settings', '/contacts', '/call'], (req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(web, 'index.html'));
    });
  }
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' });
    console.error('API request failed', err.name);
    return res.status(500).json({ error: 'Something went wrong' });
  });

  const worker = !transcribe && freeMvp && captions && process.env.BN_STREAMING !== 'false'
    ? createBanglaWorker() : null;
  if (worker) server.once('listening', () => worker.start());
  const handleSpeech = options => startLiveSpeech({
    ...options, fastSpeech: options.language === 'bn' && options.target === 'en' &&
      options.sampleRate === 16000 && process.env.STREAM_SPEECH !== 'false' ? worker : null
  });
  const shutdown = configureSignaling(io, {
    transcribe: transcribe ?? (freeMvp ? handleSpeech : openSpeechStream),
    translate: translate ?? (freeMvp ? cloudflare.translate : translateText),
    captions, push
  });
  return { server, io, shutdownCalls: async () => { worker?.stop(); await shutdown(); } };
}

async function main() {
  validateConfig();
  const mongo = await connectDB();
  const { server, io, shutdownCalls } = createServer();
  server.listen(Number(process.env.PORT || 5000), '0.0.0.0', () => {
    console.log('VoiceTranslate listening on port %s', server.address().port);
  });
  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 8000);
    deadline.unref();
    await shutdownCalls();
    await io.close();
    await mongoose.disconnect();
    await mongo?.stop();
    clearTimeout(deadline);
  }
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

if (require.main === module) {
  main().catch(err => {
    console.error('Server startup failed:', err.name === 'MongooseServerSelectionError' ? 'Database unavailable' : err.name);
    process.exit(1);
  });
}

module.exports = { createServer };

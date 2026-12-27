const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const authMiddleware = require('../middleware/auth');
const { isSupportedLanguage } = require('../services/translation');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_in_production';

function generateToken(user) {
  return jwt.sign(
    { id: user._id },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function safeUser(user) {
  const { _id, name, email, language, linkedTelegram, linkedWhatsapp } = user;
  return { id: _id, name, email, language, linkedTelegram, linkedWhatsapp };
}

function validEmail(email) {
  return typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

// Register
router.post('/register', async (req, res) => {
  try {
    const { name, email, password, language = 'en' } = req.body || {};

    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || !validEmail(email)) {
      return res.status(400).json({ error: 'Enter a name and valid email address' });
    }
    if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
      return res.status(400).json({ error: 'Use a password of at least 8 characters and at most 72 bytes' });
    }
    if (!isSupportedLanguage(language)) return res.status(400).json({ error: 'Choose a supported language' });
    const normalizedEmail = email.trim().toLowerCase();
    const existing = await User.exists({ email: normalizedEmail });
    if (existing) {
      return res.status(400).json({ error: 'Email already registered' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      language
    });

    const token = generateToken(user);
    res.status(201).json({ token, user: safeUser(user) });
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ error: 'Email already registered' });
    console.error('Registration failed', err.name);
    res.status(500).json({ error: 'Server error' });
  }
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (!validEmail(email) || typeof password !== 'string' || !password || password.length > 1024) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() });
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = generateToken(user);
    res.json({ token, user: safeUser(user) });
  } catch (err) {
    console.error('Login failed', err.name);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get current user
router.get('/me', authMiddleware, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(safeUser(user));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Update profile
router.put('/profile', authMiddleware, async (req, res) => {
  try {
    const { name, language } = req.body || {};
    const update = {};
    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) {
        return res.status(400).json({ error: 'Enter a name of up to 80 characters' });
      }
      update.name = name.trim();
    }
    if (language !== undefined) {
      if (!isSupportedLanguage(language)) return res.status(400).json({ error: 'Choose a supported language' });
      update.language = language;
    }

    const user = await User.findByIdAndUpdate(req.user.id, update, { returnDocument: 'after' });
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(safeUser(user));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Link Telegram
router.post('/link-telegram', authMiddleware, async (req, res) => {
  try {
    const { telegramUsername } = req.body || {};
    if (typeof telegramUsername !== 'string' || telegramUsername.length > 64) {
      return res.status(400).json({ error: 'Enter a Telegram username' });
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      { linkedTelegram: telegramUsername.trim().replace(/^@/, '') || null },
      { returnDocument: 'after' }
    );
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(safeUser(user));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Link WhatsApp
router.post('/link-whatsapp', authMiddleware, async (req, res) => {
  try {
    const { phoneNumber } = req.body || {};
    if (typeof phoneNumber !== 'string' || phoneNumber.length > 32) {
      return res.status(400).json({ error: 'Enter a WhatsApp phone number' });
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      { linkedWhatsapp: phoneNumber.trim() || null },
      { returnDocument: 'after' }
    );
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(safeUser(user));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Search user by email
router.get('/search', authMiddleware, async (req, res) => {
  try {
    const { email } = req.query;
    if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });

    const user = await User.findOne({
      email: email.trim().toLowerCase(),
      _id: { $ne: req.user.id }
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ id: user._id, name: user.name, email: user.email, language: user.language });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;

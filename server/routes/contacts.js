const express = require('express');
const Contact = require('../models/Contact');
const User = require('../models/User');
const authMiddleware = require('../middleware/auth');
const { Device } = require('../services/push');

const router = express.Router();

// Get all contacts
router.get('/', authMiddleware, async (req, res) => {
  try {
    const contacts = await Contact.find({ userId: req.user.id })
      .populate('contactUserId', 'name email language')
      .sort({ createdAt: -1 });

    const contactList = contacts.filter(c => c.contactUserId).map(c => ({
      id: c._id,
      userId: c.contactUserId._id,
      name: c.contactUserId.name,
      email: c.contactUserId.email,
      language: c.contactUserId.language,
      addedAt: c.createdAt
    }));

    if (req.app.locals.push && contactList.length) {
      const mutual = await Contact.distinct('userId', {
        contactUserId: req.user.id, userId: { $in: contactList.map(item => item.userId) }
      });
      const reachable = await Device.distinct('userId', { userId: { $in: mutual }, expiresAt: { $gt: new Date() } });
      const ids = new Set(reachable.map(String));
      for (const item of contactList) item.canRing = ids.has(String(item.userId));
    }
    res.json(contactList);
  } catch (err) {
    console.error('Get contacts error:', err.name);
    res.status(500).json({ error: 'Server error' });
  }
});

// Add contact by email
router.post('/', authMiddleware, async (req, res) => {
  try {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !email.trim() || email.length > 254) {
      return res.status(400).json({ error: 'Enter a valid email address' });
    }

    const contactUser = await User.findOne({
      email: email.trim().toLowerCase(),
      _id: { $ne: req.user.id }
    });

    if (!contactUser) {
      return res.status(404).json({ error: 'User not found with that email' });
    }

    const existing = await Contact.findOne({
      userId: req.user.id,
      contactUserId: contactUser._id
    });

    if (existing) {
      return res.status(400).json({ error: 'Already in contacts' });
    }

    const contact = await Contact.create({
      userId: req.user.id,
      contactUserId: contactUser._id
    });

    res.status(201).json({
      id: contact._id,
      userId: contactUser._id,
      name: contactUser.name,
      email: contactUser.email,
      language: contactUser.language,
      addedAt: contact.createdAt
    });
  } catch (err) {
    if (err.code === 11000) return res.status(400).json({ error: 'Already in contacts' });
    console.error('Could not add contact', err.name);
    res.status(500).json({ error: 'Server error' });
  }
});

// Delete contact
router.delete('/:id', authMiddleware, async (req, res) => {
  if (!/^[\da-f]{24}$/i.test(req.params.id)) return res.status(404).json({ error: 'Contact not found' });
  try {
    const result = await Contact.findOneAndDelete({
      _id: req.params.id,
      userId: req.user.id
    });

    if (!result) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    res.json({ message: 'Contact removed' });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;

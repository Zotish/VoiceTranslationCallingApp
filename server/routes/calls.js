const express = require('express');
const CallLog = require('../models/CallLog');
const authMiddleware = require('../middleware/auth');
const { getIceConfig } = require('../services/ice');

const router = express.Router();

router.get('/config', authMiddleware, (req, res) => {
  res.json({
    opus: true,
    rtc: req.app.locals.freeMvp ? { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] } : getIceConfig(req.user.id),
    captionsEnabled: req.app.locals.captionsEnabled,
    captionProvider: req.app.locals.freeMvp ? 'cloudflare' : 'deepgram'
  });
});

// Get call history
router.get('/history', authMiddleware, async (req, res) => {
  try {
    const history = await CallLog.find({
      $or: [
        { callerId: req.user.id },
        { calleeId: req.user.id }
      ]
    }).sort({ createdAt: -1 }).limit(50);

    res.json(history);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;

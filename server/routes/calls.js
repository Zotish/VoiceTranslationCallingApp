const express = require('express');
const CallLog = require('../models/CallLog');
const authMiddleware = require('../middleware/auth');
const { getIceConfig } = require('../services/ice');
const { Device } = require('../services/push');
const { speechAllowance } = require('../services/speechBudget');

async function allowance(userId) {
  // A metering outage must not block a normal voice call.
  try { return await speechAllowance(userId); }
  catch { return null; }
}

const router = express.Router();

router.get('/config', authMiddleware, async (req, res, next) => {
  let rtc;
  try { rtc = getIceConfig(req.user.id); }
  catch (error) { return next(error); }
  res.json({
    opus: true,
    backupAudio: process.env.TURN_RELAY_ONLY !== 'true' && Number(process.env.MAX_BACKUP_CALLS ?? 4) > 0 &&
      Number(process.env.MAX_BACKUP_MB ?? 512) > 0,
    rtc,
    allowance: req.app.locals.freeMvp && req.app.locals.captionsEnabled ? await allowance(req.user.id) : null,
    captionsEnabled: req.app.locals.captionsEnabled,
    captionProvider: req.app.locals.freeMvp ? 'cloudflare' : 'deepgram'
  });
});

router.get('/allowance', authMiddleware, async (req, res) => {
  res.json(req.app.locals.freeMvp ? await allowance(req.user.id) : null);
});

router.get('/notifications', authMiddleware, (req, res) => {
  res.json({ config: req.app.locals.push?.config || null });
});

router.put('/notifications', authMiddleware, async (req, res, next) => {
  const { token, installation } = req.body || {};
  if (!req.app.locals.push) return res.status(503).json({ error: 'Call notifications are not configured.' });
  if (typeof token !== 'string' || !/^[a-zA-Z0-9:_-]{30,4096}$/.test(token) ||
      typeof installation !== 'string' || !/^[a-f0-9-]{36}$/.test(installation)) {
    return res.status(400).json({ error: 'Invalid notification registration' });
  }
  try {
    await Device.findOneAndUpdate({ token }, {
      userId: req.user.id, installation, expiresAt: new Date(req.user.exp * 1000)
    }, { upsert: true });
    // A token can rotate while the installation and account stay the same.
    await Device.deleteMany({ userId: req.user.id, installation, token: { $ne: token } });
    const stale = await Device.find({ userId: req.user.id }).sort({ expiresAt: -1, _id: -1 })
      .skip(5).select('_id').lean();
    if (stale.length) {
      await Device.deleteMany({ userId: req.user.id, _id: { $in: stale.map(item => item._id) } });
    }
    res.sendStatus(204);
  } catch (error) { next(error); }
});

router.delete('/notifications', authMiddleware, async (req, res, next) => {
  const { installation } = req.body || {};
  if (typeof installation !== 'string') return res.sendStatus(400);
  try {
    await Device.deleteMany({ userId: req.user.id, installation });
    res.sendStatus(204);
  } catch (error) { next(error); }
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

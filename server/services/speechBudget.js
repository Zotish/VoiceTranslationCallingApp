const mongoose = require('mongoose');

// Reserve five seconds at a time, never a transcript, recording or contact ID.
const Usage = mongoose.model('SpeechUsage', new mongoose.Schema({
  _id: String, blocks: Number, expiresAt: { type: Date, expires: 0 }
}));
const blockMs = 5000;
const dayMs = 86400000;
const day = () => Math.floor(Date.now() / dayMs);
const configured = Number(process.env.CLOUD_DAILY_MINUTES ?? 5);
const max = Number.isInteger(configured) && configured >= 0 && configured <= 1440 ? configured * 12 : 60;

async function speechAllowance(userId) {
  const date = day();
  const usage = await Usage.findById(date + ':' + userId).lean();
  return {
    seconds: Math.max(0, max - (usage?.blocks || 0)) * 5,
    dailySeconds: max * 5,
    resetsAt: (date + 1) * dayMs
  };
}

function speechBudget(userId, limit = max) {
  let date = day();
  let remaining = 0;
  let pending;
  let denied = false;
  async function reserve() {
    if (limit === 0) return false;
    if (pending) return pending;
    const period = date;
    pending = Usage.findOneAndUpdate(
      { _id: period + ':' + userId, blocks: { $lt: limit } },
      { $inc: { blocks: 1 }, $setOnInsert: { expiresAt: new Date((period + 2) * dayMs) } },
      { upsert: true, returnDocument: 'after', maxTimeMS: 2000 }
    ).lean().then(row => {
      if (period !== date) return false;
      remaining += blockMs;
      denied = row.blocks >= limit;
      return true;
    }).catch(error => {
      if (error.code !== 11000) throw error;
      denied = true;
      return false;
    }).finally(() => { pending = null; });
    return pending;
  }
  return {
    async consume(ms) {
      if (date !== day()) {
        date = day();
        remaining = 0;
        denied = false;
      }
      if (remaining < ms && (denied || !await reserve())) return false;
      remaining -= ms;
      return true;
    }
  };
}

module.exports = { speechAllowance, speechBudget };

const mongoose = require('mongoose');

// Reserve small blocks in MongoDB so a restart cannot reset the monthly allowance.
// This limits the app's relay, not other Render traffic or the workspace bill.
const Usage = mongoose.model('BackupUsage', new mongoose.Schema({
  _id: String, blocks: Number, expiresAt: { type: Date, expires: 0 }
}));

function backupBudget(maxMB = Number(process.env.MAX_BACKUP_MB ?? 512)) {
  let month;
  let remaining = 0;
  let pending;
  let retryAfter = 0;

  async function refill() {
    const now = new Date();
    const period = now.toISOString().slice(0, 7);
    if (month !== period) {
      month = period;
      remaining = retryAfter = 0;
    }
    if (pending || remaining > 100 || Date.now() < retryAfter) return pending;
    if (!Number.isSafeInteger(maxMB) || maxMB <= 0) return;
    const expiresAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2));
    pending = Usage.updateOne({ _id: period, blocks: { $lt: maxMB } },
      { $inc: { blocks: 1 }, $setOnInsert: { expiresAt } }, { upsert: true })
      .then(() => {
        // Allow 1,250 bytes per 892-character packet including transport overhead.
        if (month === period) remaining += 800;
      }).catch(() => {
        // Unique month collision at the cap, or database unavailable. Fail closed.
        retryAfter = Date.now() + 60000;
      }).finally(() => { pending = null; });
    return pending;
  }

  return {
    async available() {
      await refill();
      return remaining > 0;
    },
    take() {
      if (remaining <= 100) void refill();
      if (remaining <= 0) return false;
      remaining--;
      return true;
    }
  };
}

module.exports = { backupBudget };

const mongoose = require('mongoose');

const callLogSchema = new mongoose.Schema({
  callId: { type: String, unique: true, sparse: true },
  callerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  callerName: { type: String },
  calleeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  calleeName: { type: String },
  duration: { type: Number, default: 0 },
  fromLang: { type: String },
  toLang: { type: String },
  type: { type: String, enum: ['incoming', 'outgoing'], default: 'outgoing' }
}, { timestamps: true });

callLogSchema.index({ callerId: 1, createdAt: -1 });
callLogSchema.index({ calleeId: 1, createdAt: -1 });

module.exports = mongoose.model('CallLog', callLogSchema);

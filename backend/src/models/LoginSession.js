const mongoose = require('mongoose');

const loginSessionSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'User reference is required'],
    index: true
  },
  sessionToken: {
    type: String,
    required: [true, 'Session token is required'],
    unique: true,
    index: true
  },
  refreshToken: {
    type: String,
    required: [true, 'Refresh token is required'],
    unique: true,
    index: true
  },
  ipAddress: {
    type: String,
    required: [true, 'IP address is required']
  },
  userAgent: {
    type: String,
    trim: true
  },
  deviceInfo: {
    type: {
      type: String,
      enum: ['desktop', 'mobile', 'tablet'],
      default: 'desktop'
    },
    browser: String,
    os: String,
    deviceName: String
  },
  location: {
    country: String,
    city: String,
    timezone: String,
    coordinates: {
      lat: Number,
      lng: Number
    }
  },
  loginMethod: {
    type: String,
    enum: ['email', 'username', 'google', 'facebook', 'github'],
    required: [true, 'Login method is required']
  },
  isActive: {
    type: Boolean,
    default: true
  },
  expiresAt: {
    type: Date,
    required: [true, 'Session expiry is required'],
    index: { expireAfterSeconds: 0 } // TTL index
  },
  lastActivity: {
    type: Date,
    default: Date.now
  },
  loginAttempts: [{
    timestamp: {
      type: Date,
      default: Date.now
    },
    success: {
      type: Boolean,
      required: true
    },
    ipAddress: String,
    userAgent: String,
    failureReason: String
  }],
  logoutAt: {
    type: Date
  },
  logoutReason: {
    type: String,
    enum: ['user_logout', 'forced_logout', 'session_expired', 'security_logout']
  }
}, {
  timestamps: true
});

// Compound indexes for better query performance
loginSessionSchema.index({ user: 1, isActive: 1 });
loginSessionSchema.index({ user: 1, createdAt: -1 });
loginSessionSchema.index({ ipAddress: 1, createdAt: -1 });
loginSessionSchema.index({ expiresAt: 1 });

// Method to check if session is valid
loginSessionSchema.methods.isValid = function() {
  return this.isActive && this.expiresAt > new Date();
};

// Method to extend session
loginSessionSchema.methods.extendSession = function(hours = 24) {
  this.expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
  this.lastActivity = new Date();
  return this.save();
};

// Method to invalidate session
loginSessionSchema.methods.invalidate = function(reason = 'user_logout') {
  this.isActive = false;
  this.logoutAt = new Date();
  this.logoutReason = reason;
  return this.save();
};

// Static method to find active sessions for user
loginSessionSchema.statics.findActiveSessions = function(userId) {
  return this.find({
    user: userId,
    isActive: true,
    expiresAt: { $gt: new Date() }
  }).sort({ lastActivity: -1 });
};

// Static method to invalidate all sessions for user
loginSessionSchema.statics.invalidateAllUserSessions = function(userId, reason = 'security_logout') {
  return this.updateMany(
    {
      user: userId,
      isActive: true
    },
    {
      $set: {
        isActive: false,
        logoutAt: new Date(),
        logoutReason: reason
      }
    }
  );
};

// Static method to clean up expired sessions
loginSessionSchema.statics.cleanupExpiredSessions = function() {
  return this.deleteMany({
    $or: [
      { expiresAt: { $lte: new Date() } },
      { isActive: false, logoutAt: { $lte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } } // 30 days old inactive sessions
    ]
  });
};

// Pre-save middleware to update lastActivity
loginSessionSchema.pre('save', function(next) {
  if (this.isModified('lastActivity') || this.isNew) {
    this.lastActivity = new Date();
  }
  next();
});

const LoginSession = mongoose.model('LoginSession', loginSessionSchema);

module.exports = LoginSession;
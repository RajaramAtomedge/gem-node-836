const mongoose = require('mongoose');

const productViewSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: [true, 'Product reference is required'],
    index: true
  },
  sessionId: {
    type: String,
    required: [true, 'Session ID is required'],
    index: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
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
  referrer: {
    type: String,
    trim: true
  },
  viewDuration: {
    type: Number,
    min: [0, 'View duration cannot be negative'],
    default: 0
  },
  deviceInfo: {
    type: {
      type: String,
      enum: ['desktop', 'mobile', 'tablet'],
      default: 'desktop'
    },
    browser: String,
    os: String
  },
  location: {
    country: String,
    city: String,
    coordinates: {
      lat: Number,
      lng: Number
    }
  }
}, {
  timestamps: true
});

// Compound indexes for analytics
productViewSchema.index({ product: 1, createdAt: -1 });
productViewSchema.index({ userId: 1, createdAt: -1 });
productViewSchema.index({ sessionId: 1, createdAt: -1 });
productViewSchema.index({ createdAt: -1 }); // For time-based queries

// TTL index to automatically delete old view records (90 days)
productViewSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7776000 });

// Static method to get view count for a product
productViewSchema.statics.getProductViewCount = function(productId, days = 30) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);
  
  return this.countDocuments({
    product: productId,
    createdAt: { $gte: startDate }
  });
};

// Static method to get unique viewers count
productViewSchema.statics.getUniqueViewersCount = function(productId, days = 30) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);
  
  return this.distinct('sessionId', {
    product: productId,
    createdAt: { $gte: startDate }
  }).then(sessions => sessions.length);
};

const ProductView = mongoose.model('ProductView', productViewSchema);

module.exports = ProductView;
const mongoose = require('mongoose');

const cartHistorySchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true
  },
  sessionId: {
    type: String,
    index: true,
    sparse: true
  },
  cart: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Cart',
    required: [true, 'Cart reference is required'],
    index: true
  },
  action: {
    type: String,
    enum: [
      'item_added',
      'item_removed', 
      'quantity_increased',
      'quantity_decreased',
      'quantity_updated',
      'variant_changed',
      'cart_cleared',
      'coupon_applied',
      'coupon_removed',
      'cart_abandoned',
      'cart_converted'
    ],
    required: [true, 'Action is required']
  },
  productId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    index: true
  },
  productName: {
    type: String,
    trim: true
  },
  productSku: {
    type: String,
    trim: true
  },
  previousQuantity: {
    type: Number,
    min: 0,
    default: 0
  },
  newQuantity: {
    type: Number,
    min: 0,
    default: 0
  },
  unitPrice: {
    type: Number,
    min: 0
  },
  totalPriceChange: {
    type: Number,
    default: 0
  },
  variant: {
    type: mongoose.Schema.Types.Mixed
  },
  previousVariant: {
    type: mongoose.Schema.Types.Mixed
  },
  couponCode: {
    type: String,
    trim: true,
    uppercase: true
  },
  discountAmount: {
    type: Number,
    min: 0
  },
  cartTotalBefore: {
    type: Number,
    min: 0,
    default: 0
  },
  cartTotalAfter: {
    type: Number,
    min: 0,
    default: 0
  },
  metadata: {
    source: {
      type: String,
      enum: ['web', 'mobile_app', 'api'],
      default: 'web'
    },
    deviceType: {
      type: String,
      enum: ['desktop', 'mobile', 'tablet'],
      default: 'desktop'
    },
    ipAddress: String,
    userAgent: String,
    referrer: String
  },
  timestamp: {
    type: Date,
    default: Date.now,
    index: true
  }
}, {
  timestamps: true
});

// Compound indexes for analytics
cartHistorySchema.index({ user: 1, timestamp: -1 });
cartHistorySchema.index({ sessionId: 1, timestamp: -1 });
cartHistorySchema.index({ action: 1, timestamp: -1 });
cartHistorySchema.index({ productId: 1, action: 1, timestamp: -1 });

// TTL index to automatically delete old history (90 days)
cartHistorySchema.index({ timestamp: 1 }, { expireAfterSeconds: 7776000 });

// Static method to log cart action
cartHistorySchema.statics.logAction = function(actionData) {
  return this.create(actionData);
};

// Static method to get user cart history
cartHistorySchema.statics.getUserHistory = function(userId, limit = 50) {
  return this.find({ user: userId })
    .populate('productId', 'name imageUrl')
    .sort({ timestamp: -1 })
    .limit(limit)
    .lean();
};

// Static method to get abandoned cart analytics
cartHistorySchema.statics.getAbandonedCartAnalytics = function(days = 30) {
  const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  
  return this.aggregate([
    {
      $match: {
        action: 'cart_abandoned',
        timestamp: { $gte: startDate }
      }
    },
    {
      $group: {
        _id: {
          date: { $dateToString: { format: '%Y-%m-%d', date: '$timestamp' } }
        },
        count: { $sum: 1 },
        totalValue: { $sum: '$cartTotalBefore' }
      }
    },
    { $sort: { '_id.date': 1 } }
  ]);
};

const CartHistory = mongoose.model('CartHistory', cartHistorySchema);

module.exports = CartHistory;
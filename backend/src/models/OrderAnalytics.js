const mongoose = require('mongoose');

const orderAnalyticsSchema = new mongoose.Schema({
  date: {
    type: Date,
    required: [true, 'Date is required'],
    index: true
  },
  period: {
    type: String,
    enum: ['daily', 'weekly', 'monthly', 'yearly'],
    required: [true, 'Period is required'],
    index: true
  },
  metrics: {
    totalOrders: {
      type: Number,
      default: 0,
      min: [0, 'Total orders cannot be negative']
    },
    totalRevenue: {
      type: Number,
      default: 0,
      min: [0, 'Total revenue cannot be negative']
    },
    averageOrderValue: {
      type: Number,
      default: 0,
      min: [0, 'Average order value cannot be negative']
    },
    totalItems: {
      type: Number,
      default: 0,
      min: [0, 'Total items cannot be negative']
    },
    uniqueCustomers: {
      type: Number,
      default: 0,
      min: [0, 'Unique customers cannot be negative']
    }
  },
  statusBreakdown: {
    pending: {
      type: Number,
      default: 0
    },
    confirmed: {
      type: Number,
      default: 0
    },
    processing: {
      type: Number,
      default: 0
    },
    shipped: {
      type: Number,
      default: 0
    },
    delivered: {
      type: Number,
      default: 0
    },
    cancelled: {
      type: Number,
      default: 0
    },
    refunded: {
      type: Number,
      default: 0
    }
  },
  paymentBreakdown: {
    credit_card: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    },
    debit_card: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    },
    paypal: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    },
    stripe: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    },
    apple_pay: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    },
    google_pay: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    }
  },
  shippingBreakdown: {
    standard: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    },
    express: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    },
    overnight: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    },
    pickup: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    }
  },
  geography: {
    topStates: [{
      state: String,
      count: Number,
      revenue: Number
    }],
    topCities: [{
      city: String,
      state: String,
      count: Number,
      revenue: Number
    }],
    countries: [{
      country: String,
      count: Number,
      revenue: Number
    }]
  },
  topProducts: [{
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product'
    },
    productName: String,
    sku: String,
    quantitySold: Number,
    revenue: Number,
    orderCount: Number
  }],
  customerSegments: {
    newCustomers: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    },
    returningCustomers: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    },
    vipCustomers: {
      count: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }
    }
  },
  performance: {
    fulfillmentTime: {
      average: { type: Number, default: 0 }, // in hours
      median: { type: Number, default: 0 },
      fastest: { type: Number, default: 0 },
      slowest: { type: Number, default: 0 }
    },
    deliveryTime: {
      average: { type: Number, default: 0 }, // in days
      median: { type: Number, default: 0 },
      fastest: { type: Number, default: 0 },
      slowest: { type: Number, default: 0 }
    },
    cancellationRate: {
      type: Number,
      default: 0,
      min: [0, 'Cancellation rate cannot be negative'],
      max: [100, 'Cancellation rate cannot exceed 100%']
    },
    refundRate: {
      type: Number,
      default: 0,
      min: [0, 'Refund rate cannot be negative'],
      max: [100, 'Refund rate cannot exceed 100%']
    }
  },
  trends: {
    revenueGrowth: {
      type: Number,
      default: 0 // percentage
    },
    orderGrowth: {
      type: Number,
      default: 0 // percentage
    },
    customerGrowth: {
      type: Number,
      default: 0 // percentage
    }
  },
  lastUpdated: {
    type: Date,
    default: Date.now
  },
  isComplete: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true
});

// Compound indexes for efficient querying
orderAnalyticsSchema.index({ date: -1, period: 1 });
orderAnalyticsSchema.index({ period: 1, date: -1 });
orderAnalyticsSchema.index({ 'metrics.totalRevenue': -1 });
orderAnalyticsSchema.index({ lastUpdated: -1 });

// TTL index to automatically delete old analytics data (2 years)
orderAnalyticsSchema.index({ createdAt: 1 }, { expireAfterSeconds: 63072000 });

// Virtual for revenue per order
orderAnalyticsSchema.virtual('revenuePerOrder').get(function() {
  if (this.metrics.totalOrders === 0) return 0;
  return this.metrics.totalRevenue / this.metrics.totalOrders;
});

// Virtual for items per order
orderAnalyticsSchema.virtual('itemsPerOrder').get(function() {
  if (this.metrics.totalOrders === 0) return 0;
  return this.metrics.totalItems / this.metrics.totalOrders;
});

// Method to calculate completion percentage
orderAnalyticsSchema.methods.getCompletionRate = function() {
  const completed = this.statusBreakdown.delivered;
  const total = this.metrics.totalOrders;
  return total > 0 ? (completed / total) * 100 : 0;
};

// Static method to get analytics for date range
orderAnalyticsSchema.statics.getAnalyticsRange = function(startDate, endDate, period = 'daily') {
  return this.find({
    date: { $gte: startDate, $lte: endDate },
    period: period,
    isComplete: true
  }).sort({ date: 1 });
};

// Static method to get latest analytics
orderAnalyticsSchema.statics.getLatestAnalytics = function(period = 'daily', limit = 30) {
  return this.find({ period: period, isComplete: true })
    .sort({ date: -1 })
    .limit(limit);
};

const OrderAnalytics = mongoose.model('OrderAnalytics', orderAnalyticsSchema);

module.exports = OrderAnalytics;
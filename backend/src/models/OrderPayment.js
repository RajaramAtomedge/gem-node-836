const mongoose = require('mongoose');

const paymentMethodSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['credit_card', 'debit_card', 'paypal', 'stripe', 'apple_pay', 'google_pay', 'bank_transfer', 'cash_on_delivery'],
    required: [true, 'Payment method type is required']
  },
  provider: {
    type: String,
    enum: ['stripe', 'paypal', 'square', 'braintree', 'razorpay'],
    required: [true, 'Payment provider is required']
  },
  cardDetails: {
    last4: {
      type: String,
      match: [/^\d{4}$/, 'Last 4 digits must be exactly 4 digits']
    },
    brand: {
      type: String,
      enum: ['visa', 'mastercard', 'amex', 'discover', 'diners', 'jcb']
    },
    expMonth: {
      type: Number,
      min: 1,
      max: 12
    },
    expYear: {
      type: Number,
      min: new Date().getFullYear()
    },
    fingerprint: String,
    country: String
  },
  billingAddress: {
    name: String,
    line1: String,
    line2: String,
    city: String,
    state: String,
    postal_code: String,
    country: String
  },
  isDefault: {
    type: Boolean,
    default: false
  }
}, { _id: false });

const paymentTransactionSchema = new mongoose.Schema({
  transactionId: {
    type: String,
    required: [true, 'Transaction ID is required'],
    unique: true,
    index: true
  },
  providerTransactionId: {
    type: String,
    required: [true, 'Provider transaction ID is required'],
    index: true
  },
  order: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Order',
    required: [true, 'Order reference is required'],
    index: true
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'User reference is required'],
    index: true
  },
  amount: {
    type: Number,
    required: [true, 'Amount is required'],
    min: [0.01, 'Amount must be greater than 0']
  },
  currency: {
    type: String,
    enum: ['USD', 'EUR', 'GBP', 'CAD', 'AUD'],
    default: 'USD'
  },
  paymentMethod: paymentMethodSchema,
  status: {
    type: String,
    enum: [
      'pending',
      'processing',
      'requires_action',
      'succeeded',
      'failed',
      'cancelled',
      'refunded',
      'partially_refunded'
    ],
    default: 'pending',
    index: true
  },
  paymentIntent: {
    id: String,
    clientSecret: String,
    status: String
  },
  fees: {
    total: {
      type: Number,
      default: 0
    },
    processing: {
      type: Number,
      default: 0
    },
    platform: {
      type: Number,
      default: 0
    }
  },
  refunds: [{
    refundId: String,
    amount: Number,
    reason: String,
    status: {
      type: String,
      enum: ['pending', 'succeeded', 'failed', 'cancelled']
    },
    createdAt: {
      type: Date,
      default: Date.now
    },
    processedAt: Date
  }],
  failureReason: {
    code: String,
    message: String,
    declineCode: String
  },
  riskAssessment: {
    score: {
      type: Number,
      min: 0,
      max: 100
    },
    level: {
      type: String,
      enum: ['low', 'medium', 'high']
    },
    factors: [String]
  },
  metadata: {
    ipAddress: String,
    userAgent: String,
    fingerprint: String,
    deviceId: String,
    sessionId: String
  },
  processedAt: Date,
  authorizedAt: Date,
  capturedAt: Date,
  settledAt: Date
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes for performance
paymentTransactionSchema.index({ order: 1, status: 1 });
paymentTransactionSchema.index({ user: 1, createdAt: -1 });
paymentTransactionSchema.index({ status: 1, createdAt: -1 });
paymentTransactionSchema.index({ providerTransactionId: 1 });

// Virtual for total refunded amount
paymentTransactionSchema.virtual('totalRefunded').get(function() {
  return this.refunds
    .filter(refund => refund.status === 'succeeded')
    .reduce((total, refund) => total + refund.amount, 0);
});

// Virtual for net amount (amount minus refunds)
paymentTransactionSchema.virtual('netAmount').get(function() {
  return this.amount - this.totalRefunded;
});

// Method to process refund
paymentTransactionSchema.methods.processRefund = function(amount, reason = '') {
  const maxRefundable = this.amount - this.totalRefunded;
  
  if (amount > maxRefundable) {
    throw new Error(`Cannot refund ${amount}. Maximum refundable amount is ${maxRefundable}`);
  }
  
  const refundId = `rf_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  this.refunds.push({
    refundId,
    amount,
    reason,
    status: 'pending'
  });
  
  // Update main status if fully refunded
  if (this.totalRefunded + amount >= this.amount) {
    this.status = 'refunded';
  } else if (this.totalRefunded + amount > 0) {
    this.status = 'partially_refunded';
  }
  
  return this.save();
};

// Method to update payment status
paymentTransactionSchema.methods.updateStatus = function(newStatus, metadata = {}) {
  this.status = newStatus;
  
  switch (newStatus) {
    case 'processing':
      this.processedAt = new Date();
      break;
    case 'succeeded':
      this.authorizedAt = this.authorizedAt || new Date();
      this.capturedAt = new Date();
      break;
    case 'failed':
    case 'cancelled':
      if (metadata.failureReason) {
        this.failureReason = metadata.failureReason;
      }
      break;
  }
  
  return this.save();
};

// Static method to find by order
paymentTransactionSchema.statics.findByOrder = function(orderId) {
  return this.find({ order: orderId }).sort({ createdAt: -1 });
};

// Static method to get payment statistics
paymentTransactionSchema.statics.getPaymentStats = function(userId, days = 30) {
  const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  
  return this.aggregate([
    {
      $match: {
        user: new mongoose.Types.ObjectId(userId),
        createdAt: { $gte: startDate }
      }
    },
    {
      $group: {
        _id: null,
        totalTransactions: { $sum: 1 },
        totalAmount: { $sum: '$amount' },
        totalRefunded: { $sum: '$totalRefunded' },
        successfulTransactions: {
          $sum: { $cond: [{ $eq: ['$status', 'succeeded'] }, 1, 0] }
        },
        failedTransactions: {
          $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] }
        }
      }
    }
  ]);
};

const OrderPayment = mongoose.model('OrderPayment', paymentTransactionSchema);

module.exports = OrderPayment;
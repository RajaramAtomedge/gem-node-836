const mongoose = require('mongoose');

const orderItemSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: [true, 'Product reference is required']
  },
  productSnapshot: {
    name: {
      type: String,
      required: [true, 'Product name is required']
    },
    description: String,
    sku: String,
    brand: String,
    category: String,
    imageUrl: String,
    specifications: {
      type: Map,
      of: String
    }
  },
  quantity: {
    type: Number,
    required: [true, 'Quantity is required'],
    min: [1, 'Quantity must be at least 1']
  },
  unitPrice: {
    type: Number,
    required: [true, 'Unit price is required'],
    min: [0, 'Unit price cannot be negative']
  },
  totalPrice: {
    type: Number,
    required: [true, 'Total price is required'],
    min: [0, 'Total price cannot be negative']
  },
  selectedVariant: {
    size: String,
    color: String,
    style: String,
    material: String
  },
  discountApplied: {
    type: Number,
    default: 0,
    min: [0, 'Discount cannot be negative']
  },
  discountAmount: {
    type: Number,
    default: 0,
    min: [0, 'Discount amount cannot be negative']
  },
  status: {
    type: String,
    enum: ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled', 'returned'],
    default: 'pending'
  }
}, { _id: true });

const shippingAddressSchema = new mongoose.Schema({
  fullName: {
    type: String,
    required: [true, 'Full name is required'],
    trim: true
  },
  email: {
    type: String,
    required: [true, 'Email is required'],
    lowercase: true,
    trim: true
  },
  phone: {
    type: String,
    required: [true, 'Phone number is required'],
    trim: true
  },
  addressLine1: {
    type: String,
    required: [true, 'Address line 1 is required'],
    trim: true
  },
  addressLine2: {
    type: String,
    trim: true
  },
  city: {
    type: String,
    required: [true, 'City is required'],
    trim: true
  },
  state: {
    type: String,
    required: [true, 'State is required'],
    trim: true
  },
  zipCode: {
    type: String,
    required: [true, 'Zip code is required'],
    trim: true
  },
  country: {
    type: String,
    required: [true, 'Country is required'],
    trim: true,
    default: 'United States'
  },
  isDefault: {
    type: Boolean,
    default: false
  }
}, { _id: false });

const paymentInfoSchema = new mongoose.Schema({
  paymentMethod: {
    type: String,
    enum: ['credit_card', 'debit_card', 'paypal', 'stripe', 'apple_pay', 'google_pay', 'bank_transfer'],
    required: [true, 'Payment method is required']
  },
  paymentStatus: {
    type: String,
    enum: ['pending', 'processing', 'completed', 'failed', 'cancelled', 'refunded', 'partially_refunded'],
    default: 'pending'
  },
  transactionId: {
    type: String,
    trim: true,
    index: true
  },
  paymentGateway: {
    type: String,
    enum: ['stripe', 'paypal', 'square', 'braintree'],
    default: 'stripe'
  },
  cardLast4: {
    type: String,
    trim: true
  },
  cardBrand: {
    type: String,
    enum: ['visa', 'mastercard', 'amex', 'discover'],
    trim: true
  },
  paidAt: {
    type: Date
  },
  refundedAt: {
    type: Date
  },
  refundAmount: {
    type: Number,
    default: 0,
    min: [0, 'Refund amount cannot be negative']
  }
}, { _id: false });

const shippingInfoSchema = new mongoose.Schema({
  method: {
    type: String,
    enum: ['standard', 'express', 'overnight', 'pickup'],
    required: [true, 'Shipping method is required']
  },
  cost: {
    type: Number,
    required: [true, 'Shipping cost is required'],
    min: [0, 'Shipping cost cannot be negative']
  },
  carrier: {
    type: String,
    enum: ['ups', 'fedex', 'usps', 'dhl', 'amazon'],
    trim: true
  },
  trackingNumber: {
    type: String,
    trim: true,
    index: true
  },
  estimatedDelivery: {
    type: Date
  },
  actualDelivery: {
    type: Date
  },
  shippedAt: {
    type: Date
  },
  deliveredAt: {
    type: Date
  }
}, { _id: false });

const orderSchema = new mongoose.Schema({
  orderNumber: {
    type: String,
    required: [true, 'Order number is required'],
    unique: true,
    index: true
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'User reference is required'],
    index: true
  },
  items: [orderItemSchema],
  subtotal: {
    type: Number,
    required: [true, 'Subtotal is required'],
    min: [0, 'Subtotal cannot be negative']
  },
  discountTotal: {
    type: Number,
    default: 0,
    min: [0, 'Discount total cannot be negative']
  },
  taxAmount: {
    type: Number,
    default: 0,
    min: [0, 'Tax amount cannot be negative']
  },
  taxRate: {
    type: Number,
    default: 0,
    min: [0, 'Tax rate cannot be negative'],
    max: [1, 'Tax rate cannot exceed 100%']
  },
  shippingCost: {
    type: Number,
    default: 0,
    min: [0, 'Shipping cost cannot be negative']
  },
  totalAmount: {
    type: Number,
    required: [true, 'Total amount is required'],
    min: [0, 'Total amount cannot be negative']
  },
  currency: {
    type: String,
    enum: ['USD', 'EUR', 'GBP', 'CAD', 'AUD'],
    default: 'USD'
  },
  status: {
    type: String,
    enum: ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'],
    default: 'pending',
    index: true
  },
  shippingAddress: shippingAddressSchema,
  billingAddress: shippingAddressSchema,
  paymentInfo: paymentInfoSchema,
  shippingInfo: shippingInfoSchema,
  appliedCoupons: [{
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    discountType: {
      type: String,
      enum: ['percentage', 'fixed_amount'],
      required: true
    },
    discountValue: {
      type: Number,
      required: true
    },
    discountAmount: {
      type: Number,
      required: true
    }
  }],
  notes: {
    type: String,
    trim: true,
    maxlength: [500, 'Notes cannot exceed 500 characters']
  },
  customerNotes: {
    type: String,
    trim: true,
    maxlength: [500, 'Customer notes cannot exceed 500 characters']
  },
  internalNotes: {
    type: String,
    trim: true,
    maxlength: [1000, 'Internal notes cannot exceed 1000 characters']
  },
  orderSource: {
    type: String,
    enum: ['web', 'mobile_app', 'phone', 'in_store', 'api'],
    default: 'web'
  },
  deviceInfo: {
    type: {
      type: String,
      enum: ['desktop', 'mobile', 'tablet']
    },
    browser: String,
    os: String,
    ipAddress: String,
    userAgent: String
  },
  timeline: [{
    status: {
      type: String,
      required: true
    },
    timestamp: {
      type: Date,
      default: Date.now
    },
    notes: String,
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    }
  }],
  estimatedDelivery: {
    type: Date
  },
  actualDelivery: {
    type: Date
  },
  cancelledAt: {
    type: Date
  },
  cancelReason: {
    type: String,
    enum: ['customer_request', 'payment_failed', 'out_of_stock', 'address_invalid', 'fraud_suspected', 'other'],
    trim: true
  },
  refundedAt: {
    type: Date
  },
  refundReason: {
    type: String,
    trim: true
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes for better performance
orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ orderNumber: 1 });
orderSchema.index({ 'paymentInfo.transactionId': 1 });
orderSchema.index({ 'shippingInfo.trackingNumber': 1 });
orderSchema.index({ createdAt: -1 });

// Virtual for order age
orderSchema.virtual('orderAge').get(function() {
  return Date.now() - this.createdAt;
});

// Virtual for formatted order number
orderSchema.virtual('formattedOrderNumber').get(function() {
  return `#${this.orderNumber}`;
});

// Virtual for total items count
orderSchema.virtual('totalItems').get(function() {
  return this.items.reduce((sum, item) => sum + item.quantity, 0);
});

// Virtual for order progress percentage
orderSchema.virtual('progressPercentage').get(function() {
  const statusProgress = {
    pending: 10,
    confirmed: 25,
    processing: 50,
    shipped: 75,
    delivered: 100,
    cancelled: 0,
    refunded: 0
  };
  return statusProgress[this.status] || 0;
});

// Pre-save middleware to generate order number
orderSchema.pre('save', async function(next) {
  if (!this.orderNumber) {
    const timestamp = Date.now().toString();
    const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
    this.orderNumber = `ORD${timestamp}${randomSuffix}`;
  }
  next();
});

// Pre-save middleware to update timeline
orderSchema.pre('save', function(next) {
  if (this.isModified('status')) {
    this.timeline.push({
      status: this.status,
      timestamp: new Date(),
      notes: `Order status changed to ${this.status}`
    });
  }
  next();
});

// Method to update order status
orderSchema.methods.updateStatus = function(newStatus, notes = '', updatedBy = null) {
  const previousStatus = this.status;
  this.status = newStatus;
  
  this.timeline.push({
    status: newStatus,
    timestamp: new Date(),
    notes: notes || `Status changed from ${previousStatus} to ${newStatus}`,
    updatedBy
  });
  
  // Set specific timestamps based on status
  switch (newStatus) {
    case 'shipped':
      this.shippingInfo.shippedAt = new Date();
      break;
    case 'delivered':
      this.shippingInfo.deliveredAt = new Date();
      this.actualDelivery = new Date();
      break;
    case 'cancelled':
      this.cancelledAt = new Date();
      break;
    case 'refunded':
      this.refundedAt = new Date();
      this.paymentInfo.refundedAt = new Date();
      break;
  }
  
  return this.save();
};

// Method to add tracking information
orderSchema.methods.addTrackingInfo = function(trackingNumber, carrier) {
  this.shippingInfo.trackingNumber = trackingNumber;
  if (carrier) this.shippingInfo.carrier = carrier;
  
  this.timeline.push({
    status: 'tracking_added',
    timestamp: new Date(),
    notes: `Tracking number added: ${trackingNumber}`
  });
  
  return this.save();
};

// Method to calculate refund amount
orderSchema.methods.calculateRefund = function(itemsToRefund = []) {
  if (itemsToRefund.length === 0) {
    return this.totalAmount; // Full refund
  }
  
  let refundAmount = 0;
  itemsToRefund.forEach(itemId => {
    const item = this.items.id(itemId);
    if (item) {
      refundAmount += item.totalPrice - item.discountAmount;
    }
  });
  
  // Add proportional tax and shipping if full order refund
  if (itemsToRefund.length === this.items.length) {
    refundAmount += this.taxAmount + this.shippingCost;
  }
  
  return Math.min(refundAmount, this.totalAmount);
};

// Static method to find orders by user
orderSchema.statics.findByUser = function(userId, options = {}) {
  const {
    status,
    limit = 20,
    page = 1,
    sortBy = 'createdAt',
    sortOrder = 'desc',
    dateFrom,
    dateTo
  } = options;
  
  const query = { user: userId };
  
  if (status) query.status = status;
  if (dateFrom || dateTo) {
    query.createdAt = {};
    if (dateFrom) query.createdAt.$gte = new Date(dateFrom);
    if (dateTo) query.createdAt.$lte = new Date(dateTo);
  }
  
  const sort = {};
  sort[sortBy] = sortOrder === 'asc' ? 1 : -1;
  
  const skip = (page - 1) * limit;
  
  return this.find(query)
    .sort(sort)
    .skip(skip)
    .limit(limit)
    .populate('items.product', 'name imageUrl category')
    .lean();
};

// Static method to find by order number
orderSchema.statics.findByOrderNumber = function(orderNumber) {
  return this.findOne({ orderNumber })
    .populate('user', 'firstName lastName email')
    .populate('items.product', 'name imageUrl category sku');
};

// Static method to get order statistics
orderSchema.statics.getOrderStats = function(userId, days = 30) {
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
        totalOrders: { $sum: 1 },
        totalSpent: { $sum: '$totalAmount' },
        averageOrderValue: { $avg: '$totalAmount' },
        statusCounts: {
          $push: '$status'
        }
      }
    },
    {
      $project: {
        _id: 0,
        totalOrders: 1,
        totalSpent: 1,
        averageOrderValue: 1,
        statusCounts: {
          $reduce: {
            input: '$statusCounts',
            initialValue: {},
            in: {
              $mergeObjects: [
                '$$value',
                { $arrayToObject: [[ { k: '$$this', v: 1 } ]] }
              ]
            }
          }
        }
      }
    }
  ]);
};

const Order = mongoose.model('Order', orderSchema);

module.exports = Order;
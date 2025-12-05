const mongoose = require('mongoose');

const cartItemSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: [true, 'Product reference is required']
  },
  quantity: {
    type: Number,
    required: [true, 'Quantity is required'],
    min: [1, 'Quantity must be at least 1'],
    max: [100, 'Quantity cannot exceed 100']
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
    size: {
      type: String,
      trim: true
    },
    color: {
      type: String,
      trim: true
    },
    style: {
      type: String,
      trim: true
    }
  },
  discountApplied: {
    type: Number,
    default: 0,
    min: [0, 'Discount cannot be negative'],
    max: [100, 'Discount cannot exceed 100%']
  },
  discountAmount: {
    type: Number,
    default: 0,
    min: [0, 'Discount amount cannot be negative']
  },
  addedAt: {
    type: Date,
    default: Date.now
  },
  lastModified: {
    type: Date,
    default: Date.now
  }
}, { _id: true });

const cartSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'User reference is required'],
    unique: true,
    index: true
  },
  sessionId: {
    type: String,
    index: true,
    sparse: true // For guest carts
  },
  items: [cartItemSchema],
  subtotal: {
    type: Number,
    default: 0,
    min: [0, 'Subtotal cannot be negative']
  },
  totalDiscount: {
    type: Number,
    default: 0,
    min: [0, 'Total discount cannot be negative']
  },
  totalItems: {
    type: Number,
    default: 0,
    min: [0, 'Total items cannot be negative']
  },
  totalQuantity: {
    type: Number,
    default: 0,
    min: [0, 'Total quantity cannot be negative']
  },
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
      required: true,
      min: [0, 'Discount value cannot be negative']
    },
    discountAmount: {
      type: Number,
      required: true,
      min: [0, 'Discount amount cannot be negative']
    },
    appliedAt: {
      type: Date,
      default: Date.now
    }
  }],
  shippingInfo: {
    method: {
      type: String,
      enum: ['standard', 'express', 'overnight', 'pickup'],
      default: 'standard'
    },
    cost: {
      type: Number,
      default: 0,
      min: [0, 'Shipping cost cannot be negative']
    },
    estimatedDelivery: {
      type: Date
    },
    freeShippingEligible: {
      type: Boolean,
      default: false
    }
  },
  taxInfo: {
    taxRate: {
      type: Number,
      default: 0,
      min: [0, 'Tax rate cannot be negative'],
      max: [1, 'Tax rate cannot exceed 100%']
    },
    taxAmount: {
      type: Number,
      default: 0,
      min: [0, 'Tax amount cannot be negative']
    }
  },
  grandTotal: {
    type: Number,
    default: 0,
    min: [0, 'Grand total cannot be negative']
  },
  currency: {
    type: String,
    enum: ['USD', 'EUR', 'GBP', 'CAD', 'AUD'],
    default: 'USD'
  },
  status: {
    type: String,
    enum: ['active', 'abandoned', 'converted', 'expired'],
    default: 'active'
  },
  lastActivity: {
    type: Date,
    default: Date.now
  },
  expiresAt: {
    type: Date,
    default: function() {
      // Cart expires in 30 days for logged-in users, 7 days for guest users
      const days = this.user ? 30 : 7;
      return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    },
    index: { expireAfterSeconds: 0 }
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
    userAgent: String
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes for better performance
cartSchema.index({ user: 1, status: 1 });
cartSchema.index({ sessionId: 1 }, { sparse: true });
cartSchema.index({ lastActivity: -1 });
cartSchema.index({ expiresAt: 1 });

// Virtual for savings calculation
cartSchema.virtual('totalSavings').get(function() {
  return this.totalDiscount;
});

// Virtual for items count
cartSchema.virtual('itemsCount').get(function() {
  return this.items.length;
});

// Pre-save middleware to update cart totals
cartSchema.pre('save', function(next) {
  this.calculateTotals();
  this.lastActivity = new Date();
  next();
});

// Method to calculate all cart totals
cartSchema.methods.calculateTotals = function() {
  // Calculate item totals
  this.totalItems = this.items.length;
  this.totalQuantity = this.items.reduce((sum, item) => sum + item.quantity, 0);
  this.subtotal = this.items.reduce((sum, item) => sum + item.totalPrice, 0);
  
  // Calculate coupon discounts
  this.totalDiscount = this.appliedCoupons.reduce((sum, coupon) => sum + coupon.discountAmount, 0);
  
  // Calculate tax
  const taxableAmount = Math.max(0, this.subtotal - this.totalDiscount);
  this.taxInfo.taxAmount = taxableAmount * (this.taxInfo.taxRate || 0);
  
  // Calculate grand total
  this.grandTotal = this.subtotal - this.totalDiscount + this.shippingInfo.cost + this.taxInfo.taxAmount;
  
  // Check free shipping eligibility
  const freeShippingThreshold = 75; // $75 for free shipping
  this.shippingInfo.freeShippingEligible = this.subtotal >= freeShippingThreshold;
  if (this.shippingInfo.freeShippingEligible && this.shippingInfo.method === 'standard') {
    this.shippingInfo.cost = 0;
    this.grandTotal = this.subtotal - this.totalDiscount + this.taxInfo.taxAmount;
  }
};

// Method to add item to cart
cartSchema.methods.addItem = function(productId, quantity, unitPrice, variant = {}) {
  const existingItemIndex = this.items.findIndex(item => {
    return item.product.toString() === productId.toString() &&
           JSON.stringify(item.selectedVariant) === JSON.stringify(variant);
  });
  
  if (existingItemIndex > -1) {
    // Update existing item
    this.items[existingItemIndex].quantity += quantity;
    this.items[existingItemIndex].totalPrice = this.items[existingItemIndex].quantity * unitPrice;
    this.items[existingItemIndex].lastModified = new Date();
  } else {
    // Add new item
    this.items.push({
      product: productId,
      quantity,
      unitPrice,
      totalPrice: quantity * unitPrice,
      selectedVariant: variant
    });
  }
  
  this.calculateTotals();
};

// Method to remove item from cart
cartSchema.methods.removeItem = function(itemId) {
  this.items.id(itemId).remove();
  this.calculateTotals();
};

// Method to update item quantity
cartSchema.methods.updateItemQuantity = function(itemId, quantity) {
  const item = this.items.id(itemId);
  if (item) {
    item.quantity = quantity;
    item.totalPrice = item.quantity * item.unitPrice;
    item.lastModified = new Date();
    this.calculateTotals();
  }
};

// Method to clear cart
cartSchema.methods.clearCart = function() {
  this.items = [];
  this.appliedCoupons = [];
  this.calculateTotals();
};

// Method to apply coupon
cartSchema.methods.applyCoupon = function(couponCode, discountType, discountValue) {
  // Check if coupon already applied
  const existingCoupon = this.appliedCoupons.find(coupon => coupon.code === couponCode.toUpperCase());
  if (existingCoupon) {
    throw new Error('Coupon already applied');
  }
  
  let discountAmount = 0;
  if (discountType === 'percentage') {
    discountAmount = this.subtotal * (discountValue / 100);
  } else if (discountType === 'fixed_amount') {
    discountAmount = Math.min(discountValue, this.subtotal);
  }
  
  this.appliedCoupons.push({
    code: couponCode.toUpperCase(),
    discountType,
    discountValue,
    discountAmount
  });
  
  this.calculateTotals();
};

// Method to remove coupon
cartSchema.methods.removeCoupon = function(couponCode) {
  this.appliedCoupons = this.appliedCoupons.filter(
    coupon => coupon.code !== couponCode.toUpperCase()
  );
  this.calculateTotals();
};

// Static method to find cart by user or session
cartSchema.statics.findByUserOrSession = function(userId, sessionId) {
  const query = {};
  if (userId) {
    query.user = userId;
  } else if (sessionId) {
    query.sessionId = sessionId;
    query.user = { $exists: false };
  } else {
    return null;
  }
  
  return this.findOne({ ...query, status: 'active' });
};

// Static method to merge guest cart with user cart
cartSchema.statics.mergeGuestCart = async function(userId, sessionId) {
  const [userCart, guestCart] = await Promise.all([
    this.findOne({ user: userId, status: 'active' }),
    this.findOne({ sessionId, user: { $exists: false }, status: 'active' })
  ]);
  
  if (!guestCart) return userCart;
  
  if (!userCart) {
    // Convert guest cart to user cart
    guestCart.user = userId;
    guestCart.sessionId = undefined;
    return await guestCart.save();
  }
  
  // Merge items from guest cart to user cart
  for (const guestItem of guestCart.items) {
    userCart.addItem(
      guestItem.product,
      guestItem.quantity,
      guestItem.unitPrice,
      guestItem.selectedVariant
    );
  }
  
  // Delete guest cart
  await guestCart.deleteOne();
  
  return await userCart.save();
};

// Static method to cleanup expired carts
cartSchema.statics.cleanupExpiredCarts = function() {
  return this.deleteMany({
    $or: [
      { expiresAt: { $lte: new Date() } },
      { status: 'expired' },
      { 
        status: 'abandoned',
        lastActivity: { $lte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } // 7 days old abandoned carts
      }
    ]
  });
};

const Cart = mongoose.model('Cart', cartSchema);

module.exports = Cart;
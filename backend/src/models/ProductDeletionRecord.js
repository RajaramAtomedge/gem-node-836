const mongoose = require('mongoose');

const productDeletionRecordSchema = new mongoose.Schema({
  originalProductId: {
    type: mongoose.Schema.Types.ObjectId,
    required: [true, 'Original product ID is required'],
    index: true
  },
  productSnapshot: {
    name: {
      type: String,
      required: [true, 'Product name is required']
    },
    description: String,
    sku: {
      type: String,
      required: [true, 'SKU is required']
    },
    price: {
      type: Number,
      required: [true, 'Price is required']
    },
    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProductCategory'
    },
    brand: String,
    stockQuantity: {
      type: Number,
      default: 0
    },
    inStock: {
      type: Boolean,
      default: false
    },
    imageUrl: String,
    images: [String],
    tags: [String],
    specifications: {
      type: Map,
      of: mongoose.Schema.Types.Mixed
    },
    variants: [{
      name: String,
      sku: String,
      price: Number,
      stockQuantity: Number,
      attributes: {
        type: Map,
        of: mongoose.Schema.Types.Mixed
      }
    }],
    isActive: Boolean,
    isFeatured: Boolean,
    discount: {
      type: Number,
      default: 0
    },
    version: {
      type: Number,
      default: 1
    },
    createdAt: Date,
    updatedAt: Date
  },
  deletedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Deleted by user is required'],
    index: true
  },
  deletionType: {
    type: String,
    enum: ['soft_delete', 'hard_delete', 'archive', 'bulk_delete'],
    required: [true, 'Deletion type is required'],
    index: true
  },
  deletionReason: {
    type: String,
    enum: [
      'discontinued',
      'out_of_stock_permanent',
      'duplicate',
      'policy_violation',
      'quality_issues',
      'supplier_issues',
      'admin_request',
      'bulk_cleanup',
      'migration',
      'other'
    ],
    required: [true, 'Deletion reason is required']
  },
  customReason: {
    type: String,
    trim: true,
    maxlength: [500, 'Custom reason cannot exceed 500 characters']
  },
  metadata: {
    ipAddress: {
      type: String,
      required: true
    },
    userAgent: String,
    sessionId: String,
    source: {
      type: String,
      enum: ['admin_panel', 'api', 'bulk_operation', 'system'],
      default: 'admin_panel'
    },
    requestId: String
  },
  relatedData: {
    orderCount: {
      type: Number,
      default: 0
    },
    cartCount: {
      type: Number,
      default: 0
    },
    wishlistCount: {
      type: Number,
      default: 0
    },
    reviewCount: {
      type: Number,
      default: 0
    },
    viewCount: {
      type: Number,
      default: 0
    },
    revenue: {
      total: {
        type: Number,
        default: 0
      },
      lastMonth: {
        type: Number,
        default: 0
      }
    }
  },
  impact: {
    affectsActiveOrders: {
      type: Boolean,
      default: false
    },
    affectsInventory: {
      type: Boolean,
      default: false
    },
    requiresNotification: {
      type: Boolean,
      default: false
    },
    cascadingDeletes: [{
      collection: String,
      count: Number,
      details: String
    }]
  },
  recovery: {
    canRecover: {
      type: Boolean,
      default: true
    },
    recoveryExpiry: {
      type: Date,
      default: function() {
        return new Date(Date.now() + 90 * 24 * 60 * 60 * 1000); // 90 days
      }
    },
    recoveredAt: Date,
    recoveredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    newProductId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product'
    }
  },
  verification: {
    isVerified: {
      type: Boolean,
      default: false
    },
    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    verifiedAt: Date,
    requiresApproval: {
      type: Boolean,
      default: false
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    approvedAt: Date
  },
  notifications: {
    adminNotified: {
      type: Boolean,
      default: false
    },
    customersNotified: {
      type: Boolean,
      default: false
    },
    suppliersNotified: {
      type: Boolean,
      default: false
    },
    notificationsSentAt: Date
  }
}, {
  timestamps: true
});

// Indexes for better performance
productDeletionRecordSchema.index({ originalProductId: 1 });
productDeletionRecordSchema.index({ deletedBy: 1, createdAt: -1 });
productDeletionRecordSchema.index({ deletionType: 1, createdAt: -1 });
productDeletionRecordSchema.index({ deletionReason: 1, createdAt: -1 });
productDeletionRecordSchema.index({ 'recovery.canRecover': 1, 'recovery.recoveryExpiry': 1 });
productDeletionRecordSchema.index({ 'verification.requiresApproval': 1, 'verification.isVerified': 1 });
productDeletionRecordSchema.index({ createdAt: -1 });

// TTL index to automatically delete old records (2 years)
productDeletionRecordSchema.index({ createdAt: 1 }, { expireAfterSeconds: 63072000 });

// Virtual for deletion age
productDeletionRecordSchema.virtual('deletionAge').get(function() {
  return Date.now() - this.createdAt.getTime();
});

// Virtual for recovery status
productDeletionRecordSchema.virtual('recoveryStatus').get(function() {
  if (this.recovery.recoveredAt) return 'recovered';
  if (!this.recovery.canRecover) return 'permanent';
  if (new Date() > this.recovery.recoveryExpiry) return 'expired';
  return 'recoverable';
});

// Method to check if product can be recovered
productDeletionRecordSchema.methods.canBeRecovered = function() {
  return this.recovery.canRecover && 
         new Date() < this.recovery.recoveryExpiry && 
         !this.recovery.recoveredAt;
};

// Method to mark as recovered
productDeletionRecordSchema.methods.markAsRecovered = function(recoveredBy, newProductId) {
  this.recovery.recoveredAt = new Date();
  this.recovery.recoveredBy = recoveredBy;
  this.recovery.newProductId = newProductId;
  return this.save();
};

// Static method to create deletion record
productDeletionRecordSchema.statics.createDeletionRecord = function(deletionData) {
  return this.create({
    originalProductId: deletionData.productId,
    productSnapshot: deletionData.productSnapshot,
    deletedBy: deletionData.deletedBy,
    deletionType: deletionData.deletionType,
    deletionReason: deletionData.deletionReason,
    customReason: deletionData.customReason,
    metadata: deletionData.metadata,
    relatedData: deletionData.relatedData,
    impact: deletionData.impact,
    verification: deletionData.verification
  });
};

// Static method to get deletion statistics
productDeletionRecordSchema.statics.getDeletionStats = function(days = 30) {
  const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  
  return this.aggregate([
    {
      $match: {
        createdAt: { $gte: startDate }
      }
    },
    {
      $group: {
        _id: null,
        totalDeletions: { $sum: 1 },
        reasonBreakdown: {
          $push: '$deletionReason'
        },
        typeBreakdown: {
          $push: '$deletionType'
        },
        totalRevenueLost: { $sum: '$relatedData.revenue.total' },
        recoverableCount: {
          $sum: { $cond: [{ $eq: ['$recovery.canRecover', true] }, 1, 0] }
        }
      }
    }
  ]);
};

// Static method to find recoverable products
productDeletionRecordSchema.statics.findRecoverable = function(limit = 50) {
  return this.find({
    'recovery.canRecover': true,
    'recovery.recoveryExpiry': { $gt: new Date() },
    'recovery.recoveredAt': { $exists: false }
  })
  .populate('deletedBy', 'firstName lastName email')
  .sort({ createdAt: -1 })
  .limit(limit);
};

const ProductDeletionRecord = mongoose.model('ProductDeletionRecord', productDeletionRecordSchema);

module.exports = ProductDeletionRecord;
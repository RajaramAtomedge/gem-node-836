const mongoose = require('mongoose');

const productUpdateHistorySchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: [true, 'Product reference is required'],
    index: true
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Updated by user is required'],
    index: true
  },
  version: {
    type: Number,
    required: [true, 'Version number is required'],
    min: 1
  },
  updateType: {
    type: String,
    enum: [
      'basic_info',
      'pricing',
      'inventory',
      'images',
      'specifications',
      'variants',
      'seo',
      'status_change',
      'bulk_update',
      'full_update'
    ],
    required: [true, 'Update type is required'],
    index: true
  },
  changes: {
    fieldsModified: [{
      field: {
        type: String,
        required: true
      },
      previousValue: {
        type: mongoose.Schema.Types.Mixed
      },
      newValue: {
        type: mongoose.Schema.Types.Mixed
      },
      dataType: {
        type: String,
        enum: ['string', 'number', 'boolean', 'object', 'array', 'date']
      }
    }],
    addedFields: [{
      field: String,
      value: mongoose.Schema.Types.Mixed
    }],
    removedFields: [{
      field: String,
      previousValue: mongoose.Schema.Types.Mixed
    }]
  },
  previousData: {
    type: mongoose.Schema.Types.Mixed
  },
  newData: {
    type: mongoose.Schema.Types.Mixed
  },
  changeReason: {
    type: String,
    trim: true,
    maxlength: [500, 'Change reason cannot exceed 500 characters']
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
      enum: ['admin_panel', 'api', 'bulk_import', 'system'],
      default: 'admin_panel'
    },
    automaticUpdate: {
      type: Boolean,
      default: false
    }
  },
  validation: {
    isValid: {
      type: Boolean,
      default: true
    },
    errors: [{
      field: String,
      message: String,
      code: String
    }],
    warnings: [{
      field: String,
      message: String,
      code: String
    }]
  },
  impact: {
    affectsPrice: {
      type: Boolean,
      default: false
    },
    affectsStock: {
      type: Boolean,
      default: false
    },
    affectsVisibility: {
      type: Boolean,
      default: false
    },
    requiresReindex: {
      type: Boolean,
      default: false
    }
  },
  rollbackData: {
    canRollback: {
      type: Boolean,
      default: true
    },
    rollbackExpiry: {
      type: Date,
      default: function() {
        return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days
      }
    },
    rolledBackAt: Date,
    rolledBackBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    }
  }
}, {
  timestamps: true
});

// Indexes for better performance
productUpdateHistorySchema.index({ product: 1, createdAt: -1 });
productUpdateHistorySchema.index({ updatedBy: 1, createdAt: -1 });
productUpdateHistorySchema.index({ updateType: 1, createdAt: -1 });
productUpdateHistorySchema.index({ version: 1, product: 1 });
productUpdateHistorySchema.index({ 'rollbackData.canRollback': 1, 'rollbackData.rollbackExpiry': 1 });

// TTL index to automatically delete old history records (1 year)
productUpdateHistorySchema.index({ createdAt: 1 }, { expireAfterSeconds: 31536000 });

// Virtual for change summary
productUpdateHistorySchema.virtual('changeSummary').get(function() {
  const totalChanges = this.changes.fieldsModified.length + 
                      this.changes.addedFields.length + 
                      this.changes.removedFields.length;
  
  return {
    totalChanges,
    fieldsModified: this.changes.fieldsModified.length,
    fieldsAdded: this.changes.addedFields.length,
    fieldsRemoved: this.changes.removedFields.length
  };
});

// Method to check if rollback is available
productUpdateHistorySchema.methods.canBeRolledBack = function() {
  return this.rollbackData.canRollback && 
         new Date() < this.rollbackData.rollbackExpiry && 
         !this.rollbackData.rolledBackAt;
};

// Static method to create update record
productUpdateHistorySchema.statics.recordUpdate = function(updateData) {
  return this.create({
    product: updateData.productId,
    updatedBy: updateData.userId,
    version: updateData.version,
    updateType: updateData.updateType,
    changes: updateData.changes,
    previousData: updateData.previousData,
    newData: updateData.newData,
    changeReason: updateData.changeReason,
    metadata: updateData.metadata,
    validation: updateData.validation,
    impact: updateData.impact
  });
};

// Static method to get product history
productUpdateHistorySchema.statics.getProductHistory = function(productId, limit = 50) {
  return this.find({ product: productId })
    .populate('updatedBy', 'firstName lastName email')
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
};

// Static method to get rollback candidates
productUpdateHistorySchema.statics.getRollbackCandidates = function(productId, days = 7) {
  const cutoffDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  
  return this.find({
    product: productId,
    createdAt: { $gte: cutoffDate },
    'rollbackData.canRollback': true,
    'rollbackData.rollbackExpiry': { $gt: new Date() },
    'rollbackData.rolledBackAt': { $exists: false }
  })
  .populate('updatedBy', 'firstName lastName')
  .sort({ createdAt: -1 })
  .limit(10);
};

const ProductUpdateHistory = mongoose.model('ProductUpdateHistory', productUpdateHistorySchema);

module.exports = ProductUpdateHistory;
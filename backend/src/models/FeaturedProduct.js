const mongoose = require('mongoose');

const featuredProductSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: [true, 'Product reference is required']
  },
  displayOrder: {
    type: Number,
    required: [true, 'Display order is required'],
    min: [1, 'Display order must be at least 1']
  },
  featuredReason: {
    type: String,
    enum: ['best_seller', 'new_arrival', 'on_sale', 'recommended', 'limited_edition', 'staff_pick'],
    required: [true, 'Featured reason is required']
  },
  badge: {
    text: {
      type: String,
      trim: true,
      maxlength: [20, 'Badge text cannot exceed 20 characters']
    },
    color: {
      type: String,
      enum: ['red', 'blue', 'green', 'orange', 'purple', 'yellow'],
      default: 'red'
    }
  },
  discountPercentage: {
    type: Number,
    min: [0, 'Discount percentage cannot be negative'],
    max: [100, 'Discount percentage cannot exceed 100'],
    default: 0
  },
  featuredStartDate: {
    type: Date,
    default: Date.now
  },
  featuredEndDate: {
    type: Date,
    validate: {
      validator: function(value) {
        return !value || value > this.featuredStartDate;
      },
      message: 'Featured end date must be after start date'
    }
  },
  isActive: {
    type: Boolean,
    default: true
  },
  clicks: {
    type: Number,
    default: 0,
    min: [0, 'Clicks cannot be negative']
  },
  impressions: {
    type: Number,
    default: 0,
    min: [0, 'Impressions cannot be negative']
  },
  metadata: {
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    lastModifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [200, 'Notes cannot exceed 200 characters']
    }
  }
}, {
  timestamps: true
});

// Compound index to ensure unique product per active featured status
featuredProductSchema.index({ product: 1, isActive: 1 }, { unique: true, partialFilterExpression: { isActive: true } });

// Index for efficient querying
featuredProductSchema.index({ displayOrder: 1, isActive: 1 });
featuredProductSchema.index({ featuredStartDate: 1, featuredEndDate: 1 });
featuredProductSchema.index({ featuredReason: 1, isActive: 1 });

// Virtual for click-through rate
featuredProductSchema.virtual('clickThroughRate').get(function() {
  if (this.impressions === 0) return 0;
  return ((this.clicks / this.impressions) * 100).toFixed(2);
});

// Method to check if feature period is active
featuredProductSchema.methods.isCurrentlyFeatured = function() {
  const now = new Date();
  const startDate = this.featuredStartDate;
  const endDate = this.featuredEndDate;
  
  if (!this.isActive) return false;
  if (now < startDate) return false;
  if (endDate && now > endDate) return false;
  
  return true;
};

// Static method to find currently active featured products
featuredProductSchema.statics.findCurrentlyFeatured = function(limit = 10) {
  const now = new Date();
  return this.find({
    isActive: true,
    featuredStartDate: { $lte: now },
    $or: [
      { featuredEndDate: { $exists: false } },
      { featuredEndDate: null },
      { featuredEndDate: { $gte: now } }
    ]
  })
  .populate('product')
  .sort({ displayOrder: 1 })
  .limit(limit);
};

// Method to increment clicks
featuredProductSchema.methods.incrementClicks = function() {
  this.clicks += 1;
  return this.save();
};

// Method to increment impressions
featuredProductSchema.methods.incrementImpressions = function() {
  this.impressions += 1;
  return this.save();
};

// Pre-save middleware to auto-deactivate expired featured products
featuredProductSchema.pre('save', function(next) {
  const now = new Date();
  if (this.featuredEndDate && now > this.featuredEndDate) {
    this.isActive = false;
  }
  next();
});

const FeaturedProduct = mongoose.model('FeaturedProduct', featuredProductSchema);

module.exports = FeaturedProduct;
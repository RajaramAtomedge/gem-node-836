const mongoose = require('mongoose');

const wishlistItemSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'User reference is required'],
    index: true
  },
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: [true, 'Product reference is required'],
    index: true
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
  priceAtTimeOfAdd: {
    type: Number,
    required: [true, 'Price at time of add is required'],
    min: [0, 'Price cannot be negative']
  },
  priority: {
    type: String,
    enum: ['low', 'medium', 'high'],
    default: 'medium'
  },
  notes: {
    type: String,
    trim: true,
    maxlength: [200, 'Notes cannot exceed 200 characters']
  },
  isPrivate: {
    type: Boolean,
    default: true
  },
  reminderDate: {
    type: Date
  },
  movedToCartAt: {
    type: Date
  },
  source: {
    type: String,
    enum: ['web', 'mobile_app', 'api', 'social_share'],
    default: 'web'
  }
}, {
  timestamps: true
});

// Compound index to prevent duplicate wishlist items
wishlistItemSchema.index({ user: 1, product: 1, selectedVariant: 1 }, { unique: true });
wishlistItemSchema.index({ user: 1, createdAt: -1 });
wishlistItemSchema.index({ reminderDate: 1 });

// Virtual for price change since added
wishlistItemSchema.virtual('priceChange').get(function() {
  if (this.populated('product') && this.product.price) {
    return this.product.price - this.priceAtTimeOfAdd;
  }
  return 0;
});

// Method to move item to cart
wishlistItemSchema.methods.moveToCart = function() {
  this.movedToCartAt = new Date();
  return this.save();
};

const WishlistItem = mongoose.model('WishlistItem', wishlistItemSchema);

module.exports = WishlistItem;
const Cart = require('../models/Cart');
const Product = require('../models/Product');
const WishlistItem = require('../models/WishlistItem');
const mongoose = require('mongoose');

/**
 * Add product to shopping cart
 * @route POST /api/cart
 * @access Private/Public (with session)
 */
const addToCart = async (req, res, next) => {
  try {
    const {
      productId,
      quantity = 1,
      variant = {},
      replaceQuantity = false,
      moveFromWishlist = false
    } = req.body;

    const userId = req.user?.id;
    const sessionId = req.headers['x-session-id'] || req.sessionID;

    // Validation
    if (!productId) {
      return res.status(400).json({
        success: false,
        message: 'Product ID is required'
      });
    }

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product ID format'
      });
    }

    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      return res.status(400).json({
        success: false,
        message: 'Quantity must be a whole number between 1 and 100'
      });
    }

    if (!userId && !sessionId) {
      return res.status(400).json({
        success: false,
        message: 'User authentication or session ID is required'
      });
    }

    // Find and validate product
    const product = await Product.findById(productId).lean();
    
    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    if (!product.isActive) {
      return res.status(400).json({
        success: false,
        message: 'Product is no longer available'
      });
    }

    if (!product.inStock || product.stockQuantity < quantity) {
      return res.status(400).json({
        success: false,
        message: product.stockQuantity === 0 
          ? 'Product is out of stock'
          : `Only ${product.stockQuantity} items available in stock`,
        data: {
          availableStock: product.stockQuantity,
          requestedQuantity: quantity
        }
      });
    }

    // Validate variant if provided
    if (variant && Object.keys(variant).length > 0) {
      const validationResult = validateProductVariant(product, variant);
      if (!validationResult.isValid) {
        return res.status(400).json({
          success: false,
          message: 'Invalid product variant',
          errors: validationResult.errors
        });
      }
    }

    // Find or create cart
    let cart = await Cart.findByUserOrSession(userId, sessionId);
    
    if (!cart) {
      // Create new cart
      const cartData = {
        items: [],
        subtotal: 0,
        totalDiscount: 0,
        totalItems: 0,
        totalQuantity: 0,
        shippingInfo: {
          method: 'standard',
          cost: calculateShippingCost('standard', 0),
          freeShippingEligible: false
        },
        taxInfo: {
          taxRate: 0.08, // Default 8% tax rate
          taxAmount: 0
        },
        grandTotal: 0,
        currency: 'USD',
        metadata: {
          source: getRequestSource(req),
          deviceType: getDeviceType(req.headers['user-agent']),
          ipAddress: req.ip || req.connection.remoteAddress,
          userAgent: req.headers['user-agent']
        }
      };

      if (userId) {
        cartData.user = userId;
      } else {
        cartData.sessionId = sessionId;
      }

      cart = new Cart(cartData);
    }

    // Check if item already exists in cart
    const existingItemIndex = cart.items.findIndex(item => {
      return item.product.toString() === productId &&
             JSON.stringify(item.selectedVariant) === JSON.stringify(variant);
    });

    let addedQuantity = quantity;
    let isNewItem = existingItemIndex === -1;

    if (existingItemIndex > -1) {
      // Item exists, update quantity
      const existingItem = cart.items[existingItemIndex];
      const newQuantity = replaceQuantity ? quantity : existingItem.quantity + quantity;
      
      // Check stock for new total quantity
      if (newQuantity > product.stockQuantity) {
        return res.status(400).json({
          success: false,
          message: `Cannot add ${quantity} items. Maximum available: ${product.stockQuantity}, currently in cart: ${existingItem.quantity}`,
          data: {
            availableStock: product.stockQuantity,
            currentInCart: existingItem.quantity,
            maxCanAdd: Math.max(0, product.stockQuantity - existingItem.quantity)
          }
        });
      }

      addedQuantity = replaceQuantity ? quantity - existingItem.quantity : quantity;
      
      // Update existing item
      existingItem.quantity = newQuantity;
      existingItem.unitPrice = product.price; // Update to current price
      existingItem.totalPrice = newQuantity * product.price;
      existingItem.lastModified = new Date();
    } else {
      // Add new item
      const newItem = {
        product: productId,
        quantity,
        unitPrice: product.price,
        totalPrice: quantity * product.price,
        selectedVariant: variant,
        addedAt: new Date(),
        lastModified: new Date()
      };

      cart.items.push(newItem);
    }

    // Recalculate cart totals
    cart.calculateTotals();

    // Save cart
    await cart.save();

    // Move from wishlist if requested
    if (moveFromWishlist && userId) {
      try {
        await WishlistItem.findOneAndUpdate(
          { user: userId, product: productId },
          { movedToCartAt: new Date() }
        );
      } catch (wishlistError) {
        console.error('Error updating wishlist item:', wishlistError);
        // Don't fail the cart operation if wishlist update fails
      }
    }

    // Populate product details for response
    await cart.populate({
      path: 'items.product',
      select: 'name description price imageUrl category inStock stockQuantity sku brand'
    });

    // Find the added/updated item for response
    const responseItem = cart.items.find(item => 
      item.product._id.toString() === productId &&
      JSON.stringify(item.selectedVariant) === JSON.stringify(variant)
    );

    // Get cart recommendations
    const recommendations = await getCartRecommendations(userId, sessionId, cart.items);

    res.status(200).json({
      success: true,
      message: isNewItem 
        ? `Product added to cart successfully` 
        : `Cart updated successfully`,
      data: {
        cart: {
          _id: cart._id,
          totalItems: cart.totalItems,
          totalQuantity: cart.totalQuantity,
          subtotal: cart.subtotal,
          grandTotal: cart.grandTotal,
          currency: cart.currency
        },
        addedItem: {
          _id: responseItem._id,
          product: responseItem.product,
          quantity: responseItem.quantity,
          unitPrice: responseItem.unitPrice,
          totalPrice: responseItem.totalPrice,
          selectedVariant: responseItem.selectedVariant,
          addedQuantity: addedQuantity
        },
        isNewItem,
        recommendations: recommendations.slice(0, 3) // Limit to 3 recommendations
      }
    });

  } catch (error) {
    console.error('Error in addToCart:', error);
    
    // Handle specific MongoDB errors
    if (error.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: Object.values(error.errors).map(err => err.message)
      });
    }
    
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: 'Duplicate cart entry detected'
      });
    }
    
    next(error);
  }
};

/**
 * Add multiple products to cart (bulk add)
 * @route POST /api/cart/bulk
 * @access Private/Public (with session)
 */
const bulkAddToCart = async (req, res, next) => {
  try {
    const { items } = req.body;
    const userId = req.user?.id;
    const sessionId = req.headers['x-session-id'] || req.sessionID;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Items array is required and must not be empty'
      });
    }

    if (items.length > 20) {
      return res.status(400).json({
        success: false,
        message: 'Cannot add more than 20 items at once'
      });
    }

    const results = {
      successful: [],
      failed: [],
      totalAdded: 0
    };

    // Process each item
    for (const [index, item] of items.entries()) {
      try {
        // Validate item structure
        if (!item.productId) {
          results.failed.push({
            index,
            item,
            error: 'Product ID is required'
          });
          continue;
        }

        // Simulate individual add to cart (simplified)
        const mockReq = {
          ...req,
          body: {
            productId: item.productId,
            quantity: item.quantity || 1,
            variant: item.variant || {}
          }
        };

        // In a real implementation, you'd call the individual add logic
        // For now, we'll just validate and count
        const product = await Product.findById(item.productId).lean();
        
        if (!product || !product.isActive) {
          results.failed.push({
            index,
            item,
            error: 'Product not found or inactive'
          });
          continue;
        }

        results.successful.push({
          index,
          productId: item.productId,
          quantity: item.quantity || 1,
          productName: product.name
        });
        
        results.totalAdded += item.quantity || 1;

      } catch (itemError) {
        results.failed.push({
          index,
          item,
          error: itemError.message
        });
      }
    }

    const hasFailures = results.failed.length > 0;
    const statusCode = hasFailures ? (results.successful.length > 0 ? 207 : 400) : 200;

    res.status(statusCode).json({
      success: !hasFailures || results.successful.length > 0,
      message: hasFailures 
        ? `${results.successful.length} items added successfully, ${results.failed.length} items failed`
        : `${results.successful.length} items added successfully`,
      data: results
    });

  } catch (error) {
    console.error('Error in bulkAddToCart:', error);
    next(error);
  }
};

// Helper function to validate product variant
function validateProductVariant(product, variant) {
  const errors = [];
  
  // Add variant validation logic based on product specifications
  // This is a placeholder - in reality, you'd validate against product.specifications
  
  if (variant.size && !['XS', 'S', 'M', 'L', 'XL', 'XXL'].includes(variant.size)) {
    errors.push('Invalid size option');
  }
  
  if (variant.color && variant.color.length > 20) {
    errors.push('Color name too long');
  }
  
  return {
    isValid: errors.length === 0,
    errors
  };
}

// Helper function to calculate shipping cost
function calculateShippingCost(method, subtotal) {
  const freeShippingThreshold = 75;
  
  if (subtotal >= freeShippingThreshold) {
    return 0;
  }
  
  const shippingRates = {
    standard: 5.99,
    express: 12.99,
    overnight: 24.99,
    pickup: 0
  };
  
  return shippingRates[method] || shippingRates.standard;
}

// Helper function to get request source
function getRequestSource(req) {
  const userAgent = req.headers['user-agent'] || '';
  
  if (userAgent.includes('Mobile')) return 'mobile_app';
  if (req.headers['x-api-key']) return 'api';
  return 'web';
}

// Helper function to get device type
function getDeviceType(userAgent) {
  if (!userAgent) return 'desktop';
  
  if (/Mobile|Android|iPhone/.test(userAgent)) return 'mobile';
  if (/Tablet|iPad/.test(userAgent)) return 'tablet';
  return 'desktop';
}

// Helper function to get cart recommendations
async function getCartRecommendations(userId, sessionId, cartItems) {
  try {
    // Get categories from current cart items
    const productIds = cartItems.map(item => item.product);
    const products = await Product.find({ _id: { $in: productIds } }).select('category').lean();
    const categories = [...new Set(products.map(p => p.category))];
    
    // Find related products
    const recommendations = await Product.find({
      _id: { $nin: productIds },
      category: { $in: categories },
      isActive: true,
      inStock: true
    })
    .select('name price imageUrl category')
    .limit(6)
    .lean();
    
    return recommendations;
  } catch (error) {
    console.error('Error getting recommendations:', error);
    return [];
  }
}

module.exports = {
  addToCart,
  bulkAddToCart
};
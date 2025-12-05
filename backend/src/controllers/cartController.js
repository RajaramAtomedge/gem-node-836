const Cart = require('../models/Cart');
const Product = require('../models/Product');
const mongoose = require('mongoose');

/**
 * Get user's shopping cart
 * @route GET /api/cart
 * @access Private/Public (with session)
 */
const getCart = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    const sessionId = req.headers['x-session-id'] || req.sessionID;
    
    if (!userId && !sessionId) {
      return res.status(400).json({
        success: false,
        message: 'User authentication or session ID is required'
      });
    }

    // Find cart by user or session
    let cart = await Cart.findByUserOrSession(userId, sessionId)
      .populate({
        path: 'items.product',
        select: 'name description price imageUrl category inStock stockQuantity sku brand isActive',
        match: { isActive: true }
      })
      .lean();

    // If no cart found, return empty cart structure
    if (!cart) {
      const emptyCart = {
        _id: null,
        user: userId || null,
        sessionId: userId ? null : sessionId,
        items: [],
        subtotal: 0,
        totalDiscount: 0,
        totalItems: 0,
        totalQuantity: 0,
        appliedCoupons: [],
        shippingInfo: {
          method: 'standard',
          cost: 0,
          freeShippingEligible: false
        },
        taxInfo: {
          taxRate: 0.08, // Default 8% tax rate
          taxAmount: 0
        },
        grandTotal: 0,
        currency: 'USD',
        status: 'active',
        lastActivity: new Date(),
        itemsCount: 0,
        totalSavings: 0
      };

      return res.status(200).json({
        success: true,
        message: 'Empty cart retrieved successfully',
        data: {
          cart: emptyCart,
          recommendations: await getCartRecommendations(userId, sessionId)
        }
      });
    }

    // Filter out items with inactive products
    const validItems = cart.items.filter(item => item.product && item.product.isActive);
    const removedItemsCount = cart.items.length - validItems.length;
    
    if (removedItemsCount > 0) {
      // Update cart to remove invalid items
      const updatedCart = await Cart.findById(cart._id);
      updatedCart.items = updatedCart.items.filter(item => 
        validItems.some(validItem => validItem._id.toString() === item._id.toString())
      );
      await updatedCart.save();
      cart = updatedCart.toObject();
    }

    // Enrich cart data
    const enrichedCart = await enrichCartData(cart);

    // Get recommendations
    const recommendations = await getCartRecommendations(userId, sessionId, cart.items);

    res.status(200).json({
      success: true,
      message: 'Cart retrieved successfully',
      data: {
        cart: enrichedCart,
        recommendations,
        ...(removedItemsCount > 0 && {
          warnings: [
            `${removedItemsCount} item(s) were removed from your cart because they are no longer available`
          ]
        })
      }
    });

  } catch (error) {
    console.error('Error in getCart:', error);
    next(error);
  }
};

/**
 * Get cart summary (lightweight version)
 * @route GET /api/cart/summary
 * @access Private/Public (with session)
 */
const getCartSummary = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    const sessionId = req.headers['x-session-id'] || req.sessionID;
    
    const cart = await Cart.findByUserOrSession(userId, sessionId)
      .select('totalItems totalQuantity subtotal grandTotal currency lastActivity')
      .lean();

    const summary = cart ? {
      totalItems: cart.totalItems,
      totalQuantity: cart.totalQuantity,
      subtotal: cart.subtotal,
      grandTotal: cart.grandTotal,
      currency: cart.currency,
      lastActivity: cart.lastActivity,
      isEmpty: cart.totalItems === 0
    } : {
      totalItems: 0,
      totalQuantity: 0,
      subtotal: 0,
      grandTotal: 0,
      currency: 'USD',
      lastActivity: null,
      isEmpty: true
    };

    res.status(200).json({
      success: true,
      message: 'Cart summary retrieved successfully',
      data: { summary }
    });

  } catch (error) {
    console.error('Error in getCartSummary:', error);
    next(error);
  }
};

/**
 * Get cart item count
 * @route GET /api/cart/count
 * @access Private/Public (with session)
 */
const getCartItemCount = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    const sessionId = req.headers['x-session-id'] || req.sessionID;
    
    const cart = await Cart.findByUserOrSession(userId, sessionId)
      .select('totalItems totalQuantity')
      .lean();

    const count = cart ? {
      items: cart.totalItems,
      quantity: cart.totalQuantity
    } : {
      items: 0,
      quantity: 0
    };

    res.status(200).json({
      success: true,
      message: 'Cart item count retrieved successfully',
      data: { count }
    });

  } catch (error) {
    console.error('Error in getCartItemCount:', error);
    next(error);
  }
};

/**
 * Validate cart items (check stock, prices, etc.)
 * @route POST /api/cart/validate
 * @access Private/Public (with session)
 */
const validateCart = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    const sessionId = req.headers['x-session-id'] || req.sessionID;
    
    const cart = await Cart.findByUserOrSession(userId, sessionId)
      .populate('items.product', 'name price inStock stockQuantity isActive');

    if (!cart || cart.items.length === 0) {
      return res.status(200).json({
        success: true,
        message: 'Cart is empty',
        data: {
          isValid: true,
          issues: [],
          summary: { validItems: 0, invalidItems: 0, totalItems: 0 }
        }
      });
    }

    const validationResults = {
      isValid: true,
      issues: [],
      validItems: [],
      invalidItems: []
    };

    for (const item of cart.items) {
      const product = item.product;
      const itemIssues = [];

      // Check if product exists and is active
      if (!product || !product.isActive) {
        itemIssues.push('Product is no longer available');
      } else {
        // Check stock availability
        if (!product.inStock || product.stockQuantity < item.quantity) {
          if (product.stockQuantity === 0) {
            itemIssues.push('Product is out of stock');
          } else {
            itemIssues.push(`Only ${product.stockQuantity} items available (requested ${item.quantity})`);
          }
        }

        // Check price changes (allow 5% variance)
        const priceDifference = Math.abs(product.price - item.unitPrice) / item.unitPrice;
        if (priceDifference > 0.05) {
          itemIssues.push(`Price has changed from $${item.unitPrice.toFixed(2)} to $${product.price.toFixed(2)}`);
        }
      }

      const itemValidation = {
        itemId: item._id,
        productId: product?._id,
        productName: product?.name || 'Unknown Product',
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        currentPrice: product?.price,
        issues: itemIssues
      };

      if (itemIssues.length > 0) {
        validationResults.isValid = false;
        validationResults.issues.push(...itemIssues);
        validationResults.invalidItems.push(itemValidation);
      } else {
        validationResults.validItems.push(itemValidation);
      }
    }

    const summary = {
      validItems: validationResults.validItems.length,
      invalidItems: validationResults.invalidItems.length,
      totalItems: cart.items.length,
      hasIssues: !validationResults.isValid
    };

    res.status(200).json({
      success: true,
      message: validationResults.isValid ? 'Cart is valid' : 'Cart has validation issues',
      data: {
        ...validationResults,
        summary
      }
    });

  } catch (error) {
    console.error('Error in validateCart:', error);
    next(error);
  }
};

// Helper function to enrich cart data with additional information
async function enrichCartData(cart) {
  // Add estimated delivery dates
  const deliveryDates = {
    standard: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000), // 5 days
    express: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),   // 2 days
    overnight: new Date(Date.now() + 1 * 24 * 60 * 60 * 1000)  // 1 day
  };

  cart.shippingInfo.estimatedDelivery = deliveryDates[cart.shippingInfo.method] || deliveryDates.standard;

  // Add free shipping progress
  const freeShippingThreshold = 75;
  cart.freeShippingProgress = {
    threshold: freeShippingThreshold,
    current: cart.subtotal,
    remaining: Math.max(0, freeShippingThreshold - cart.subtotal),
    percentage: Math.min(100, (cart.subtotal / freeShippingThreshold) * 100)
  };

  // Add item availability status
  cart.items = cart.items.map(item => ({
    ...item,
    availability: item.product ? {
      inStock: item.product.inStock,
      stockQuantity: item.product.stockQuantity,
      isAvailable: item.product.inStock && item.product.stockQuantity >= item.quantity,
      maxOrderQuantity: Math.min(item.product.stockQuantity, 10)
    } : {
      inStock: false,
      stockQuantity: 0,
      isAvailable: false,
      maxOrderQuantity: 0
    }
  }));

  return cart;
}

// Helper function to get cart recommendations
async function getCartRecommendations(userId, sessionId, cartItems = []) {
  try {
    // Get product categories from cart items
    const cartCategories = cartItems
      .filter(item => item.product && item.product.category)
      .map(item => item.product.category);

    const uniqueCategories = [...new Set(cartCategories)];
    
    // Get product IDs already in cart
    const cartProductIds = cartItems
      .filter(item => item.product)
      .map(item => item.product._id.toString());

    // Find recommended products
    const recommendations = await Product.find({
      _id: { $nin: cartProductIds },
      category: { $in: uniqueCategories.length > 0 ? uniqueCategories : ['electronics', 'clothing'] },
      isActive: true,
      inStock: true
    })
    .select('name price imageUrl category stockQuantity')
    .limit(6)
    .lean();

    // If no category-based recommendations, get popular products
    if (recommendations.length < 4) {
      const popularProducts = await Product.find({
        _id: { $nin: [...cartProductIds, ...recommendations.map(p => p._id.toString())] },
        isActive: true,
        inStock: true
      })
      .select('name price imageUrl category stockQuantity')
      .limit(4 - recommendations.length)
      .lean();

      recommendations.push(...popularProducts);
    }

    return recommendations;
  } catch (error) {
    console.error('Error getting cart recommendations:', error);
    return [];
  }
}

module.exports = {
  getCart,
  getCartSummary,
  getCartItemCount,
  validateCart
};
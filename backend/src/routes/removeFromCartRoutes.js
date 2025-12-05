const express = require('express');
const {
  removeFromCart,
  bulkRemoveFromCart,
  clearCart
} = require('../controllers/removeFromCartController');

const router = express.Router();

// Authentication middleware (optional for guest carts)
const optionalAuth = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1] || req.cookies?.accessToken;
  
  if (token) {
    try {
      const jwt = require('jsonwebtoken');
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'fallback-secret-key');
      req.user = { id: decoded.id };
    } catch (error) {
      // Invalid token, continue as guest
      console.log('Invalid token provided, continuing as guest');
    }
  }
  
  next();
};

// Parameter validation middleware
const validateProductId = (req, res, next) => {
  const { productId } = req.params;
  
  if (!productId) {
    return res.status(400).json({
      success: false,
      message: 'Product ID is required',
      field: 'productId'
    });
  }
  
  const mongoose = require('mongoose');
  if (!mongoose.Types.ObjectId.isValid(productId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid product ID format',
      field: 'productId'
    });
  }
  
  next();
};

// Body validation for remove operations
const validateRemoveBody = (req, res, next) => {
  const { variant, removeAll, moveToWishlist } = req.body;
  
  // Validate variant if provided
  if (variant !== undefined) {
    if (typeof variant !== 'object' || variant === null) {
      return res.status(400).json({
        success: false,
        message: 'Variant must be an object',
        field: 'variant'
      });
    }
    
    // Validate variant structure
    const allowedVariantKeys = ['size', 'color', 'style', 'material'];
    const variantKeys = Object.keys(variant);
    const invalidKeys = variantKeys.filter(key => !allowedVariantKeys.includes(key));
    
    if (invalidKeys.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Invalid variant keys: ${invalidKeys.join(', ')}. Allowed keys: ${allowedVariantKeys.join(', ')}`,
        field: 'variant'
      });
    }
  }
  
  // Validate removeAll flag
  if (removeAll !== undefined && typeof removeAll !== 'boolean') {
    return res.status(400).json({
      success: false,
      message: 'removeAll must be a boolean',
      field: 'removeAll'
    });
  }
  
  // Validate moveToWishlist flag
  if (moveToWishlist !== undefined && typeof moveToWishlist !== 'boolean') {
    return res.status(400).json({
      success: false,
      message: 'moveToWishlist must be a boolean',
      field: 'moveToWishlist'
    });
  }
  
  // Check if moveToWishlist is requested but user is not authenticated
  if (moveToWishlist && !req.user?.id) {
    return res.status(400).json({
      success: false,
      message: 'User authentication required to move items to wishlist',
      field: 'moveToWishlist'
    });
  }
  
  next();
};

// Bulk validation middleware
const validateBulkRemove = (req, res, next) => {
  const { items } = req.body;
  
  if (!items || !Array.isArray(items)) {
    return res.status(400).json({
      success: false,
      message: 'Items must be an array'
    });
  }
  
  if (items.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Items array cannot be empty'
    });
  }
  
  if (items.length > 20) {
    return res.status(400).json({
      success: false,
      message: 'Cannot remove more than 20 items at once'
    });
  }
  
  // Validate each item
  const mongoose = require('mongoose');
  
  for (const [index, item] of items.entries()) {
    if (!item.productId) {
      return res.status(400).json({
        success: false,
        message: `Item at index ${index}: Product ID is required`
      });
    }
    
    if (!mongoose.Types.ObjectId.isValid(item.productId)) {
      return res.status(400).json({
        success: false,
        message: `Item at index ${index}: Invalid product ID format`
      });
    }
    
    if (item.variant !== undefined && typeof item.variant !== 'object') {
      return res.status(400).json({
        success: false,
        message: `Item at index ${index}: Variant must be an object`
      });
    }
  }
  
  next();
};

// Session validation middleware
const validateSession = (req, res, next) => {
  const userId = req.user?.id;
  const sessionId = req.headers['x-session-id'] || req.sessionID;
  
  if (!userId && !sessionId) {
    return res.status(400).json({
      success: false,
      message: 'Either user authentication or session ID is required. Please include X-Session-ID header for guest users.'
    });
  }
  
  // Validate session ID format
  if (sessionId && !/^[a-zA-Z0-9-_]{10,}$/.test(sessionId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid session ID format'
    });
  }
  
  next();
};

// Rate limiting middleware
const rateLimitRemoveOperations = (req, res, next) => {
  const identifier = req.user?.id || req.headers['x-session-id'] || req.ip;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const maxRequests = 30; // 30 remove operations per minute
  
  if (!req.app.locals.removeOperations) {
    req.app.locals.removeOperations = new Map();
  }
  
  const requests = req.app.locals.removeOperations.get(identifier) || [];
  const recentRequests = requests.filter(time => now - time < windowMs);
  
  if (recentRequests.length >= maxRequests) {
    return res.status(429).json({
      success: false,
      message: 'Too many remove operations. Please try again later.',
      retryAfter: Math.ceil((recentRequests[0] + windowMs - now) / 1000)
    });
  }
  
  recentRequests.push(now);
  req.app.locals.removeOperations.set(identifier, recentRequests);
  
  next();
};

// Security headers middleware
const addSecurityHeaders = (req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-cache, no-store, must-revalidate'
  });
  next();
};

// Logging middleware
const logRemoveOperation = (operation) => {
  return (req, res, next) => {
    const userId = req.user?.id || 'guest';
    const sessionId = req.headers['x-session-id'] || 'no-session';
    const ip = req.ip || req.connection.remoteAddress;
    const productId = req.params.productId || 'multiple';
    
    console.log(`Cart ${operation}: User=${userId}, Session=${sessionId}, IP=${ip}, Product=${productId}, Time=${new Date().toISOString()}`);
    next();
  };
};

// @route   DELETE /api/cart/:productId
// @desc    Remove a specific product from the shopping cart
// @access  Private/Public (with session)
// @params  productId (required)
// @body    variant?, removeAll?, moveToWishlist?
// @headers X-Session-ID (required for guest users)
router.delete('/:productId',
  addSecurityHeaders,
  rateLimitRemoveOperations,
  logRemoveOperation('remove-item'),
  optionalAuth,
  validateSession,
  validateProductId,
  validateRemoveBody,
  removeFromCart
);

// @route   DELETE /api/cart/bulk
// @desc    Remove multiple products from the shopping cart
// @access  Private/Public (with session)
// @body    items: [{ productId, variant? }]
// @headers X-Session-ID (required for guest users)
router.delete('/bulk',
  addSecurityHeaders,
  rateLimitRemoveOperations,
  logRemoveOperation('bulk-remove'),
  optionalAuth,
  validateSession,
  validateBulkRemove,
  bulkRemoveFromCart
);

// @route   DELETE /api/cart/clear
// @desc    Clear the entire shopping cart
// @access  Private/Public (with session)
// @body    moveToWishlist?
// @headers X-Session-ID (required for guest users)
router.delete('/clear',
  addSecurityHeaders,
  rateLimitRemoveOperations,
  logRemoveOperation('clear-cart'),
  optionalAuth,
  validateSession,
  clearCart
);

module.exports = router;
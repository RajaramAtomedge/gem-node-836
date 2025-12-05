const express = require('express');
const {
  addToCart,
  bulkAddToCart
} = require('../controllers/addToCartController');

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

// Input validation middleware
const validateAddToCart = (req, res, next) => {
  const { productId, quantity, variant } = req.body;
  
  // Check required fields
  if (!productId) {
    return res.status(400).json({
      success: false,
      message: 'Product ID is required',
      field: 'productId'
    });
  }
  
  // Validate product ID format
  const mongoose = require('mongoose');
  if (!mongoose.Types.ObjectId.isValid(productId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid product ID format',
      field: 'productId'
    });
  }
  
  // Validate quantity
  if (quantity !== undefined) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      return res.status(400).json({
        success: false,
        message: 'Quantity must be a whole number between 1 and 100',
        field: 'quantity'
      });
    }
  }
  
  // Validate variant structure
  if (variant && typeof variant !== 'object') {
    return res.status(400).json({
      success: false,
      message: 'Variant must be an object',
      field: 'variant'
    });
  }
  
  // Validate variant fields
  if (variant) {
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
    
    // Validate variant values
    for (const [key, value] of Object.entries(variant)) {
      if (typeof value !== 'string' || value.trim().length === 0) {
        return res.status(400).json({
          success: false,
          message: `Variant ${key} must be a non-empty string`,
          field: 'variant'
        });
      }
      
      if (value.length > 50) {
        return res.status(400).json({
          success: false,
          message: `Variant ${key} cannot exceed 50 characters`,
          field: 'variant'
        });
      }
    }
  }
  
  next();
};

// Bulk validation middleware
const validateBulkAddToCart = (req, res, next) => {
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
      message: 'Cannot add more than 20 items at once'
    });
  }
  
  // Validate each item structure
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
    
    if (item.quantity !== undefined) {
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100) {
        return res.status(400).json({
          success: false,
          message: `Item at index ${index}: Quantity must be between 1 and 100`
        });
      }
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
const rateLimitCartOperations = (req, res, next) => {
  const identifier = req.user?.id || req.headers['x-session-id'] || req.ip;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const maxRequests = 20; // 20 add-to-cart requests per minute
  
  if (!req.app.locals.cartOperations) {
    req.app.locals.cartOperations = new Map();
  }
  
  const requests = req.app.locals.cartOperations.get(identifier) || [];
  const recentRequests = requests.filter(time => now - time < windowMs);
  
  if (recentRequests.length >= maxRequests) {
    return res.status(429).json({
      success: false,
      message: 'Too many cart operations. Please try again later.',
      retryAfter: Math.ceil((recentRequests[0] + windowMs - now) / 1000)
    });
  }
  
  recentRequests.push(now);
  req.app.locals.cartOperations.set(identifier, recentRequests);
  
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
const logCartOperation = (operation) => {
  return (req, res, next) => {
    const userId = req.user?.id || 'guest';
    const sessionId = req.headers['x-session-id'] || 'no-session';
    const ip = req.ip || req.connection.remoteAddress;
    const productId = req.body.productId || 'multiple';
    
    console.log(`Cart ${operation}: User=${userId}, Session=${sessionId}, IP=${ip}, Product=${productId}, Time=${new Date().toISOString()}`);
    next();
  };
};

// @route   POST /api/cart
// @desc    Add a product to the shopping cart
// @access  Private/Public (with session)
// @body    productId, quantity?, variant?, replaceQuantity?, moveFromWishlist?
// @headers X-Session-ID (required for guest users)
router.post('/',
  addSecurityHeaders,
  rateLimitCartOperations,
  logCartOperation('add-item'),
  optionalAuth,
  validateSession,
  validateAddToCart,
  addToCart
);

// @route   POST /api/cart/bulk
// @desc    Add multiple products to the shopping cart
// @access  Private/Public (with session)
// @body    items: [{ productId, quantity?, variant? }]
// @headers X-Session-ID (required for guest users)
router.post('/bulk',
  addSecurityHeaders,
  rateLimitCartOperations,
  logCartOperation('bulk-add'),
  optionalAuth,
  validateSession,
  validateBulkAddToCart,
  bulkAddToCart
);

module.exports = router;
const express = require('express');
const {
  getCart,
  getCartSummary,
  getCartItemCount,
  validateCart
} = require('../controllers/cartController');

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
      // Invalid token, but continue as guest
      console.log('Invalid token provided, continuing as guest');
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
  
  // Validate session ID format if provided
  if (sessionId && !/^[a-zA-Z0-9-_]{10,}$/.test(sessionId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid session ID format'
    });
  }
  
  next();
};

// Rate limiting middleware for cart operations
const rateLimitCart = (req, res, next) => {
  const identifier = req.user?.id || req.headers['x-session-id'] || req.ip;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const maxRequests = 30; // 30 requests per minute
  
  if (!req.app.locals.cartRequests) {
    req.app.locals.cartRequests = new Map();
  }
  
  const requests = req.app.locals.cartRequests.get(identifier) || [];
  const recentRequests = requests.filter(time => now - time < windowMs);
  
  if (recentRequests.length >= maxRequests) {
    return res.status(429).json({
      success: false,
      message: 'Too many cart requests. Please try again later.',
      retryAfter: Math.ceil((recentRequests[0] + windowMs - now) / 1000)
    });
  }
  
  recentRequests.push(now);
  req.app.locals.cartRequests.set(identifier, recentRequests);
  
  next();
};

// Cache control middleware
const setCacheHeaders = (req, res, next) => {
  // Don't cache cart data
  res.set({
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0'
  });
  next();
};

// Logging middleware for cart operations
const logCartOperation = (operation) => {
  return (req, res, next) => {
    const userId = req.user?.id || 'guest';
    const sessionId = req.headers['x-session-id'] || 'no-session';
    const ip = req.ip || req.connection.remoteAddress;
    
    console.log(`Cart ${operation}: User=${userId}, Session=${sessionId}, IP=${ip}, Time=${new Date().toISOString()}`);
    next();
  };
};

// @route   GET /api/cart
// @desc    Get user's shopping cart with all items and calculations
// @access  Private/Public (with session)
// @headers X-Session-ID (required for guest users)
router.get('/',
  setCacheHeaders,
  rateLimitCart,
  logCartOperation('get'),
  optionalAuth,
  validateSession,
  getCart
);

// @route   GET /api/cart/summary
// @desc    Get lightweight cart summary (totals only)
// @access  Private/Public (with session)
// @headers X-Session-ID (required for guest users)
router.get('/summary',
  setCacheHeaders,
  rateLimitCart,
  logCartOperation('get-summary'),
  optionalAuth,
  validateSession,
  getCartSummary
);

// @route   GET /api/cart/count
// @desc    Get cart item count (for header badge)
// @access  Private/Public (with session)
// @headers X-Session-ID (required for guest users)
router.get('/count',
  setCacheHeaders,
  rateLimitCart,
  logCartOperation('get-count'),
  optionalAuth,
  validateSession,
  getCartItemCount
);

// @route   POST /api/cart/validate
// @desc    Validate cart items (check stock, prices, availability)
// @access  Private/Public (with session)
// @headers X-Session-ID (required for guest users)
router.post('/validate',
  setCacheHeaders,
  rateLimitCart,
  logCartOperation('validate'),
  optionalAuth,
  validateSession,
  validateCart
);

module.exports = router;
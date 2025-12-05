const express = require('express');
const {
  getUserOrders,
  getOrderStats,
  getRecentOrders
} = require('../controllers/orderController');

const router = express.Router();

// Authentication middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1] || req.cookies?.accessToken;
  
  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Access token is required. Please log in.'
    });
  }
  
  try {
    const jwt = require('jsonwebtoken');
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'fallback-secret-key');
    
    if (!decoded.id) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token format'
      });
    }
    
    req.user = { id: decoded.id };
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Token has expired. Please log in again.',
        code: 'TOKEN_EXPIRED'
      });
    }
    
    if (error.name === 'JsonWebTokenError') {
      return res.status(403).json({
        success: false,
        message: 'Invalid token. Please log in again.',
        code: 'INVALID_TOKEN'
      });
    }
    
    return res.status(403).json({
      success: false,
      message: 'Token verification failed'
    });
  }
};

// Input validation middleware for query parameters
const validateOrderQuery = (req, res, next) => {
  const { page, limit, status, dateFrom, dateTo, sortBy, sortOrder } = req.query;
  
  // Validate page
  if (page && (isNaN(page) || parseInt(page) < 1)) {
    return res.status(400).json({
      success: false,
      message: 'Page must be a positive integer',
      field: 'page'
    });
  }
  
  // Validate limit
  if (limit && (isNaN(limit) || parseInt(limit) < 1 || parseInt(limit) > 50)) {
    return res.status(400).json({
      success: false,
      message: 'Limit must be between 1 and 50',
      field: 'limit'
    });
  }
  
  // Validate status
  if (status) {
    const validStatuses = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Valid options: ${validStatuses.join(', ')}`,
        field: 'status'
      });
    }
  }
  
  // Validate dates
  if (dateFrom && isNaN(new Date(dateFrom).getTime())) {
    return res.status(400).json({
      success: false,
      message: 'Invalid dateFrom format. Use YYYY-MM-DD or ISO string',
      field: 'dateFrom'
    });
  }
  
  if (dateTo && isNaN(new Date(dateTo).getTime())) {
    return res.status(400).json({
      success: false,
      message: 'Invalid dateTo format. Use YYYY-MM-DD or ISO string',
      field: 'dateTo'
    });
  }
  
  // Validate date range
  if (dateFrom && dateTo && new Date(dateFrom) > new Date(dateTo)) {
    return res.status(400).json({
      success: false,
      message: 'dateFrom cannot be later than dateTo',
      fields: ['dateFrom', 'dateTo']
    });
  }
  
  // Validate sortBy
  if (sortBy) {
    const validSortFields = ['createdAt', 'updatedAt', 'totalAmount', 'orderNumber', 'status'];
    if (!validSortFields.includes(sortBy)) {
      return res.status(400).json({
        success: false,
        message: `Invalid sortBy field. Valid options: ${validSortFields.join(', ')}`,
        field: 'sortBy'
      });
    }
  }
  
  // Validate sortOrder
  if (sortOrder && !['asc', 'desc'].includes(sortOrder)) {
    return res.status(400).json({
      success: false,
      message: 'sortOrder must be either "asc" or "desc"',
      field: 'sortOrder'
    });
  }
  
  next();
};

// Rate limiting middleware
const rateLimitOrders = (req, res, next) => {
  const userId = req.user?.id;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const maxRequests = 50; // 50 requests per minute for order operations
  
  if (!req.app.locals.orderRequests) {
    req.app.locals.orderRequests = new Map();
  }
  
  const requests = req.app.locals.orderRequests.get(userId) || [];
  const recentRequests = requests.filter(time => now - time < windowMs);
  
  if (recentRequests.length >= maxRequests) {
    return res.status(429).json({
      success: false,
      message: 'Too many order requests. Please try again later.',
      retryAfter: Math.ceil((recentRequests[0] + windowMs - now) / 1000)
    });
  }
  
  recentRequests.push(now);
  req.app.locals.orderRequests.set(userId, recentRequests);
  
  next();
};

// Logging middleware
const logOrderOperation = (operation) => {
  return (req, res, next) => {
    const userId = req.user?.id || 'anonymous';
    const ip = req.ip || req.connection.remoteAddress;
    const userAgent = req.headers['user-agent'];
    
    console.log(`Order ${operation}: User=${userId}, IP=${ip}, UserAgent=${userAgent}, Time=${new Date().toISOString()}`);
    next();
  };
};

// Cache control middleware
const setCacheHeaders = (req, res, next) => {
  // Cache order data for 5 minutes for better performance
  res.set({
    'Cache-Control': 'private, max-age=300',
    'ETag': `"${Date.now()}-${req.user?.id || 'guest'}"`
  });
  next();
};

// Security headers middleware
const addSecurityHeaders = (req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
  });
  next();
};

// @route   GET /api/orders
// @desc    Get all orders for the authenticated user with filtering, sorting, and pagination
// @access  Private
// @query   status?, page?, limit?, sortBy?, sortOrder?, dateFrom?, dateTo?, search?, includeItems?
router.get('/',
  addSecurityHeaders,
  setCacheHeaders,
  rateLimitOrders,
  logOrderOperation('get-all'),
  authenticateToken,
  validateOrderQuery,
  getUserOrders
);

// @route   GET /api/orders/stats
// @desc    Get order statistics for the authenticated user
// @access  Private
// @query   period? (days, default: 30, max: 365)
router.get('/stats',
  addSecurityHeaders,
  setCacheHeaders,
  rateLimitOrders,
  logOrderOperation('get-stats'),
  authenticateToken,
  (req, res, next) => {
    const { period } = req.query;
    if (period && (isNaN(period) || parseInt(period) < 1 || parseInt(period) > 365)) {
      return res.status(400).json({
        success: false,
        message: 'Period must be between 1 and 365 days',
        field: 'period'
      });
    }
    next();
  },
  getOrderStats
);

// @route   GET /api/orders/recent
// @desc    Get recent orders for the authenticated user
// @access  Private
// @query   limit? (default: 5, max: 10)
router.get('/recent',
  addSecurityHeaders,
  setCacheHeaders,
  rateLimitOrders,
  logOrderOperation('get-recent'),
  authenticateToken,
  (req, res, next) => {
    const { limit } = req.query;
    if (limit && (isNaN(limit) || parseInt(limit) < 1 || parseInt(limit) > 10)) {
      return res.status(400).json({
        success: false,
        message: 'Limit must be between 1 and 10',
        field: 'limit'
      });
    }
    next();
  },
  getRecentOrders
);

module.exports = router;
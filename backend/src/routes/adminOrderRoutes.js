const express = require('express');
const {
  getAllOrders,
  getOrderStats
} = require('../controllers/adminOrderController');

const router = express.Router();

// Authentication middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1] || req.cookies?.accessToken;
  
  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Access token is required. Please log in.',
      code: 'AUTHENTICATION_REQUIRED'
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
    
    req.user = { id: decoded.id, role: decoded.role };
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

// Admin authorization middleware
const requireAdmin = async (req, res, next) => {
  try {
    const User = require('../models/User');
    const user = await User.findById(req.user.id).select('role isActive');
    
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
        code: 'USER_NOT_FOUND'
      });
    }
    
    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Account is deactivated',
        code: 'ACCOUNT_DEACTIVATED'
      });
    }
    
    if (user.role !== 'admin' && user.role !== 'moderator') {
      return res.status(403).json({
        success: false,
        message: 'Admin or moderator access required for order management',
        code: 'INSUFFICIENT_PRIVILEGES',
        requiredRole: ['admin', 'moderator'],
        userRole: user.role
      });
    }
    
    req.user.role = user.role;
    next();
  } catch (error) {
    console.error('Error in requireAdmin middleware:', error);
    return res.status(500).json({
      success: false,
      message: 'Error verifying admin privileges'
    });
  }
};

// Input validation middleware for query parameters
const validateAdminOrderQuery = (req, res, next) => {
  const {
    page,
    limit,
    sortBy,
    sortOrder,
    status,
    paymentStatus,
    shippingMethod,
    dateFrom,
    dateTo,
    minAmount,
    maxAmount,
    customerId,
    orderSource,
    includeItems,
    includeCustomer,
    analytics,
    export: exportData
  } = req.query;
  
  // Validate page
  if (page && (isNaN(page) || parseInt(page) < 1)) {
    return res.status(400).json({
      success: false,
      message: 'Page must be a positive integer',
      field: 'page'
    });
  }
  
  // Validate limit
  if (limit && (isNaN(limit) || parseInt(limit) < 1 || parseInt(limit) > 100)) {
    return res.status(400).json({
      success: false,
      message: 'Limit must be between 1 and 100',
      field: 'limit'
    });
  }
  
  // Validate sortBy
  if (sortBy) {
    const validSortFields = [
      'orderNumber', 'totalAmount', 'createdAt', 'updatedAt', 'status',
      'user', 'paymentInfo.paymentStatus', 'shippingInfo.method'
    ];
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
  
  // Validate status
  if (status) {
    const validStatuses = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Valid statuses: ${validStatuses.join(', ')}`,
        field: 'status'
      });
    }
  }
  
  // Validate payment status
  if (paymentStatus) {
    const validPaymentStatuses = ['pending', 'processing', 'completed', 'failed', 'cancelled', 'refunded', 'partially_refunded'];
    if (!validPaymentStatuses.includes(paymentStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid payment status. Valid statuses: ${validPaymentStatuses.join(', ')}`,
        field: 'paymentStatus'
      });
    }
  }
  
  // Validate shipping method
  if (shippingMethod) {
    const validShippingMethods = ['standard', 'express', 'overnight', 'pickup'];
    if (!validShippingMethods.includes(shippingMethod)) {
      return res.status(400).json({
        success: false,
        message: `Invalid shipping method. Valid methods: ${validShippingMethods.join(', ')}`,
        field: 'shippingMethod'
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
  
  // Validate amount range
  if (minAmount && (isNaN(minAmount) || parseFloat(minAmount) < 0)) {
    return res.status(400).json({
      success: false,
      message: 'minAmount must be a non-negative number',
      field: 'minAmount'
    });
  }
  
  if (maxAmount && (isNaN(maxAmount) || parseFloat(maxAmount) < 0)) {
    return res.status(400).json({
      success: false,
      message: 'maxAmount must be a non-negative number',
      field: 'maxAmount'
    });
  }
  
  if (minAmount && maxAmount && parseFloat(minAmount) > parseFloat(maxAmount)) {
    return res.status(400).json({
      success: false,
      message: 'minAmount cannot be greater than maxAmount',
      fields: ['minAmount', 'maxAmount']
    });
  }
  
  // Validate customer ID
  if (customerId) {
    const mongoose = require('mongoose');
    if (!mongoose.Types.ObjectId.isValid(customerId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid customer ID format',
        field: 'customerId'
      });
    }
  }
  
  // Validate order source
  if (orderSource) {
    const validSources = ['web', 'mobile_app', 'phone', 'in_store', 'api'];
    if (!validSources.includes(orderSource)) {
      return res.status(400).json({
        success: false,
        message: `Invalid order source. Valid sources: ${validSources.join(', ')}`,
        field: 'orderSource'
      });
    }
  }
  
  // Validate boolean flags
  const booleanFields = ['includeItems', 'includeCustomer', 'analytics', 'export'];
  for (const field of booleanFields) {
    if (req.query[field] && !['true', 'false'].includes(req.query[field])) {
      return res.status(400).json({
        success: false,
        message: `${field} must be "true" or "false"`,
        field
      });
    }
  }
  
  next();
};

// Rate limiting middleware for admin operations
const rateLimitAdminOperations = (req, res, next) => {
  const userId = req.user?.id;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const maxRequests = 200; // 200 requests per minute for admin operations
  
  if (!req.app.locals.adminOrderRequests) {
    req.app.locals.adminOrderRequests = new Map();
  }
  
  const requests = req.app.locals.adminOrderRequests.get(userId) || [];
  const recentRequests = requests.filter(time => now - time < windowMs);
  
  if (recentRequests.length >= maxRequests) {
    return res.status(429).json({
      success: false,
      message: 'Too many admin order requests. Please try again later.',
      retryAfter: Math.ceil((recentRequests[0] + windowMs - now) / 1000),
      code: 'ADMIN_RATE_LIMIT_EXCEEDED'
    });
  }
  
  recentRequests.push(now);
  req.app.locals.adminOrderRequests.set(userId, recentRequests);
  
  next();
};

// Security headers middleware
const addAdminSecurityHeaders = (req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '1; mode=block',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Content-Security-Policy': "default-src 'self'",
    'X-Admin-Access': 'true',
    'X-Resource-Type': 'orders'
  });
  next();
};

// Audit logging middleware
const auditLogger = (action) => {
  return (req, res, next) => {
    const startTime = Date.now();
    req.auditData = {
      action,
      startTime,
      userId: req.user?.id,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      method: req.method,
      endpoint: req.originalUrl,
      query: req.query
    };
    
    console.log(`Admin Order Access: ${action} by User ${req.user?.id} from IP ${req.ip} at ${new Date().toISOString()}`);
    next();
  };
};

// Response time tracking middleware
const trackResponseTime = (req, res, next) => {
  const startTime = Date.now();
  
  const originalJson = res.json;
  res.json = function(obj) {
    const duration = Date.now() - startTime;
    
    // Add response time to headers
    res.set('X-Response-Time', `${duration}ms`);
    
    // Log slow queries (over 10 seconds)
    if (duration > 10000) {
      console.warn(`Slow Admin Order Query Detected: ${req.method} ${req.originalUrl} took ${duration}ms`);
    }
    
    // Add query performance metrics to response for admin users
    if (obj.data && obj.data.metadata) {
      obj.data.metadata.queryPerformance = {
        duration: `${duration}ms`,
        status: duration > 5000 ? 'slow' : duration > 2000 ? 'moderate' : 'fast'
      };
    }
    
    return originalJson.call(this, obj);
  };
  
  next();
};

// Cache control middleware
const setCacheHeaders = (req, res, next) => {
  // Short cache for order data (1 minute) to improve performance
  res.set({
    'Cache-Control': 'private, max-age=60',
    'ETag': `"admin-orders-${Date.now()}-${req.user?.id || 'guest'}"`
  });
  next();
};

// Data sensitivity warning middleware
const addDataSensitivityHeaders = (req, res, next) => {
  res.set({
    'X-Data-Classification': 'sensitive',
    'X-Contains-PII': 'true',
    'X-Audit-Required': 'true'
  });
  next();
};

// @route   GET /api/admin/orders
// @desc    Get all orders with advanced filtering and admin-specific data
// @access  Admin/Moderator
// @query   page?, limit?, sortBy?, sortOrder?, status?, paymentStatus?, shippingMethod?, dateFrom?, dateTo?, search?, minAmount?, maxAmount?, customerId?, orderSource?, includeItems?, includeCustomer?, export?, analytics?
router.get('/',
  addAdminSecurityHeaders,
  setCacheHeaders,
  addDataSensitivityHeaders,
  trackResponseTime,
  rateLimitAdminOperations,
  auditLogger('view_orders'),
  authenticateToken,
  requireAdmin,
  validateAdminOrderQuery,
  getAllOrders
);

// @route   GET /api/admin/orders/stats
// @desc    Get order statistics and analytics for admin dashboard
// @access  Admin/Moderator
// @query   period? (days, default: 30, max: 365), includeAnalytics?
router.get('/stats',
  addAdminSecurityHeaders,
  setCacheHeaders,
  trackResponseTime,
  rateLimitAdminOperations,
  auditLogger('view_order_analytics'),
  authenticateToken,
  requireAdmin,
  (req, res, next) => {
    const { period, includeAnalytics } = req.query;
    
    if (period && (isNaN(period) || parseInt(period) < 1 || parseInt(period) > 365)) {
      return res.status(400).json({
        success: false,
        message: 'Period must be between 1 and 365 days',
        field: 'period'
      });
    }
    
    if (includeAnalytics && !['true', 'false'].includes(includeAnalytics)) {
      return res.status(400).json({
        success: false,
        message: 'includeAnalytics must be "true" or "false"',
        field: 'includeAnalytics'
      });
    }
    
    next();
  },
  getOrderStats
);

module.exports = router;
const express = require('express');
const {
  getAllProducts,
  getProductStats
} = require('../controllers/adminProductController');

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
    // In production, you would fetch the user from database to verify role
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
        message: 'Admin or moderator access required',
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
const validateAdminProductQuery = (req, res, next) => {
  const {
    page,
    limit,
    sortBy,
    sortOrder,
    priceMin,
    priceMax,
    dateFrom,
    dateTo,
    fields,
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
      'name', 'price', 'category', 'brand', 'stockQuantity',
      'createdAt', 'updatedAt', 'inStock', 'isActive'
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
  
  // Validate price range
  if (priceMin && (isNaN(priceMin) || parseFloat(priceMin) < 0)) {
    return res.status(400).json({
      success: false,
      message: 'priceMin must be a non-negative number',
      field: 'priceMin'
    });
  }
  
  if (priceMax && (isNaN(priceMax) || parseFloat(priceMax) < 0)) {
    return res.status(400).json({
      success: false,
      message: 'priceMax must be a non-negative number',
      field: 'priceMax'
    });
  }
  
  if (priceMin && priceMax && parseFloat(priceMin) > parseFloat(priceMax)) {
    return res.status(400).json({
      success: false,
      message: 'priceMin cannot be greater than priceMax',
      fields: ['priceMin', 'priceMax']
    });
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
  
  if (dateFrom && dateTo && new Date(dateFrom) > new Date(dateTo)) {
    return res.status(400).json({
      success: false,
      message: 'dateFrom cannot be later than dateTo',
      fields: ['dateFrom', 'dateTo']
    });
  }
  
  // Validate fields selection
  if (fields) {
    const allowedFields = [
      'name', 'description', 'price', 'category', 'brand', 'sku',
      'stockQuantity', 'inStock', 'isActive', 'imageUrl', 'tags',
      'specifications', 'createdAt', 'updatedAt'
    ];
    const requestedFields = fields.split(',').map(f => f.trim());
    const invalidFields = requestedFields.filter(f => !allowedFields.includes(f));
    
    if (invalidFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Invalid fields: ${invalidFields.join(', ')}. Allowed fields: ${allowedFields.join(', ')}`,
        field: 'fields'
      });
    }
  }
  
  // Validate boolean flags
  if (analytics && !['true', 'false'].includes(analytics)) {
    return res.status(400).json({
      success: false,
      message: 'analytics must be "true" or "false"',
      field: 'analytics'
    });
  }
  
  if (exportData && !['true', 'false'].includes(exportData)) {
    return res.status(400).json({
      success: false,
      message: 'export must be "true" or "false"',
      field: 'export'
    });
  }
  
  next();
};

// Rate limiting middleware for admin operations
const rateLimitAdminOperations = (req, res, next) => {
  const userId = req.user?.id;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const maxRequests = 100; // 100 requests per minute for admin operations
  
  if (!req.app.locals.adminRequests) {
    req.app.locals.adminRequests = new Map();
  }
  
  const requests = req.app.locals.adminRequests.get(userId) || [];
  const recentRequests = requests.filter(time => now - time < windowMs);
  
  if (recentRequests.length >= maxRequests) {
    return res.status(429).json({
      success: false,
      message: 'Too many admin requests. Please try again later.',
      retryAfter: Math.ceil((recentRequests[0] + windowMs - now) / 1000),
      code: 'ADMIN_RATE_LIMIT_EXCEEDED'
    });
  }
  
  recentRequests.push(now);
  req.app.locals.adminRequests.set(userId, recentRequests);
  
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
    'X-Admin-Access': 'true'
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
    
    // Log admin access
    console.log(`Admin Access: ${action} by User ${req.user?.id} from IP ${req.ip} at ${new Date().toISOString()}`);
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
    
    // Log slow queries (over 5 seconds)
    if (duration > 5000) {
      console.warn(`Slow Admin Query Detected: ${req.method} ${req.originalUrl} took ${duration}ms`);
    }
    
    return originalJson.call(this, obj);
  };
  
  next();
};

// @route   GET /api/admin/products
// @desc    Get all products with advanced filtering and admin-specific data
// @access  Admin/Moderator
// @query   page?, limit?, sortBy?, sortOrder?, status?, category?, brand?, inStock?, lowStock?, search?, priceMin?, priceMax?, dateFrom?, dateTo?, includeInactive?, fields?, export?, analytics?
router.get('/',
  addAdminSecurityHeaders,
  trackResponseTime,
  rateLimitAdminOperations,
  auditLogger('view_products'),
  authenticateToken,
  requireAdmin,
  validateAdminProductQuery,
  getAllProducts
);

// @route   GET /api/admin/products/stats
// @desc    Get product statistics and analytics for admin dashboard
// @access  Admin/Moderator
// @query   period? (days, default: 30, max: 365)
router.get('/stats',
  addAdminSecurityHeaders,
  trackResponseTime,
  rateLimitAdminOperations,
  auditLogger('view_analytics'),
  authenticateToken,
  requireAdmin,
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
  getProductStats
);

module.exports = router;
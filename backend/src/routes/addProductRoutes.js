const express = require('express');
const {
  addProduct,
  bulkAddProducts
} = require('../controllers/addProductController');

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
        message: 'Admin or moderator access required for product creation',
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

// Input validation middleware for product creation
const validateProductInput = (req, res, next) => {
  const {
    name,
    description,
    price,
    category,
    sku,
    stockQuantity,
    imageUrl,
    images,
    tags,
    specifications,
    variants,
    discount,
    compareAtPrice,
    costPrice,
    minOrderQuantity,
    maxOrderQuantity
  } = req.body;
  
  // Required field validation
  const requiredFields = {
    name: 'Product name is required',
    description: 'Product description is required',
    price: 'Product price is required',
    category: 'Product category is required',
    sku: 'Product SKU is required'
  };
  
  for (const [field, message] of Object.entries(requiredFields)) {
    if (!req.body[field]) {
      return res.status(400).json({
        success: false,
        message,
        field
      });
    }
  }
  
  // Type validations
  if (typeof name !== 'string' || name.trim().length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Product name must be a non-empty string',
      field: 'name'
    });
  }
  
  if (name.length > 200) {
    return res.status(400).json({
      success: false,
      message: 'Product name cannot exceed 200 characters',
      field: 'name'
    });
  }
  
  if (typeof description !== 'string' || description.trim().length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Product description must be a non-empty string',
      field: 'description'
    });
  }
  
  if (description.length > 2000) {
    return res.status(400).json({
      success: false,
      message: 'Product description cannot exceed 2000 characters',
      field: 'description'
    });
  }
  
  if (typeof price !== 'number' || price < 0) {
    return res.status(400).json({
      success: false,
      message: 'Price must be a non-negative number',
      field: 'price'
    });
  }
  
  if (price > 1000000) {
    return res.status(400).json({
      success: false,
      message: 'Price cannot exceed $1,000,000',
      field: 'price'
    });
  }
  
  if (typeof sku !== 'string' || sku.trim().length === 0) {
    return res.status(400).json({
      success: false,
      message: 'SKU must be a non-empty string',
      field: 'sku'
    });
  }
  
  if (!/^[A-Z0-9-_]+$/i.test(sku)) {
    return res.status(400).json({
      success: false,
      message: 'SKU can only contain letters, numbers, hyphens, and underscores',
      field: 'sku'
    });
  }
  
  if (stockQuantity !== undefined) {
    if (typeof stockQuantity !== 'number' || stockQuantity < 0) {
      return res.status(400).json({
        success: false,
        message: 'Stock quantity must be a non-negative number',
        field: 'stockQuantity'
      });
    }
  }
  
  // URL validation
  if (imageUrl) {
    const urlRegex = /^(https?:\/\/)([\da-z.-]+)\.([a-z.]{2,6})([\/\w .-]*)*\/?$/;
    if (!urlRegex.test(imageUrl)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid image URL format',
        field: 'imageUrl'
      });
    }
  }
  
  // Array validations
  if (images !== undefined && !Array.isArray(images)) {
    return res.status(400).json({
      success: false,
      message: 'Images must be an array',
      field: 'images'
    });
  }
  
  if (tags !== undefined && !Array.isArray(tags)) {
    return res.status(400).json({
      success: false,
      message: 'Tags must be an array',
      field: 'tags'
    });
  }
  
  if (variants !== undefined && !Array.isArray(variants)) {
    return res.status(400).json({
      success: false,
      message: 'Variants must be an array',
      field: 'variants'
    });
  }
  
  // Object validations
  if (specifications !== undefined && (typeof specifications !== 'object' || Array.isArray(specifications))) {
    return res.status(400).json({
      success: false,
      message: 'Specifications must be an object',
      field: 'specifications'
    });
  }
  
  // Numeric range validations
  if (discount !== undefined) {
    if (typeof discount !== 'number' || discount < 0 || discount > 100) {
      return res.status(400).json({
        success: false,
        message: 'Discount must be a number between 0 and 100',
        field: 'discount'
      });
    }
  }
  
  if (compareAtPrice !== undefined) {
    if (typeof compareAtPrice !== 'number' || compareAtPrice < 0) {
      return res.status(400).json({
        success: false,
        message: 'Compare at price must be a non-negative number',
        field: 'compareAtPrice'
      });
    }
    
    if (compareAtPrice <= price) {
      return res.status(400).json({
        success: false,
        message: 'Compare at price must be greater than the selling price',
        field: 'compareAtPrice'
      });
    }
  }
  
  if (costPrice !== undefined) {
    if (typeof costPrice !== 'number' || costPrice < 0) {
      return res.status(400).json({
        success: false,
        message: 'Cost price must be a non-negative number',
        field: 'costPrice'
      });
    }
  }
  
  if (minOrderQuantity !== undefined) {
    if (typeof minOrderQuantity !== 'number' || minOrderQuantity < 1) {
      return res.status(400).json({
        success: false,
        message: 'Minimum order quantity must be at least 1',
        field: 'minOrderQuantity'
      });
    }
  }
  
  if (maxOrderQuantity !== undefined) {
    if (typeof maxOrderQuantity !== 'number' || maxOrderQuantity < 1) {
      return res.status(400).json({
        success: false,
        message: 'Maximum order quantity must be at least 1',
        field: 'maxOrderQuantity'
      });
    }
    
    const minQty = minOrderQuantity || 1;
    if (maxOrderQuantity < minQty) {
      return res.status(400).json({
        success: false,
        message: 'Maximum order quantity must be greater than or equal to minimum order quantity',
        fields: ['minOrderQuantity', 'maxOrderQuantity']
      });
    }
  }
  
  next();
};

// Bulk validation middleware
const validateBulkProductInput = (req, res, next) => {
  const { products, options } = req.body;
  
  if (!products || !Array.isArray(products)) {
    return res.status(400).json({
      success: false,
      message: 'Products must be an array'
    });
  }
  
  if (products.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Products array cannot be empty'
    });
  }
  
  if (products.length > 100) {
    return res.status(400).json({
      success: false,
      message: 'Cannot process more than 100 products at once'
    });
  }
  
  // Validate options if provided
  if (options && typeof options !== 'object') {
    return res.status(400).json({
      success: false,
      message: 'Options must be an object',
      field: 'options'
    });
  }
  
  // Basic validation for each product
  for (const [index, product] of products.entries()) {
    if (!product || typeof product !== 'object') {
      return res.status(400).json({
        success: false,
        message: `Product at index ${index} must be an object`
      });
    }
    
    const requiredFields = ['name', 'price', 'sku'];
    for (const field of requiredFields) {
      if (!product[field]) {
        return res.status(400).json({
          success: false,
          message: `Product at index ${index}: ${field} is required`
        });
      }
    }
  }
  
  next();
};

// Rate limiting middleware for product creation
const rateLimitProductCreation = (req, res, next) => {
  const userId = req.user?.id;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const maxRequests = 10; // Max 10 product creation requests per minute
  
  if (!req.app.locals.productCreationAttempts) {
    req.app.locals.productCreationAttempts = new Map();
  }
  
  const attempts = req.app.locals.productCreationAttempts.get(userId) || [];
  const recentAttempts = attempts.filter(time => now - time < windowMs);
  
  if (recentAttempts.length >= maxRequests) {
    return res.status(429).json({
      success: false,
      message: 'Too many product creation attempts. Please try again later.',
      retryAfter: Math.ceil((recentAttempts[0] + windowMs - now) / 1000),
      code: 'RATE_LIMIT_EXCEEDED'
    });
  }
  
  recentAttempts.push(now);
  req.app.locals.productCreationAttempts.set(userId, recentAttempts);
  
  next();
};

// Request size limiting middleware
const limitRequestSize = (req, res, next) => {
  const contentLength = parseInt(req.headers['content-length'], 10);
  const maxSize = 5 * 1024 * 1024; // 5MB
  
  if (contentLength > maxSize) {
    return res.status(413).json({
      success: false,
      message: 'Request payload too large',
      maxSize: '5MB',
      receivedSize: `${Math.round(contentLength / 1024 / 1024 * 100) / 100}MB`
    });
  }
  
  next();
};

// Security headers middleware
const addSecurityHeaders = (req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '1; mode=block',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'X-Admin-Action': 'product-creation'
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
      endpoint: req.originalUrl
    };
    
    console.log(`Admin Product ${action}: User ${req.user?.id} from IP ${req.ip} at ${new Date().toISOString()}`);
    next();
  };
};

// Content type validation
const validateContentType = (req, res, next) => {
  if (!req.is('json')) {
    return res.status(400).json({
      success: false,
      message: 'Content-Type must be application/json'
    });
  }
  
  if (!req.body || Object.keys(req.body).length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Request body is required'
    });
  }
  
  next();
};

// @route   POST /api/admin/products
// @desc    Add a new product to the catalog (Admin only)
// @access  Admin/Moderator
// @body    name, description, price, category, sku, stockQuantity?, imageUrl?, images?, tags?, specifications?, variants?, etc.
router.post('/',
  addSecurityHeaders,
  limitRequestSize,
  validateContentType,
  rateLimitProductCreation,
  auditLogger('create_product'),
  authenticateToken,
  requireAdmin,
  validateProductInput,
  addProduct
);

// @route   POST /api/admin/products/bulk
// @desc    Bulk add products from array (Admin only)
// @access  Admin/Moderator
// @body    products: [product objects], options?: { validateOnly?, skipDuplicates? }
router.post('/bulk',
  addSecurityHeaders,
  limitRequestSize,
  validateContentType,
  rateLimitProductCreation,
  auditLogger('bulk_create_products'),
  authenticateToken,
  requireAdmin,
  validateBulkProductInput,
  bulkAddProducts
);

module.exports = router;
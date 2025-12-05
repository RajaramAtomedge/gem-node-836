const express = require('express');
const { updateProduct } = require('../controllers/updateProductController');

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
        message: 'Admin or moderator access required for product updates',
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

// Input validation middleware for product updates
const validateProductUpdateInput = (req, res, next) => {
  const {
    name,
    description,
    price,
    stockQuantity,
    sku,
    imageUrl,
    images,
    tags,
    specifications,
    variants,
    discount,
    compareAtPrice,
    costPrice,
    minOrderQuantity,
    maxOrderQuantity,
    changeReason
  } = req.body;
  
  // Validate product name if provided
  if (name !== undefined) {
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
  }
  
  // Validate description if provided
  if (description !== undefined) {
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
  }
  
  // Validate price if provided
  if (price !== undefined) {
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
  }
  
  // Validate SKU if provided
  if (sku !== undefined) {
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
  }
  
  // Validate stock quantity if provided
  if (stockQuantity !== undefined) {
    if (typeof stockQuantity !== 'number' || stockQuantity < 0) {
      return res.status(400).json({
        success: false,
        message: 'Stock quantity must be a non-negative number',
        field: 'stockQuantity'
      });
    }
    
    if (stockQuantity > 1000000) {
      return res.status(400).json({
        success: false,
        message: 'Stock quantity cannot exceed 1,000,000',
        field: 'stockQuantity'
      });
    }
  }
  
  // Validate image URL if provided
  if (imageUrl !== undefined) {
    if (imageUrl && typeof imageUrl === 'string') {
      const urlRegex = /^(https?:\/\/)([\da-z.-]+)\.([a-z.]{2,6})([\/\w .-]*)*\/?$/;
      if (!urlRegex.test(imageUrl)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid image URL format',
          field: 'imageUrl'
        });
      }
    } else if (imageUrl !== null) {
      return res.status(400).json({
        success: false,
        message: 'Image URL must be a string or null',
        field: 'imageUrl'
      });
    }
  }
  
  // Validate images array if provided
  if (images !== undefined) {
    if (!Array.isArray(images)) {
      return res.status(400).json({
        success: false,
        message: 'Images must be an array',
        field: 'images'
      });
    }
    
    if (images.length > 10) {
      return res.status(400).json({
        success: false,
        message: 'Cannot have more than 10 product images',
        field: 'images'
      });
    }
    
    const urlRegex = /^(https?:\/\/)([\da-z.-]+)\.([a-z.]{2,6})([\/\w .-]*)*\/?$/;
    for (const img of images) {
      if (typeof img !== 'string' || !urlRegex.test(img)) {
        return res.status(400).json({
          success: false,
          message: 'All image URLs must be valid URL strings',
          field: 'images'
        });
      }
    }
  }
  
  // Validate tags array if provided
  if (tags !== undefined) {
    if (!Array.isArray(tags)) {
      return res.status(400).json({
        success: false,
        message: 'Tags must be an array',
        field: 'tags'
      });
    }
    
    if (tags.length > 20) {
      return res.status(400).json({
        success: false,
        message: 'Cannot have more than 20 tags',
        field: 'tags'
      });
    }
    
    for (const tag of tags) {
      if (typeof tag !== 'string' || tag.trim().length === 0) {
        return res.status(400).json({
          success: false,
          message: 'All tags must be non-empty strings',
          field: 'tags'
        });
      }
      
      if (tag.length > 50) {
        return res.status(400).json({
          success: false,
          message: 'Tag length cannot exceed 50 characters',
          field: 'tags'
        });
      }
    }
  }
  
  // Validate specifications if provided
  if (specifications !== undefined) {
    if (typeof specifications !== 'object' || Array.isArray(specifications)) {
      return res.status(400).json({
        success: false,
        message: 'Specifications must be an object',
        field: 'specifications'
      });
    }
  }
  
  // Validate variants array if provided
  if (variants !== undefined) {
    if (!Array.isArray(variants)) {
      return res.status(400).json({
        success: false,
        message: 'Variants must be an array',
        field: 'variants'
      });
    }
    
    if (variants.length > 20) {
      return res.status(400).json({
        success: false,
        message: 'Cannot have more than 20 product variants',
        field: 'variants'
      });
    }
  }
  
  // Validate discount if provided
  if (discount !== undefined) {
    if (typeof discount !== 'number' || discount < 0 || discount > 100) {
      return res.status(400).json({
        success: false,
        message: 'Discount must be a number between 0 and 100',
        field: 'discount'
      });
    }
  }
  
  // Validate compare at price if provided
  if (compareAtPrice !== undefined) {
    if (compareAtPrice !== null) {
      if (typeof compareAtPrice !== 'number' || compareAtPrice < 0) {
        return res.status(400).json({
          success: false,
          message: 'Compare at price must be a non-negative number or null',
          field: 'compareAtPrice'
        });
      }
      
      if (price !== undefined && compareAtPrice <= price) {
        return res.status(400).json({
          success: false,
          message: 'Compare at price must be greater than the selling price',
          field: 'compareAtPrice'
        });
      }
    }
  }
  
  // Validate cost price if provided
  if (costPrice !== undefined) {
    if (costPrice !== null && (typeof costPrice !== 'number' || costPrice < 0)) {
      return res.status(400).json({
        success: false,
        message: 'Cost price must be a non-negative number or null',
        field: 'costPrice'
      });
    }
  }
  
  // Validate order quantities if provided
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
  
  // Validate change reason if provided
  if (changeReason !== undefined) {
    if (typeof changeReason !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Change reason must be a string',
        field: 'changeReason'
      });
    }
    
    if (changeReason.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'Change reason cannot exceed 500 characters',
        field: 'changeReason'
      });
    }
  }
  
  next();
};

// Validate product ID parameter
const validateProductId = (req, res, next) => {
  const { id } = req.params;
  
  if (!id) {
    return res.status(400).json({
      success: false,
      message: 'Product ID is required',
      field: 'id'
    });
  }
  
  const mongoose = require('mongoose');
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid product ID format',
      field: 'id'
    });
  }
  
  next();
};

// Rate limiting middleware for product updates
const rateLimitProductUpdates = (req, res, next) => {
  const userId = req.user?.id;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const maxRequests = 20; // Max 20 product update requests per minute
  
  if (!req.app.locals.productUpdateAttempts) {
    req.app.locals.productUpdateAttempts = new Map();
  }
  
  const attempts = req.app.locals.productUpdateAttempts.get(userId) || [];
  const recentAttempts = attempts.filter(time => now - time < windowMs);
  
  if (recentAttempts.length >= maxRequests) {
    return res.status(429).json({
      success: false,
      message: 'Too many product update attempts. Please try again later.',
      retryAfter: Math.ceil((recentAttempts[0] + windowMs - now) / 1000),
      code: 'RATE_LIMIT_EXCEEDED'
    });
  }
  
  recentAttempts.push(now);
  req.app.locals.productUpdateAttempts.set(userId, recentAttempts);
  
  next();
};

// Request size limiting middleware
const limitRequestSize = (req, res, next) => {
  const contentLength = parseInt(req.headers['content-length'], 10);
  const maxSize = 2 * 1024 * 1024; // 2MB for updates
  
  if (contentLength > maxSize) {
    return res.status(413).json({
      success: false,
      message: 'Request payload too large for product update',
      maxSize: '2MB',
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
    'X-Admin-Action': 'product-update'
  });
  next();
};

// Audit logging middleware
const auditLogger = (req, res, next) => {
  const startTime = Date.now();
  const productId = req.params.id;
  
  req.auditData = {
    action: 'update_product',
    startTime,
    productId,
    userId: req.user?.id,
    ip: req.ip,
    userAgent: req.headers['user-agent'],
    endpoint: req.originalUrl
  };
  
  console.log(`Admin Product Update: Product ${productId} by User ${req.user?.id} from IP ${req.ip} at ${new Date().toISOString()}`);
  next();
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
      message: 'Request body is required for product update'
    });
  }
  
  next();
};

// Change tracking middleware
const trackChanges = (req, res, next) => {
  const originalJson = res.json;
  
  res.json = function(obj) {
    const duration = Date.now() - req.auditData.startTime;
    
    // Add processing time to response
    if (obj.success && obj.data && obj.data.updateSummary) {
      obj.data.metadata = obj.data.metadata || {};
      obj.data.metadata.processingTime = `${duration}ms`;
    }
    
    // Log significant updates
    if (obj.success && obj.data && obj.data.updateSummary) {
      const { impact, changes } = obj.data.updateSummary;
      
      if (impact && (impact.affectsPrice || impact.affectsStock || impact.affectsVisibility)) {
        console.log(`Significant Product Update: Product ${req.params.id} - Impact:`, impact);
      }
    }
    
    return originalJson.call(this, obj);
  };
  
  next();
};

// @route   PUT /api/admin/products/:id
// @desc    Update a product (Admin only)
// @access  Admin/Moderator
// @params  id (product ObjectId)
// @body    Any product fields to update, changeReason?, forceUpdate?
router.put('/:id',
  addSecurityHeaders,
  limitRequestSize,
  validateContentType,
  rateLimitProductUpdates,
  auditLogger,
  trackChanges,
  authenticateToken,
  requireAdmin,
  validateProductId,
  validateProductUpdateInput,
  updateProduct
);

module.exports = router;
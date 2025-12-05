const express = require('express');
const { deleteProduct } = require('../controllers/deleteProductController');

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
        message: 'Admin or moderator access required for product deletion',
        code: 'INSUFFICIENT_PRIVILEGES',
        requiredRole: ['admin', 'moderator'],
        userRole: user.role
      });
    }
    
    // Additional check for hard delete - only admins
    if (req.body.deletionType === 'hard_delete' && user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Admin access required for hard deletion',
        code: 'INSUFFICIENT_PRIVILEGES_HARD_DELETE',
        requiredRole: 'admin',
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

// Input validation middleware for product deletion
const validateDeletionInput = (req, res, next) => {
  const {
    deletionType,
    deletionReason,
    customReason,
    forceDelete,
    notifyCustomers,
    skipImpactCheck
  } = req.body;
  
  // Validate deletion type
  if (deletionType !== undefined) {
    const validDeletionTypes = ['soft_delete', 'hard_delete', 'archive'];
    if (!validDeletionTypes.includes(deletionType)) {
      return res.status(400).json({
        success: false,
        message: `Invalid deletion type. Valid types: ${validDeletionTypes.join(', ')}`,
        field: 'deletionType',
        validOptions: validDeletionTypes
      });
    }
  }
  
  // Validate deletion reason
  if (deletionReason !== undefined) {
    const validDeletionReasons = [
      'discontinued',
      'out_of_stock_permanent',
      'duplicate',
      'policy_violation',
      'quality_issues',
      'supplier_issues',
      'admin_request',
      'bulk_cleanup',
      'migration',
      'other'
    ];
    
    if (!validDeletionReasons.includes(deletionReason)) {
      return res.status(400).json({
        success: false,
        message: `Invalid deletion reason. Valid reasons: ${validDeletionReasons.join(', ')}`,
        field: 'deletionReason',
        validOptions: validDeletionReasons
      });
    }
    
    // Require custom reason when 'other' is selected
    if (deletionReason === 'other' && (!customReason || customReason.trim().length === 0)) {
      return res.status(400).json({
        success: false,
        message: 'Custom reason is required when deletion reason is "other"',
        field: 'customReason'
      });
    }
  }
  
  // Validate custom reason if provided
  if (customReason !== undefined) {
    if (typeof customReason !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Custom reason must be a string',
        field: 'customReason'
      });
    }
    
    if (customReason.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'Custom reason cannot exceed 500 characters',
        field: 'customReason',
        maxLength: 500,
        currentLength: customReason.length
      });
    }
  }
  
  // Validate boolean flags
  const booleanFields = ['forceDelete', 'notifyCustomers', 'skipImpactCheck'];
  for (const field of booleanFields) {
    if (req.body[field] !== undefined && typeof req.body[field] !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: `${field} must be a boolean`,
        field
      });
    }
  }
  
  // Warning for dangerous operations
  if (deletionType === 'hard_delete' && !forceDelete) {
    return res.status(400).json({
      success: false,
      message: 'Hard deletion requires explicit force confirmation',
      field: 'forceDelete',
      warning: 'Hard deletion is permanent and cannot be undone',
      required: 'Set forceDelete=true to proceed with hard deletion'
    });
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

// Rate limiting middleware for product deletion
const rateLimitProductDeletion = (req, res, next) => {
  const userId = req.user?.id;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const maxRequests = 5; // Max 5 deletion requests per minute
  
  if (!req.app.locals.productDeletionAttempts) {
    req.app.locals.productDeletionAttempts = new Map();
  }
  
  const attempts = req.app.locals.productDeletionAttempts.get(userId) || [];
  const recentAttempts = attempts.filter(time => now - time < windowMs);
  
  if (recentAttempts.length >= maxRequests) {
    return res.status(429).json({
      success: false,
      message: 'Too many product deletion attempts. Please try again later.',
      retryAfter: Math.ceil((recentAttempts[0] + windowMs - now) / 1000),
      code: 'RATE_LIMIT_EXCEEDED',
      warning: 'Product deletion is a sensitive operation with rate limiting'
    });
  }
  
  recentAttempts.push(now);
  req.app.locals.productDeletionAttempts.set(userId, recentAttempts);
  
  next();
};

// Security confirmation middleware
const requireSecurityConfirmation = (req, res, next) => {
  const { deletionType, securityConfirmation } = req.body;
  
  // Require security confirmation for hard deletes
  if (deletionType === 'hard_delete') {
    if (!securityConfirmation || securityConfirmation !== 'CONFIRM_HARD_DELETE') {
      return res.status(400).json({
        success: false,
        message: 'Security confirmation required for hard deletion',
        field: 'securityConfirmation',
        required: 'CONFIRM_HARD_DELETE',
        warning: 'Hard deletion is permanent and cannot be undone'
      });
    }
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
    'X-Admin-Action': 'product-deletion',
    'X-Dangerous-Operation': 'true'
  });
  next();
};

// Audit logging middleware
const auditLogger = (req, res, next) => {
  const startTime = Date.now();
  const productId = req.params.id;
  const deletionType = req.body.deletionType || 'soft_delete';
  
  req.auditData = {
    action: 'delete_product',
    startTime,
    productId,
    deletionType,
    userId: req.user?.id,
    ip: req.ip,
    userAgent: req.headers['user-agent'],
    endpoint: req.originalUrl
  };
  
  console.log(`CRITICAL: Product Deletion Attempt - Product ${productId}, Type: ${deletionType}, User: ${req.user?.id}, IP: ${req.ip}, Time: ${new Date().toISOString()}`);
  next();
};

// Deletion confirmation logging
const logDeletionResult = (req, res, next) => {
  const originalJson = res.json;
  
  res.json = function(obj) {
    const duration = Date.now() - req.auditData.startTime;
    
    if (obj.success) {
      const { deletionSummary } = obj.data || {};
      console.log(`CRITICAL: Product Deletion Completed - Product ${deletionSummary?.productName || req.params.id}, Type: ${deletionSummary?.deletionType || 'unknown'}, Duration: ${duration}ms`);
    } else {
      console.log(`Product Deletion Failed - Product ${req.params.id}, Reason: ${obj.message}, Duration: ${duration}ms`);
    }
    
    return originalJson.call(this, obj);
  };
  
  next();
};

// Content type validation
const validateContentType = (req, res, next) => {
  // Allow both JSON and empty body for DELETE requests
  if (Object.keys(req.body).length > 0 && !req.is('json')) {
    return res.status(400).json({
      success: false,
      message: 'Content-Type must be application/json when body is provided'
    });
  }
  
  next();
};

// Double confirmation middleware for production
const requireDoubleConfirmation = (req, res, next) => {
  const { deletionType, doubleConfirmation } = req.body;
  
  // In production, require double confirmation for any deletion
  if (process.env.NODE_ENV === 'production') {
    if (!doubleConfirmation) {
      return res.status(400).json({
        success: false,
        message: 'Double confirmation required in production environment',
        field: 'doubleConfirmation',
        required: true,
        warning: 'Product deletion in production requires explicit confirmation'
      });
    }
  }
  
  next();
};

// @route   DELETE /api/admin/products/:id
// @desc    Delete a product (Admin only)
// @access  Admin/Moderator (Admin required for hard_delete)
// @params  id (product ObjectId)
// @body    deletionType?, deletionReason?, customReason?, forceDelete?, notifyCustomers?, skipImpactCheck?, securityConfirmation?, doubleConfirmation?
router.delete('/:id',
  addSecurityHeaders,
  validateContentType,
  rateLimitProductDeletion,
  auditLogger,
  logDeletionResult,
  authenticateToken,
  requireAdmin,
  validateProductId,
  validateDeletionInput,
  requireSecurityConfirmation,
  requireDoubleConfirmation,
  deleteProduct
);

module.exports = router;
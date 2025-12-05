const express = require('express');
const { createOrder } = require('../controllers/createOrderController');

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

// Input validation middleware for order creation
const validateOrderCreation = (req, res, next) => {
  const {
    shippingAddress,
    billingAddress,
    paymentMethod,
    shippingMethod,
    useSavedAddress,
    customerNotes
  } = req.body;
  
  // Validate shipping address (if not using saved address)
  if (!useSavedAddress && (!shippingAddress || typeof shippingAddress !== 'object')) {
    return res.status(400).json({
      success: false,
      message: 'Shipping address is required when not using saved address',
      field: 'shippingAddress'
    });
  }
  
  if (!useSavedAddress && shippingAddress) {
    const requiredAddressFields = ['fullName', 'email', 'phone', 'addressLine1', 'city', 'state', 'zipCode', 'country'];
    
    for (const field of requiredAddressFields) {
      if (!shippingAddress[field] || shippingAddress[field].toString().trim() === '') {
        return res.status(400).json({
          success: false,
          message: `${field} is required in shipping address`,
          field: `shippingAddress.${field}`
        });
      }
    }
    
    // Validate email format
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(shippingAddress.email)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid email format in shipping address',
        field: 'shippingAddress.email'
      });
    }
    
    // Validate phone format (basic validation)
    const phoneRegex = /^[+]?[1-9]\d{1,14}$/;
    if (!phoneRegex.test(shippingAddress.phone.replace(/[\s\-\(\)]/g, ''))) {
      return res.status(400).json({
        success: false,
        message: 'Invalid phone format in shipping address',
        field: 'shippingAddress.phone'
      });
    }
  }
  
  // Validate billing address (if provided)
  if (billingAddress && typeof billingAddress !== 'object') {
    return res.status(400).json({
      success: false,
      message: 'Billing address must be an object',
      field: 'billingAddress'
    });
  }
  
  // Validate payment method
  if (!paymentMethod || typeof paymentMethod !== 'object') {
    return res.status(400).json({
      success: false,
      message: 'Payment method is required',
      field: 'paymentMethod'
    });
  }
  
  const validPaymentTypes = ['credit_card', 'debit_card', 'paypal', 'stripe', 'apple_pay', 'google_pay', 'bank_transfer', 'cash_on_delivery'];
  if (!paymentMethod.type || !validPaymentTypes.includes(paymentMethod.type)) {
    return res.status(400).json({
      success: false,
      message: `Invalid payment method type. Valid types: ${validPaymentTypes.join(', ')}`,
      field: 'paymentMethod.type'
    });
  }
  
  // Validate provider for card payments
  if (['credit_card', 'debit_card'].includes(paymentMethod.type)) {
    const validProviders = ['stripe', 'paypal', 'square', 'braintree'];
    if (!paymentMethod.provider || !validProviders.includes(paymentMethod.provider)) {
      return res.status(400).json({
        success: false,
        message: `Payment provider is required for card payments. Valid providers: ${validProviders.join(', ')}`,
        field: 'paymentMethod.provider'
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
  
  // Validate customer notes length
  if (customerNotes && customerNotes.length > 500) {
    return res.status(400).json({
      success: false,
      message: 'Customer notes cannot exceed 500 characters',
      field: 'customerNotes'
    });
  }
  
  next();
};

// Rate limiting middleware for order creation
const rateLimitOrderCreation = (req, res, next) => {
  const userId = req.user?.id;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute
  const maxRequests = 3; // Max 3 order creation attempts per minute
  
  if (!req.app.locals.orderCreationAttempts) {
    req.app.locals.orderCreationAttempts = new Map();
  }
  
  const attempts = req.app.locals.orderCreationAttempts.get(userId) || [];
  const recentAttempts = attempts.filter(time => now - time < windowMs);
  
  if (recentAttempts.length >= maxRequests) {
    return res.status(429).json({
      success: false,
      message: 'Too many order creation attempts. Please try again later.',
      retryAfter: Math.ceil((recentAttempts[0] + windowMs - now) / 1000),
      code: 'RATE_LIMIT_EXCEEDED'
    });
  }
  
  recentAttempts.push(now);
  req.app.locals.orderCreationAttempts.set(userId, recentAttempts);
  
  next();
};

// Request size limiting middleware
const limitRequestSize = (req, res, next) => {
  const contentLength = parseInt(req.headers['content-length'], 10);
  const maxSize = 1024 * 1024; // 1MB
  
  if (contentLength > maxSize) {
    return res.status(413).json({
      success: false,
      message: 'Request payload too large',
      maxSize: `${maxSize / 1024 / 1024}MB`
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
    'Pragma': 'no-cache',
    'Expires': '0'
  });
  next();
};

// Logging middleware for order creation
const logOrderCreation = (req, res, next) => {
  const userId = req.user?.id || 'anonymous';
  const ip = req.ip || req.connection.remoteAddress;
  const userAgent = req.headers['user-agent'];
  const cartId = req.body.cartId || 'auto-detect';
  
  console.log(`Order Creation Attempt: User=${userId}, IP=${ip}, CartID=${cartId}, UserAgent=${userAgent}, Time=${new Date().toISOString()}`);
  next();
};

// Request validation middleware
const validateRequestFormat = (req, res, next) => {
  // Ensure request body is present
  if (!req.body || Object.keys(req.body).length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Request body is required'
    });
  }
  
  // Validate content type
  if (!req.is('json')) {
    return res.status(400).json({
      success: false,
      message: 'Content-Type must be application/json'
    });
  }
  
  next();
};

// Order creation tracking middleware
const trackOrderCreation = (req, res, next) => {
  const startTime = Date.now();
  
  // Add request tracking
  req.orderCreationStart = startTime;
  
  // Override res.json to track completion
  const originalJson = res.json;
  res.json = function(obj) {
    const duration = Date.now() - startTime;
    const success = obj && obj.success;
    const orderId = obj && obj.data && obj.data.order && obj.data.order._id;
    
    console.log(`Order Creation ${success ? 'Success' : 'Failed'}: Duration=${duration}ms, OrderID=${orderId || 'none'}`);
    
    return originalJson.call(this, obj);
  };
  
  next();
};

// @route   POST /api/orders
// @desc    Create a new order for the authenticated user
// @access  Private
// @body    cartId?, shippingAddress, billingAddress?, paymentMethod, shippingMethod?, customerNotes?, useSavedAddress?, saveAddressForFuture?
router.post('/',
  addSecurityHeaders,
  limitRequestSize,
  validateRequestFormat,
  rateLimitOrderCreation,
  trackOrderCreation,
  logOrderCreation,
  authenticateToken,
  validateOrderCreation,
  createOrder
);

module.exports = router;
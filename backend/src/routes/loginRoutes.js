const express = require('express');
const {
  loginUser,
  logoutUser,
  logoutAllDevices,
  getActiveSessions
} = require('../controllers/loginController');

const router = express.Router();

// Input validation middleware for login
const validateLogin = (req, res, next) => {
  const { email, username, password } = req.body;
  
  // Check if password is provided
  if (!password) {
    return res.status(400).json({
      success: false,
      message: 'Password is required'
    });
  }
  
  // Check if either email or username is provided
  if (!email && !username) {
    return res.status(400).json({
      success: false,
      message: 'Email or username is required'
    });
  }
  
  // Validate email format if provided
  if (email) {
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address'
      });
    }
  }
  
  // Validate username format if provided
  if (username) {
    if (username.length < 3 || username.length > 30) {
      return res.status(400).json({
        success: false,
        message: 'Username must be between 3 and 30 characters'
      });
    }
    
    const usernameRegex = /^[a-zA-Z0-9_-]+$/;
    if (!usernameRegex.test(username)) {
      return res.status(400).json({
        success: false,
        message: 'Username can only contain letters, numbers, underscores, and hyphens'
      });
    }
  }
  
  next();
};

// Rate limiting middleware (placeholder)
const rateLimitLogin = (req, res, next) => {
  // In production, implement proper rate limiting with Redis or similar
  const ip = req.ip || req.connection.remoteAddress;
  console.log(`Login attempt from IP: ${ip} at ${new Date().toISOString()}`);
  
  // Basic rate limiting check (in production, use proper rate limiter)
  const now = Date.now();
  const windowMs = 15 * 60 * 1000; // 15 minutes
  const maxAttempts = 5;
  
  // This would typically be stored in Redis or memory cache
  if (!req.app.locals.loginAttempts) {
    req.app.locals.loginAttempts = new Map();
  }
  
  const attempts = req.app.locals.loginAttempts.get(ip) || [];
  const recentAttempts = attempts.filter(time => now - time < windowMs);
  
  if (recentAttempts.length >= maxAttempts) {
    return res.status(429).json({
      success: false,
      message: 'Too many login attempts. Please try again later.',
      retryAfter: Math.ceil((recentAttempts[0] + windowMs - now) / 1000)
    });
  }
  
  recentAttempts.push(now);
  req.app.locals.loginAttempts.set(ip, recentAttempts);
  
  next();
};

// Authentication middleware (placeholder)
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1] || req.cookies?.accessToken;
  
  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Access token is required'
    });
  }
  
  try {
    const jwt = require('jsonwebtoken');
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'fallback-secret-key');
    
    // In production, you might want to verify the session exists in database
    req.user = { id: decoded.id };
    next();
  } catch (error) {
    return res.status(403).json({
      success: false,
      message: 'Invalid or expired token'
    });
  }
};

// Security headers middleware
const addSecurityHeaders = (req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '1; mode=block'
  });
  next();
};

// @route   POST /api/users/login
// @desc    Authenticate user and return token
// @access  Public
// @body    email/username, password, rememberMe?, loginMethod?
router.post('/login', 
  addSecurityHeaders,
  rateLimitLogin, 
  validateLogin, 
  loginUser
);

// @route   POST /api/users/logout
// @desc    Logout current session
// @access  Private
router.post('/logout', addSecurityHeaders, logoutUser);

// @route   POST /api/users/logout-all
// @desc    Logout from all devices/sessions
// @access  Private
router.post('/logout-all', 
  addSecurityHeaders,
  authenticateToken, 
  logoutAllDevices
);

// @route   GET /api/users/sessions
// @desc    Get all active sessions for current user
// @access  Private
router.get('/sessions', 
  addSecurityHeaders,
  authenticateToken, 
  getActiveSessions
);

module.exports = router;
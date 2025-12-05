const express = require('express');
const {
  registerUser,
  verifyEmail,
  resendVerificationEmail,
  checkAvailability
} = require('../controllers/authController');

const router = express.Router();

// Input validation middleware
const validateRegistration = (req, res, next) => {
  const { firstName, lastName, email, password } = req.body;
  
  // Check required fields
  const missingFields = [];
  if (!firstName) missingFields.push('firstName');
  if (!lastName) missingFields.push('lastName');
  if (!email) missingFields.push('email');
  if (!password) missingFields.push('password');
  
  if (missingFields.length > 0) {
    return res.status(400).json({
      success: false,
      message: `Missing required fields: ${missingFields.join(', ')}`
    });
  }
  
  // Basic email format validation
  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({
      success: false,
      message: 'Please provide a valid email address'
    });
  }
  
  // Name validation
  if (firstName.trim().length < 2 || lastName.trim().length < 2) {
    return res.status(400).json({
      success: false,
      message: 'First name and last name must be at least 2 characters long'
    });
  }
  
  // Password length validation
  if (password.length < 8) {
    return res.status(400).json({
      success: false,
      message: 'Password must be at least 8 characters long'
    });
  }
  
  next();
};

// Rate limiting middleware (placeholder)
const rateLimitRegistration = (req, res, next) => {
  // In production, implement proper rate limiting
  // For now, just log the attempt
  const ip = req.ip || req.connection.remoteAddress;
  console.log(`Registration attempt from IP: ${ip}`);
  next();
};

// @route   POST /api/users/register
// @desc    Register a new user
// @access  Public
// @body    firstName, lastName, email, password, confirmPassword, username?, phone?, dateOfBirth?, preferences?
router.post('/register', rateLimitRegistration, validateRegistration, registerUser);

// @route   GET /api/users/verify-email/:token
// @desc    Verify user email address
// @access  Public
// @params  token (verification token)
router.get('/verify-email/:token', verifyEmail);

// @route   POST /api/users/resend-verification
// @desc    Resend email verification
// @access  Public
// @body    email
router.post('/resend-verification', resendVerificationEmail);

// @route   POST /api/users/check-availability
// @desc    Check if email or username is available
// @access  Public
// @body    email?, username?
router.post('/check-availability', checkAvailability);

module.exports = router;
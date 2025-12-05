const User = require('../models/User');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

/**
 * Generate JWT token
 */
const generateToken = (userId) => {
  return jwt.sign(
    { id: userId },
    process.env.JWT_SECRET || 'fallback-secret-key',
    {
      expiresIn: process.env.JWT_EXPIRES_IN || '7d'
    }
  );
};

/**
 * Send token response
 */
const sendTokenResponse = (user, statusCode, res, message = 'Success') => {
  const token = generateToken(user._id);
  
  const cookieOptions = {
    expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict'
  };

  // Remove sensitive data from user object
  const userResponse = {
    _id: user._id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    username: user.username,
    phone: user.phone,
    avatar: user.avatar,
    role: user.role,
    isEmailVerified: user.isEmailVerified,
    preferences: user.preferences,
    createdAt: user.createdAt,
    fullName: user.fullName
  };

  res.status(statusCode)
    .cookie('token', token, cookieOptions)
    .json({
      success: true,
      message,
      data: {
        user: userResponse,
        token
      }
    });
};

/**
 * Register new user
 * @route POST /api/users/register
 * @access Public
 */
const registerUser = async (req, res, next) => {
  try {
    const {
      firstName,
      lastName,
      email,
      username,
      password,
      confirmPassword,
      phone,
      dateOfBirth,
      preferences = {}
    } = req.body;

    // Validation
    if (!firstName || !lastName || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all required fields: firstName, lastName, email, password'
      });
    }

    // Check password confirmation
    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match'
      });
    }

    // Password strength validation
    const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;
    if (!passwordRegex.test(password)) {
      return res.status(400).json({
        success: false,
        message: 'Password must contain at least 8 characters, including uppercase, lowercase, number, and special character'
      });
    }

    // Check if email already exists
    const existingEmail = await User.isEmailTaken(email);
    if (existingEmail) {
      return res.status(400).json({
        success: false,
        message: 'Email is already registered'
      });
    }

    // Check if username already exists (if provided)
    if (username) {
      const existingUsername = await User.isUsernameTaken(username);
      if (existingUsername) {
        return res.status(400).json({
          success: false,
          message: 'Username is already taken'
        });
      }
    }

    // Validate age if date of birth is provided
    if (dateOfBirth) {
      const today = new Date();
      const birthDate = new Date(dateOfBirth);
      const age = today.getFullYear() - birthDate.getFullYear();
      const monthDiff = today.getMonth() - birthDate.getMonth();
      
      if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
        age--;
      }
      
      if (age < 13) {
        return res.status(400).json({
          success: false,
          message: 'You must be at least 13 years old to register'
        });
      }
    }

    // Create user data object
    const userData = {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: email.toLowerCase().trim(),
      password,
      preferences: {
        newsletter: preferences.newsletter !== false,
        promotions: preferences.promotions !== false,
        orderUpdates: preferences.orderUpdates !== false,
        language: preferences.language || 'en',
        currency: preferences.currency || 'USD'
      }
    };

    // Add optional fields if provided
    if (username) userData.username = username.trim();
    if (phone) userData.phone = phone.trim();
    if (dateOfBirth) userData.dateOfBirth = new Date(dateOfBirth);

    // Create new user
    const user = await User.create(userData);

    // Generate email verification token
    const emailToken = user.generateEmailVerificationToken();
    await user.save({ validateBeforeSave: false });

    // Send verification email (placeholder - would use actual email service)
    try {
      // await sendVerificationEmail(user.email, emailToken);
      console.log(`Verification email would be sent to ${user.email} with token: ${emailToken}`);
    } catch (error) {
      console.error('Error sending verification email:', error);
      // Continue with registration even if email fails
    }

    // Track IP address
    const ipAddress = req.ip || req.connection.remoteAddress;
    if (ipAddress) {
      user.ipAddresses.push({ ip: ipAddress, lastUsed: new Date() });
      await user.save({ validateBeforeSave: false });
    }

    // Send response with token
    sendTokenResponse(
      user,
      201,
      res,
      'User registered successfully. Please check your email for verification instructions.'
    );

  } catch (error) {
    console.error('Error in registerUser:', error);
    
    // Handle duplicate key errors
    if (error.code === 11000) {
      const field = Object.keys(error.keyValue)[0];
      const message = `${field} is already registered`;
      return res.status(400).json({
        success: false,
        message
      });
    }
    
    // Handle validation errors
    if (error.name === 'ValidationError') {
      const messages = Object.values(error.errors).map(err => err.message);
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: messages
      });
    }
    
    next(error);
  }
};

/**
 * Verify email address
 * @route GET /api/users/verify-email/:token
 * @access Public
 */
const verifyEmail = async (req, res, next) => {
  try {
    const { token } = req.params;

    if (!token) {
      return res.status(400).json({
        success: false,
        message: 'Verification token is required'
      });
    }

    // Hash the token to compare with stored version
    const hashedToken = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    // Find user with valid token
    const user = await User.findOne({
      emailVerificationToken: hashedToken,
      emailVerificationExpires: { $gt: Date.now() },
      isActive: true
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired verification token'
      });
    }

    // Verify email and clear token
    user.isEmailVerified = true;
    user.emailVerificationToken = undefined;
    user.emailVerificationExpires = undefined;
    
    await user.save({ validateBeforeSave: false });

    res.status(200).json({
      success: true,
      message: 'Email verified successfully'
    });

  } catch (error) {
    console.error('Error in verifyEmail:', error);
    next(error);
  }
};

/**
 * Resend verification email
 * @route POST /api/users/resend-verification
 * @access Public
 */
const resendVerificationEmail = async (req, res, next) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Email address is required'
      });
    }

    const user = await User.findOne({
      email: email.toLowerCase(),
      isActive: true
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    if (user.isEmailVerified) {
      return res.status(400).json({
        success: false,
        message: 'Email is already verified'
      });
    }

    // Generate new verification token
    const emailToken = user.generateEmailVerificationToken();
    await user.save({ validateBeforeSave: false });

    // Send verification email (placeholder)
    try {
      // await sendVerificationEmail(user.email, emailToken);
      console.log(`Verification email resent to ${user.email} with token: ${emailToken}`);
    } catch (error) {
      console.error('Error sending verification email:', error);
      return res.status(500).json({
        success: false,
        message: 'Error sending verification email'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Verification email sent successfully'
    });

  } catch (error) {
    console.error('Error in resendVerificationEmail:', error);
    next(error);
  }
};

/**
 * Check if email or username is available
 * @route POST /api/users/check-availability
 * @access Public
 */
const checkAvailability = async (req, res, next) => {
  try {
    const { email, username } = req.body;

    if (!email && !username) {
      return res.status(400).json({
        success: false,
        message: 'Email or username is required'
      });
    }

    const checks = {};

    if (email) {
      const emailExists = await User.isEmailTaken(email);
      checks.email = {
        value: email,
        available: !emailExists
      };
    }

    if (username) {
      const usernameExists = await User.isUsernameTaken(username);
      checks.username = {
        value: username,
        available: !usernameExists
      };
    }

    res.status(200).json({
      success: true,
      message: 'Availability check completed',
      data: checks
    });

  } catch (error) {
    console.error('Error in checkAvailability:', error);
    next(error);
  }
};

module.exports = {
  registerUser,
  verifyEmail,
  resendVerificationEmail,
  checkAvailability,
  generateToken,
  sendTokenResponse
};
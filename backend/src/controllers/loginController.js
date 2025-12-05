const User = require('../models/User');
const LoginSession = require('../models/LoginSession');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

/**
 * Generate JWT tokens
 */
const generateTokens = (userId) => {
  const accessToken = jwt.sign(
    { id: userId, type: 'access' },
    process.env.JWT_SECRET || 'fallback-secret-key',
    {
      expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m'
    }
  );

  const refreshToken = jwt.sign(
    { id: userId, type: 'refresh' },
    process.env.JWT_REFRESH_SECRET || 'fallback-refresh-secret-key',
    {
      expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d'
    }
  );

  return { accessToken, refreshToken };
};

/**
 * Extract device information from user agent
 */
const parseUserAgent = (userAgent) => {
  if (!userAgent) {
    return {
      type: 'desktop',
      browser: 'Unknown',
      os: 'Unknown'
    };
  }

  const deviceType = /Mobile|Android|iPhone/.test(userAgent) ? 'mobile' : 
                    /Tablet|iPad/.test(userAgent) ? 'tablet' : 'desktop';

  const browser = /Chrome/.test(userAgent) ? 'Chrome' :
                  /Firefox/.test(userAgent) ? 'Firefox' :
                  /Safari/.test(userAgent) ? 'Safari' :
                  /Edge/.test(userAgent) ? 'Edge' : 'Unknown';

  const os = /Windows/.test(userAgent) ? 'Windows' :
             /Mac/.test(userAgent) ? 'macOS' :
             /Linux/.test(userAgent) ? 'Linux' :
             /Android/.test(userAgent) ? 'Android' :
             /iOS/.test(userAgent) ? 'iOS' : 'Unknown';

  return { type: deviceType, browser, os };
};

/**
 * Send login response with tokens and session
 */
const sendLoginResponse = async (user, req, res, message = 'Login successful') => {
  try {
    // Generate tokens
    const { accessToken, refreshToken } = generateTokens(user._id);
    
    // Extract request information
    const ipAddress = req.ip || req.connection.remoteAddress;
    const userAgent = req.headers['user-agent'];
    const deviceInfo = parseUserAgent(userAgent);
    
    // Create session
    const sessionData = {
      user: user._id,
      sessionToken: accessToken,
      refreshToken: refreshToken,
      ipAddress,
      userAgent,
      deviceInfo,
      loginMethod: req.body.loginMethod || 'email',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
      loginAttempts: [{
        success: true,
        ipAddress,
        userAgent
      }]
    };

    const session = await LoginSession.create(sessionData);

    // Update user's last login and IP tracking
    await user.resetLoginAttempts();
    
    // Add new IP if not already tracked
    const existingIP = user.ipAddresses.find(ip => ip.ip === ipAddress);
    if (existingIP) {
      existingIP.lastUsed = new Date();
    } else {
      user.ipAddresses.push({ ip: ipAddress, lastUsed: new Date() });
      // Keep only last 10 IP addresses
      if (user.ipAddresses.length > 10) {
        user.ipAddresses = user.ipAddresses.slice(-10);
      }
    }
    
    await user.save({ validateBeforeSave: false });

    // Cookie options
    const cookieOptions = {
      expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict'
    };

    // Prepare user response (remove sensitive data)
    const userResponse = {
      _id: user._id,
      firstName: user.firstName,
      lastName: user.lastName,
      fullName: user.fullName,
      email: user.email,
      username: user.username,
      phone: user.phone,
      avatar: user.avatar,
      role: user.role,
      isEmailVerified: user.isEmailVerified,
      preferences: user.preferences,
      lastLogin: user.lastLogin,
      createdAt: user.createdAt
    };

    res.status(200)
      .cookie('accessToken', accessToken, cookieOptions)
      .cookie('refreshToken', refreshToken, { ...cookieOptions, path: '/api/auth/refresh' })
      .json({
        success: true,
        message,
        data: {
          user: userResponse,
          tokens: {
            accessToken,
            refreshToken,
            expiresIn: '15m'
          },
          session: {
            id: session._id,
            expiresAt: session.expiresAt,
            deviceInfo: session.deviceInfo
          }
        }
      });

  } catch (error) {
    console.error('Error in sendLoginResponse:', error);
    throw error;
  }
};

/**
 * Login user
 * @route POST /api/users/login
 * @access Public
 */
const loginUser = async (req, res, next) => {
  try {
    const {
      email,
      username,
      password,
      rememberMe = false,
      loginMethod = 'email'
    } = req.body;

    // Validation
    if (!password) {
      return res.status(400).json({
        success: false,
        message: 'Password is required'
      });
    }

    if (!email && !username) {
      return res.status(400).json({
        success: false,
        message: 'Email or username is required'
      });
    }

    // Find user by email or username
    const identifier = email || username;
    const user = await User.findByEmailOrUsername(identifier).select('+password +loginAttempts +lockUntil');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Check if account is locked
    if (user.isLocked) {
      return res.status(423).json({
        success: false,
        message: 'Account is temporarily locked due to multiple failed login attempts. Please try again later.'
      });
    }

    // Check if account is active
    if (!user.isActive) {
      return res.status(401).json({
        success: false,
        message: 'Account is deactivated. Please contact support.'
      });
    }

    // Verify password
    const isPasswordValid = await user.comparePassword(password);

    if (!isPasswordValid) {
      // Record failed login attempt
      const ipAddress = req.ip || req.connection.remoteAddress;
      const userAgent = req.headers['user-agent'];
      
      // Create failed login session record
      try {
        await LoginSession.create({
          user: user._id,
          sessionToken: 'failed-' + crypto.randomBytes(16).toString('hex'),
          refreshToken: 'failed-' + crypto.randomBytes(16).toString('hex'),
          ipAddress,
          userAgent,
          deviceInfo: parseUserAgent(userAgent),
          loginMethod,
          expiresAt: new Date(Date.now() + 1000), // Expire immediately
          isActive: false,
          loginAttempts: [{
            success: false,
            ipAddress,
            userAgent,
            failureReason: 'invalid_password'
          }]
        });
      } catch (sessionError) {
        console.error('Error creating failed session record:', sessionError);
      }

      // Increment login attempts
      await user.incLoginAttempts();

      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Check if email is verified (optional, based on business requirements)
    if (!user.isEmailVerified && process.env.REQUIRE_EMAIL_VERIFICATION === 'true') {
      return res.status(401).json({
        success: false,
        message: 'Please verify your email address before logging in',
        code: 'EMAIL_NOT_VERIFIED'
      });
    }

    // Set login method in request for session creation
    req.body.loginMethod = loginMethod;

    // Successful login
    await sendLoginResponse(user, req, res, 'Login successful');

    // Log successful login (for security monitoring)
    console.log(`Successful login: User ${user.email} from IP ${req.ip}`);

  } catch (error) {
    console.error('Error in loginUser:', error);
    next(error);
  }
};

/**
 * Logout user
 * @route POST /api/users/logout
 * @access Private
 */
const logoutUser = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '') || req.cookies?.accessToken;
    
    if (token) {
      // Find and invalidate session
      const session = await LoginSession.findOne({ sessionToken: token, isActive: true });
      if (session) {
        await session.invalidate('user_logout');
      }
    }

    // Clear cookies
    res.clearCookie('accessToken');
    res.clearCookie('refreshToken');

    res.status(200).json({
      success: true,
      message: 'Logged out successfully'
    });

  } catch (error) {
    console.error('Error in logoutUser:', error);
    next(error);
  }
};

/**
 * Logout from all devices
 * @route POST /api/users/logout-all
 * @access Private
 */
const logoutAllDevices = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required'
      });
    }

    // Invalidate all active sessions for user
    await LoginSession.invalidateAllUserSessions(userId, 'user_logout');

    // Clear cookies
    res.clearCookie('accessToken');
    res.clearCookie('refreshToken');

    res.status(200).json({
      success: true,
      message: 'Logged out from all devices successfully'
    });

  } catch (error) {
    console.error('Error in logoutAllDevices:', error);
    next(error);
  }
};

/**
 * Get active sessions
 * @route GET /api/users/sessions
 * @access Private
 */
const getActiveSessions = async (req, res, next) => {
  try {
    const userId = req.user?.id;
    
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required'
      });
    }

    const sessions = await LoginSession.findActiveSessions(userId)
      .select('deviceInfo ipAddress createdAt lastActivity expiresAt location')
      .lean();

    // Add current session indicator
    const currentToken = req.headers.authorization?.replace('Bearer ', '') || req.cookies?.accessToken;
    const sessionsWithCurrent = sessions.map(session => ({
      ...session,
      isCurrent: session.sessionToken === currentToken
    }));

    res.status(200).json({
      success: true,
      message: 'Active sessions retrieved successfully',
      data: {
        sessions: sessionsWithCurrent,
        count: sessionsWithCurrent.length
      }
    });

  } catch (error) {
    console.error('Error in getActiveSessions:', error);
    next(error);
  }
};

module.exports = {
  loginUser,
  logoutUser,
  logoutAllDevices,
  getActiveSessions,
  generateTokens,
  sendLoginResponse
};
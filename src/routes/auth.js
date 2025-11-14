const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const { getDB } = require('../database/connection');
const logger = require('../utils/logger');

// JWT Secret - In production, use environment variable
const JWT_SECRET = process.env.JWT_SECRET || 'pci-compliance-secret-key-change-in-production';
const JWT_EXPIRES_IN = '24h';

// Account lockout settings
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION = 15 * 60 * 1000; // 15 minutes

/**
 * Login endpoint with database validation
 */
router.post('/login', [
  body('username').notEmpty().trim().withMessage('Username is required'),
  body('password').notEmpty().withMessage('Password is required')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      errors: errors.array()
    });
  }

  const { username, password } = req.body;
  const db = getDB();
  
  try {
    // Find user by username
    const user = await db('users')
      .where('username', username)
      .first();

    if (!user) {
      logger.warn('Login attempt with invalid username', { username, ip: req.ip });
      return res.status(401).json({
        success: false,
        error: 'Invalid username or password'
      });
    }

    // Check if account is active
    if (!user.active) {
      logger.warn('Login attempt on inactive account', { username, ip: req.ip });
      return res.status(403).json({
        success: false,
        error: 'Account is deactivated. Please contact administrator.'
      });
    }

    // Check if account is locked
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      const remainingTime = Math.ceil((new Date(user.locked_until) - new Date()) / 60000);
      logger.warn('Login attempt on locked account', { username, ip: req.ip, remainingTime });
      return res.status(423).json({
        success: false,
        error: `Account is locked. Try again in ${remainingTime} minutes.`
      });
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);

    if (!isPasswordValid) {
      // Increment failed login attempts
      const failedAttempts = (user.failed_login_attempts || 0) + 1;
      const updateData = {
        failed_login_attempts: failedAttempts,
        updated_at: new Date()
      };

      // Lock account if max attempts reached
      if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
        updateData.locked_until = new Date(Date.now() + LOCKOUT_DURATION);
        logger.warn('Account locked due to failed login attempts', { 
          username, 
          ip: req.ip, 
          attempts: failedAttempts 
        });
      }

      await db('users')
        .where('id', user.id)
        .update(updateData);

      return res.status(401).json({
        success: false,
        error: 'Invalid username or password',
        attemptsRemaining: Math.max(0, MAX_FAILED_ATTEMPTS - failedAttempts)
      });
    }

    // Successful login - reset failed attempts and update last login
    await db('users')
      .where('id', user.id)
      .update({
        failed_login_attempts: 0,
        locked_until: null,
        last_login: new Date(),
        last_login_ip: req.ip,
        updated_at: new Date()
      });

    // Generate JWT token
    const token = jwt.sign(
      {
        userId: user.id,
        username: user.username,
        role: user.role
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    // Log audit event
    await db('audit_log').insert({
      action: 'user_login',
      resource_type: 'auth',
      resource_id: user.id.toString(),
      operator: username,
      ip_address: req.ip,
      details: JSON.stringify({
        success: true,
        timestamp: new Date().toISOString()
      })
    });

    logger.info('User logged in successfully', { username, ip: req.ip });

    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.full_name,
        role: user.role
      }
    });

  } catch (error) {
    logger.error('Login error:', error);
    res.status(500).json({
      success: false,
      error: 'An error occurred during login'
    });
  }
});

/**
 * Logout endpoint
 */
router.post('/logout', async (req, res) => {
  const db = getDB();
  
  try {
    // Get user from token if provided
    const token = req.headers.authorization?.replace('Bearer ', '');
    
    if (token) {
      const decoded = jwt.verify(token, JWT_SECRET);
      
      // Log audit event
      await db('audit_log').insert({
        action: 'user_logout',
        resource_type: 'auth',
        resource_id: decoded.userId.toString(),
        operator: decoded.username,
        ip_address: req.ip,
        details: JSON.stringify({
          timestamp: new Date().toISOString()
        })
      });

      logger.info('User logged out', { username: decoded.username, ip: req.ip });
    }

    res.json({
      success: true,
      message: 'Logged out successfully'
    });
  } catch (error) {
    // Even if token is invalid, still return success for logout
    res.json({
      success: true,
      message: 'Logged out successfully'
    });
  }
});

/**
 * Verify token endpoint
 */
router.get('/verify', async (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    
    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'No token provided'
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const db = getDB();

    // Check if user still exists and is active
    const user = await db('users')
      .where('id', decoded.userId)
      .first();

    if (!user || !user.active) {
      return res.status(401).json({
        success: false,
        error: 'Invalid or inactive user'
      });
    }

    res.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.full_name,
        role: user.role
      }
    });

  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        error: 'Invalid or expired token'
      });
    }

    logger.error('Token verification error:', error);
    res.status(500).json({
      success: false,
      error: 'Token verification failed'
    });
  }
});

/**
 * Change password endpoint
 */
router.post('/change-password', [
  body('currentPassword').notEmpty().withMessage('Current password is required'),
  body('newPassword').isLength({ min: 8 }).withMessage('New password must be at least 8 characters')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      errors: errors.array()
    });
  }

  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    
    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const { currentPassword, newPassword } = req.body;
    const db = getDB();

    // Get user
    const user = await db('users')
      .where('id', decoded.userId)
      .first();

    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    // Verify current password
    const isPasswordValid = await bcrypt.compare(currentPassword, user.password_hash);

    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        error: 'Current password is incorrect'
      });
    }

    // Hash new password
    const newPasswordHash = await bcrypt.hash(newPassword, 10);

    // Update password
    await db('users')
      .where('id', user.id)
      .update({
        password_hash: newPasswordHash,
        updated_at: new Date()
      });

    // Log audit event
    await db('audit_log').insert({
      action: 'password_changed',
      resource_type: 'user',
      resource_id: user.id.toString(),
      operator: user.username,
      ip_address: req.ip,
      details: JSON.stringify({
        timestamp: new Date().toISOString()
      })
    });

    logger.info('Password changed successfully', { username: user.username, ip: req.ip });

    res.json({
      success: true,
      message: 'Password changed successfully'
    });

  } catch (error) {
    logger.error('Password change error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to change password'
    });
  }
});

module.exports = router;
const logger = require('../utils/logger');
const jwt = require('jsonwebtoken');
const { getDB } = require('../database/connection');

const JWT_SECRET = process.env.JWT_SECRET || 'pci-compliance-secret-key-change-in-production';

/**
 * Authentication middleware for GUI/API requests
 * Validates JWT tokens
 */
async function authMiddleware(req, res, next) {
  // Skip auth for specific endpoints
  const publicPaths = ['/health', '/auth'];
  
  console.log('Auth middleware - path:', req.path, 'url:', req.url);
  
  // Check if path starts with any public path
  if (publicPaths.some(path => req.path.startsWith(path))) {
    console.log('✓ Skipping auth for public path:', req.path);
    return next();
  }

  // Skip auth in development if explicitly disabled
  if (process.env.NODE_ENV === 'development' && process.env.SKIP_AUTH === 'true') {
    logger.warn('Authentication skipped in development mode');
    return next();
  }

  try {
    // Get token from Authorization header
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'No token provided'
      });
    }

    const token = authHeader.replace('Bearer ', '');

    // Verify JWT token
    const decoded = jwt.verify(token, JWT_SECRET);
    const db = getDB();

    // Check if user exists and is active
    const user = await db('users')
      .where('id', decoded.userId)
      .first();

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'User not found'
      });
    }

    if (!user.active) {
      return res.status(403).json({
        success: false,
        error: 'Account is deactivated'
      });
    }

    // Attach user info to request
    req.user = {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role
    };

    next();

  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({
        success: false,
        error: 'Invalid token'
      });
    }

    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        error: 'Token expired'
      });
    }

    logger.error('Authentication error:', error);
    res.status(500).json({
      success: false,
      error: 'Authentication failed'
    });
  }
}

/**
 * Role-based authorization middleware
 */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      });
    }

    if (!roles.includes(req.user.role)) {
      logger.warn('Unauthorized access attempt', {
        username: req.user.username,
        role: req.user.role,
        requiredRoles: roles,
        path: req.path
      });

      return res.status(403).json({
        success: false,
        error: 'Insufficient permissions'
      });
    }

    next();
  };
}

/**
 * Agent authentication middleware (for agent connections)
 * Allows agents to connect without JWT (for backward compatibility)
 */
function agentAuthMiddleware(req, res, next) {
  // Skip JWT validation for agent endpoints
  // Agents use their own authentication mechanism
  logger.debug('Agent request authenticated', {
    ip: req.ip,
    path: req.path,
    method: req.method,
    agentId: req.headers['x-agent-id']
  });

  next();
}

module.exports = {
  authMiddleware,
  requireRole,
  agentAuthMiddleware
};
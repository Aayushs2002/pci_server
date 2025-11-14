const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');

/**
 * Health check endpoint
 * No authentication required
 */
router.get('/', (req, res) => {
  const healthStatus = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version || '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    uptime: Math.floor(process.uptime()),
    memory: {
      used: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      total: Math.round(process.memoryUsage().heapTotal / 1024 / 1024)
    }
  };

  // Add database status if available
  try {
    const db = require('../database/connection').getDB();
    healthStatus.database = 'connected';
  } catch (error) {
    healthStatus.database = 'disconnected';
    healthStatus.status = 'degraded';
  }

  logger.debug('Health check requested', { ip: req.ip });
  res.json(healthStatus);
});

/**
 * Detailed health check
 */
router.get('/detailed', async (req, res) => {
  const health = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    checks: {
      server: { status: 'healthy' },
      database: { status: 'unknown' },
      disk: { status: 'unknown' },
      memory: { status: 'unknown' }
    }
  };

  // Database check
  try {
    const db = require('../database/connection').getDB();
    await db.raw('SELECT 1');
    health.checks.database = { status: 'healthy' };
  } catch (error) {
    health.checks.database = { 
      status: 'unhealthy',
      error: error.message 
    };
    health.status = 'degraded';
  }

  // Memory check
  const memUsage = process.memoryUsage();
  const memoryUsagePercent = (memUsage.heapUsed / memUsage.heapTotal) * 100;
  
  health.checks.memory = {
    status: memoryUsagePercent > 90 ? 'warning' : 'healthy',
    used: Math.round(memUsage.heapUsed / 1024 / 1024),
    total: Math.round(memUsage.heapTotal / 1024 / 1024),
    usage_percent: Math.round(memoryUsagePercent)
  };

  // Disk check (basic)
  const fs = require('fs');
  try {
    const stats = fs.statSync('./');
    health.checks.disk = { status: 'healthy' };
  } catch (error) {
    health.checks.disk = { 
      status: 'unhealthy',
      error: error.message 
    };
  }

  res.json(health);
});

module.exports = router;
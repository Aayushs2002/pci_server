/**
 * PCI Compliance Server - Central API
 * Secure API for receiving and managing PCI compliance reports
 */

const express = require('express');
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const compression = require('compression');
const { Server } = require('socket.io');
require('dotenv').config();

const logger = require('./utils/logger');
const { validateConfig } = require('./utils/validation');
const database = require('./database/connection');

// Route imports
const authRoutes = require('./routes/auth');
const reportRoutes = require('./routes/reports');
const dashboardRoutes = require('./routes/dashboard');
const agentRoutes = require('./routes/agents');
const healthRoutes = require('./routes/health');
const deploymentRoutes = require('./routes/deployment');

const app = express();

// Load configuration
const config = {
  port: process.env.PORT || 8443,
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  
  // SSL/TLS configuration
  ssl: {
    enabled: process.env.SSL_ENABLED === 'true',
    keyPath: process.env.SSL_KEY_PATH || './certs/server.key',
    certPath: process.env.SSL_CERT_PATH || './certs/server.crt',
    caPath: process.env.SSL_CA_PATH || './certs/ca.crt'
  },
  
  // Security settings
  security: {
    requireClientCert: process.env.REQUIRE_CLIENT_CERT === 'true',
    requireApiToken: process.env.REQUIRE_API_TOKEN === 'true',
    jwtSecret: process.env.JWT_SECRET || 'development-secret-change-in-production',
    corsOrigin: process.env.CORS_ORIGIN || '*'
  },
  
  // Database configuration
  database: {
    type: process.env.DB_TYPE || 'sqlite',
    path: process.env.DB_PATH || './data/pci_reports.db',
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    name: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD
  }
};

// Validate configuration
const configValidation = validateConfig(config);
if (!configValidation.valid) {
  logger.error('Invalid configuration:', configValidation.errors);
  process.exit(1);
}

// Security middleware
app.use(helmet({
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true
  },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'"],
      frameSrc: ["'none'"]
    }
  }
}));

// CORS configuration
app.use(cors({
  origin: config.security.corsOrigin === '*' ? '*' : config.security.corsOrigin,
  credentials: config.security.corsOrigin !== '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Client-ID'],
  exposedHeaders: ['Content-Range', 'X-Content-Range']
}));

// Compression and parsing
app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request logging
app.use(morgan('combined', {
  stream: {
    write: (message) => logger.info(message.trim())
  }
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // Limit each IP to 100 requests per windowMs
  message: {
    error: 'Too many requests from this IP, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
});

app.use('/api/', limiter);

// Report submission rate limiting (more restrictive)
const reportLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 10, // Limit to 10 report submissions per minute
  message: {
    error: 'Too many report submissions, please try again later'
  }
});

app.use('/api/reports', reportLimiter);

// Health check (no auth required)
app.use('/api/health', healthRoutes);

// Auth routes (no auth required for login)
app.use('/api/auth', authRoutes);

// Authentication middleware for protected routes
const { authMiddleware } = require('./middleware/auth');
app.use('/api', authMiddleware);

// Protected API Routes
app.use('/api/reports', reportRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/agents', agentRoutes);
app.use('/api/deployment', deploymentRoutes);

// Serve static dashboard (if enabled)
if (process.env.SERVE_DASHBOARD === 'true') {
  app.use('/dashboard', express.static(path.join(__dirname, '../public')));
  
  // Catch all handler for SPA
  app.get('/dashboard/*', (req, res) => {
    res.sendFile(path.join(__dirname, '../public', 'index.html'));
  });
}

// Error handling middleware
app.use((err, req, res, next) => {
  logger.error('Unhandled error:', {
    error: err.message,
    stack: err.stack,
    url: req.url,
    method: req.method,
    ip: req.ip
  });
  
  res.status(500).json({
    error: 'Internal server error',
    message: config.nodeEnv === 'development' ? err.message : 'Something went wrong'
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    error: 'Not found',
    message: 'The requested resource was not found'
  });
});

// Initialize database
async function initializeDatabase() {
  try {
    await database.initialize(config.database);
    logger.info('Database initialized successfully');
  } catch (error) {
    logger.error('Database initialization failed:', error);
    process.exit(1);
  }
}

// Start server
async function startServer() {
  try {
    await initializeDatabase();
    
    let server;
    
    if (config.ssl.enabled && fs.existsSync(config.ssl.keyPath) && fs.existsSync(config.ssl.certPath)) {
      // HTTPS server with TLS
      const httpsOptions = {
        key: fs.readFileSync(config.ssl.keyPath),
        cert: fs.readFileSync(config.ssl.certPath),
        
        // Client certificate authentication
        requestCert: config.security.requireClientCert,
        rejectUnauthorized: config.security.requireClientCert,
        
        // CA certificate for client verification
        ...(fs.existsSync(config.ssl.caPath) && {
          ca: fs.readFileSync(config.ssl.caPath)
        })
      };
      
      server = https.createServer(httpsOptions, app);
      
      server.listen(config.port, config.host, () => {
        logger.info(`PCI Compliance Server started`);
        logger.info(`HTTPS Server listening on https://${config.host}:${config.port}`);
        logger.info(`Environment: ${config.nodeEnv}`);
        logger.info(`Client certificates required: ${config.security.requireClientCert}`);
        logger.info(`API token required: ${config.security.requireApiToken}`);
      });
      
    } else {
      // HTTP server (development only)
      if (config.nodeEnv === 'production') {
        logger.warn('SSL certificates not found, starting HTTP server');
      }
      
      const httpPort = process.env.HTTP_PORT || 3001;
      
      server = http.createServer(app);
      server.listen(httpPort, config.host, () => {
        logger.info(`PCI Compliance Server started`);
        logger.info(`HTTP Server listening on http://${config.host}:${httpPort}`);
        logger.info(`Environment: ${config.nodeEnv}`);
        if (config.nodeEnv === 'production') {
          logger.warn('HTTP mode - SSL disabled (not recommended for production)');
        }
      });
    }

    // Initialize WebSocket server if enabled
    if (process.env.ENABLE_WEBSOCKETS === 'true') {
      const io = new Server(server, {
        cors: {
          origin: config.security.corsOrigin === '*' ? '*' : config.security.corsOrigin,
          credentials: config.security.corsOrigin !== '*',
          methods: ['GET', 'POST']
        }
      });

      // WebSocket connection handling
      io.on('connection', (socket) => {
        logger.info(`WebSocket client connected: ${socket.id}`);
        
        // Join agent room for updates
        socket.on('join-agent', async (agentId) => {
          socket.join(`agent-${agentId}`);
          socket.agentId = agentId; // Store agent ID on socket
          logger.info(`Client ${socket.id} joined agent room: ${agentId}`);
          
          // Update agent last_seen timestamp
          try {
            await db('agents')
              .where('agent_id', agentId)
              .update({
                last_seen: new Date(),
                status: 'active'
              });
            logger.info(`Updated last_seen for agent ${agentId}`);
          } catch (error) {
            logger.error(`Failed to update agent ${agentId} last_seen:`, error);
          }
        });

        // Join GUI room for updates
        socket.on('join-gui', () => {
          socket.join('gui-updates');
          logger.info(`GUI client ${socket.id} joined for updates`);
        });
        
        // Agent heartbeat - update last_seen
        socket.on('heartbeat', async (data) => {
          const agentId = data.agent_id || socket.agentId;
          if (agentId) {
            try {
              await db('agents')
                .where('agent_id', agentId)
                .update({ last_seen: new Date() });
              socket.emit('heartbeat-ack', { timestamp: Date.now() });
            } catch (error) {
              logger.error(`Failed to update heartbeat for agent ${agentId}:`, error);
            }
          }
        });

        // Agent sends scan progress - broadcast to GUI clients
        socket.on('scan-progress', async (data) => {
          logger.info(`Scan progress from agent ${data.agent_id}:`, data.progress);
          
          // Update last_seen on any activity
          try {
            await db('agents')
              .where('agent_id', data.agent_id)
              .update({ last_seen: new Date() });
          } catch (error) {
            logger.error(`Failed to update last_seen:`, error);
          }
          
          io.to('gui-updates').emit('scan-progress', data);
        });

        // Agent sends scan completion - broadcast to GUI clients
        socket.on('scan-completed', async (data) => {
          logger.info(`Scan completed from agent ${data.agent_id}`);
          
          // Update last_seen
          try {
            await db('agents')
              .where('agent_id', data.agent_id)
              .update({ last_seen: new Date() });
          } catch (error) {
            logger.error(`Failed to update last_seen:`, error);
          }
          
          io.to('gui-updates').emit('scan-completed', data);
        });

        // Agent sends scan error - broadcast to GUI clients
        socket.on('scan-error', async (data) => {
          logger.error(`Scan error from agent ${data.agent_id}: ${data.error}`);
          
          // Update last_seen
          try {
            await db('agents')
              .where('agent_id', data.agent_id)
              .update({ last_seen: new Date() });
          } catch (error) {
            logger.error(`Failed to update last_seen:`, error);
          }
          
          io.to('gui-updates').emit('scan-error', data);
        });

        // Agent sends scan status response - broadcast to GUI clients
        socket.on('scan-status-response', async (data) => {
          logger.info(`Scan status from agent ${data.agent_id}:`, data.status);
          
          // Update last_seen
          try {
            await db('agents')
              .where('agent_id', data.agent_id)
              .update({ last_seen: new Date() });
          } catch (error) {
            logger.error(`Failed to update last_seen:`, error);
          }
          
          io.to('gui-updates').emit('scan-status-response', data);
        });

        socket.on('disconnect', async () => {
          logger.info(`WebSocket client disconnected: ${socket.id}`);
          
          // Mark agent as potentially offline (will be determined by last_seen check)
          if (socket.agentId) {
            logger.info(`Agent ${socket.agentId} disconnected`);
          }
        });
      });

      // Make io available globally for other modules
      app.set('io', io);
      logger.info('WebSocket server initialized');
    }

    // Graceful shutdown
    process.on('SIGTERM', () => {
      logger.info('SIGTERM received, shutting down gracefully');
      server.close(() => {
        logger.info('Server closed');
        process.exit(0);
      });
    });
    
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

// Start the server
if (require.main === module) {
  startServer();
}

module.exports = app;
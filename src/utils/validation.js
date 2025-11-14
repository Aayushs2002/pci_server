const { body, param, query, validationResult } = require('express-validator');

/**
 * Validate server configuration
 */
function validateConfig(config) {
  const errors = [];
  
  // Port validation
  if (!config.port || config.port < 1 || config.port > 65535) {
    errors.push('Invalid port number');
  }
  
  // SSL validation for production
  if (config.nodeEnv === 'production' && !config.ssl.enabled) {
    errors.push('SSL must be enabled in production');
  }
  
  // JWT secret validation
  if (!config.security.jwtSecret || config.security.jwtSecret.length < 32) {
    errors.push('JWT secret must be at least 32 characters long');
  }
  
  // Database validation
  if (config.database.type === 'postgresql') {
    if (!config.database.host || !config.database.name || !config.database.user) {
      errors.push('PostgreSQL configuration incomplete');
    }
  }
  
  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Report validation rules
 */
const reportValidation = [
  body('agent_id').notEmpty().withMessage('Agent ID is required'),
  body('operator').notEmpty().withMessage('Operator is required'),
  body('scan_date').isISO8601().withMessage('Invalid scan date format'),
  body('directories_scanned').isArray().withMessage('Directories must be an array'),
  body('total_files_scanned').isInt({ min: 0 }).withMessage('Total files must be a non-negative integer'),
  body('findings').isArray().withMessage('Findings must be an array'),
  body('scan_configuration').isObject().withMessage('Scan configuration must be an object')
];

/**
 * Agent registration validation
 */
const agentValidation = [
  body('agent_id').notEmpty().withMessage('Agent ID is required'),
  body('hostname').notEmpty().withMessage('Hostname is required'),
  body('os_info').isObject().withMessage('OS info must be an object'),
  body('version').notEmpty().withMessage('Version is required')
];

/**
 * Query parameter validation
 */
const queryValidation = {
  pagination: [
    query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100')
  ],
  
  dateRange: [
    query('start_date').optional().isISO8601().withMessage('Invalid start date format'),
    query('end_date').optional().isISO8601().withMessage('Invalid end date format')
  ]
};

/**
 * Middleware to handle validation errors
 */
function handleValidationErrors(req, res, next) {
  const errors = validationResult(req);
  
  if (!errors.isEmpty()) {
    return res.status(400).json({
      error: 'Validation failed',
      details: errors.array()
    });
  }
  
  next();
}

/**
 * Sanitize report data to remove sensitive information
 */
function sanitizeReport(report) {
  const sanitized = { ...report };
  
  // Remove or mask sensitive findings
  if (sanitized.findings) {
    sanitized.findings = sanitized.findings.map(finding => ({
      ...finding,
      // Mask actual PAN values if present
      matched_text: finding.matched_text ? '***MASKED***' : finding.matched_text,
      // Keep metadata for analysis
      file_path: finding.file_path,
      line_number: finding.line_number,
      confidence: finding.confidence,
      card_type: finding.card_type
    }));
  }
  
  return sanitized;
}

/**
 * Validate client certificate information
 */
function validateClientCert(cert) {
  if (!cert) {
    return { valid: false, error: 'No client certificate provided' };
  }
  
  // Check certificate validity
  const now = new Date();
  const notBefore = new Date(cert.valid_from);
  const notAfter = new Date(cert.valid_to);
  
  if (now < notBefore || now > notAfter) {
    return { valid: false, error: 'Client certificate is expired or not yet valid' };
  }
  
  // Check required fields
  if (!cert.subject || !cert.subject.CN) {
    return { valid: false, error: 'Client certificate missing required subject information' };
  }
  
  return { valid: true };
}

/**
 * Validate API token format
 */
function validateToken(token) {
  if (!token) {
    return { valid: false, error: 'No token provided' };
  }
  
  // Basic token format validation
  if (typeof token !== 'string' || token.length < 32) {
    return { valid: false, error: 'Invalid token format' };
  }
  
  return { valid: true };
}

module.exports = {
  validateConfig,
  reportValidation,
  agentValidation,
  queryValidation,
  handleValidationErrors,
  sanitizeReport,
  validateClientCert,
  validateToken
};
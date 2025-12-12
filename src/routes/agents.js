const express = require('express');
const router = express.Router();
const { getDB } = require('../database/connection');
const { agentValidation, handleValidationErrors } = require('../utils/validation');
const logger = require('../utils/logger');

/**
 * Register or update an agent
 */
router.post('/register', agentValidation, handleValidationErrors, async (req, res) => {
  const db = getDB();
  
  try {
    const agentData = {
      agent_id: req.body.agent_id,
      hostname: req.body.hostname,
      os_info: JSON.stringify(req.body.os_info),
      version: req.body.version,
      status: 'active',
      last_seen: db.fn.now()
    };

    // Try to update existing agent, or insert new one
    const existing = await db('agents')
      .where('agent_id', req.body.agent_id)
      .first();

    if (existing) {
      await db('agents')
        .where('agent_id', req.body.agent_id)
        .update({
          hostname: agentData.hostname,
          os_info: agentData.os_info,
          version: agentData.version,
          status: agentData.status,
          last_seen: agentData.last_seen,
          updated_at: db.fn.now()
        });
    } else {
      await db('agents').insert({
        ...agentData,
        first_seen: db.fn.now()
      });
    }

    // Log audit event
    await db('audit_log').insert({
      action: existing ? 'agent_updated' : 'agent_registered',
      resource_type: 'agent',
      resource_id: req.body.agent_id,
      agent_id: req.body.agent_id,
      ip_address: req.ip,
      details: JSON.stringify({
        hostname: req.body.hostname,
        version: req.body.version
      })
    });

    logger.audit(existing ? 'agent_updated' : 'agent_registered', {
      agent_id: req.body.agent_id,
      hostname: req.body.hostname,
      version: req.body.version,
      ip: req.ip
    });

    res.json({
      success: true,
      message: existing ? 'Agent updated' : 'Agent registered',
      agent_id: req.body.agent_id
    });

  } catch (error) {
    logger.error('Failed to register agent:', error);
    res.status(500).json({
      error: 'Failed to register agent',
      message: error.message
    });
  }
});

/**
 * Start a scan on a specific agent (for GUI control)
 */
router.post('/:agentId/scan/start', async (req, res) => {
  const { agentId } = req.params;
  const { directories, operator, configuration } = req.body;
  
  try {
    logger.info(`=== Scan Start Request ===`);
    logger.info(`Agent ID: ${agentId}`);
    logger.info(`Operator: ${operator}`);
    logger.info(`Directories: ${JSON.stringify(directories)}`);
    logger.info(`Configuration: ${JSON.stringify(configuration)}`);
    
    // Broadcast scan start command via WebSocket
    const io = req.app.get('io');
    if (io) {
      const scanCommand = {
        action: 'start',
        directories,
        operator,
        configuration,
        timestamp: new Date().toISOString()
      };
      
      logger.info(`Emitting scan-command to agent-${agentId}:`, JSON.stringify(scanCommand));
      
      io.to(`agent-${agentId}`).emit('scan-command', scanCommand);
      
      // Notify GUI about scan start
      io.to('gui-updates').emit('agent-scan-started', {
        agentId,
        operator,
        directories,
        timestamp: new Date().toISOString()
      });
      
      logger.info(`Scan command sent successfully`);
    } else {
      logger.warn('Socket.IO instance not available');
    }
    
    res.json({
      success: true,
      message: 'Scan start command sent to agent',
      agentId,
      directories,
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    logger.error('Failed to start scan:', error);
    res.status(500).json({
      error: 'Failed to start scan',
      message: error.message
    });
  }
});

/**
 * Stop a scan on a specific agent
 */
router.post('/:agentId/scan/stop', async (req, res) => {
  const { agentId } = req.params;
  
  try {
    // Broadcast scan stop command via WebSocket
    const io = req.app.get('io');
    if (io) {
      io.to(`agent-${agentId}`).emit('scan-command', {
        action: 'stop',
        timestamp: new Date().toISOString()
      });
      
      // Notify GUI about scan stop
      io.to('gui-updates').emit('agent-scan-stopped', {
        agentId,
        timestamp: new Date().toISOString()
      });
    }
    
    res.json({
      success: true,
      message: 'Scan stop command sent to agent',
      agentId,
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    logger.error('Failed to stop scan:', error);
    res.status(500).json({
      error: 'Failed to stop scan',
      message: error.message
    });
  }
});

/**
 * Get scan status from a specific agent
 */
router.get('/:agentId/scan/status', async (req, res) => {
  const { agentId } = req.params;
  
  try {
    // Request status via WebSocket and wait for response
    const io = req.app.get('io');
    if (io) {
      io.to(`agent-${agentId}`).emit('scan-command', {
        action: 'status',
        timestamp: new Date().toISOString()
      });
    }
    
    // For now, return basic status - in real implementation, 
    // this would wait for agent response or check database
    res.json({
      success: true,
      agentId,
      status: 'unknown', // Would be updated by agent response
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    logger.error('Failed to get scan status:', error);
    res.status(500).json({
      error: 'Failed to get scan status',
      message: error.message
    });
  }
});

/**
 * Get available directories from agent
 */
router.get('/:agentId/directories', async (req, res) => {
  const { agentId } = req.params;
  
  try {
    const db = getDB();
    const agent = await db('agents')
      .where('agent_id', agentId)
      .first();

    if (!agent) {
      return res.status(404).json({
        success: false,
        error: 'Agent not found'
      });
    }

    // Parse OS info to determine platform
    const osInfo = JSON.parse(agent.os_info || '{}');
    const platform = osInfo.system || 'Unknown';
    
    // Return platform-appropriate directories
    let directories = [];
    
    if (platform.toLowerCase().includes('windows')) {
      // Windows directories - include all common drives and folders
      directories = [
        'C:\\',
        'C:\\Users',
        'C:\\ProgramData',
        'C:\\Program Files',
        'C:\\Program Files (x86)',
        'C:\\Windows',
        'C:\\Windows\\Temp',
        'C:\\inetpub',
        'C:\\xampp',
        'C:\\Apache',
        'C:\\nginx',
        'D:\\',
        'E:\\',
        'F:\\',
        'G:\\',
        'H:\\'
      ];
    } else {
      // Linux/Unix directories
      directories = [
        '/',
        '/home',
        '/root',
        '/var',
        '/var/www',
        '/var/log',
        '/etc',
        '/opt',
        '/tmp',
        '/usr',
        '/usr/local',
        '/srv',
        '/mnt',
        '/media'
      ];
    }

    res.json({
      success: true,
      agentId,
      platform,
      directories
    });

  } catch (error) {
    logger.error('Failed to get agent directories:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get directories',
      message: error.message
    });
  }
});

/**
 * Get all agents
 */
router.get('/', async (req, res) => {
  const db = getDB();
  
  try {
    const agents = await db('agents')
      .select('*')
      .orderBy('last_seen', 'desc');

    // Parse JSON fields and add status indicators
    const enrichedAgents = agents.map(agent => {
      const osInfo = JSON.parse(agent.os_info || '{}');
      return {
        ...agent,
        os_info: osInfo,
        platform: osInfo.system || 'Unknown', // Extract platform for easier access
        is_online: new Date() - new Date(agent.last_seen) < 5 * 60 * 1000, // 5 minutes
        last_seen_relative: getRelativeTime(agent.last_seen)
      };
    });

    res.json({
      agents: enrichedAgents
    });

  } catch (error) {
    logger.error('Failed to fetch agents:', error);
    res.status(500).json({
      error: 'Failed to fetch agents',
      message: error.message
    });
  }
});

/**
 * Get specific agent details
 */
router.get('/:agentId', async (req, res) => {
  const db = getDB();
  
  try {
    const agent = await db('agents')
      .where('agent_id', req.params.agentId)
      .first();

    if (!agent) {
      return res.status(404).json({
        error: 'Agent not found'
      });
    }

    // Get recent reports from this agent
    const recentReports = await db('reports')
      .where('agent_id', req.params.agentId)
      .select('report_id', 'operator', 'scan_date', 'total_files_scanned', 'total_findings', 'status')
      .orderBy('scan_date', 'desc')
      .limit(10);

    const osInfo = JSON.parse(agent.os_info || '{}');
    
    res.json({
      ...agent,
      os_info: osInfo,
      platform: osInfo.system || 'Unknown', // Extract platform for easier access
      is_online: new Date() - new Date(agent.last_seen) < 5 * 60 * 1000,
      recent_reports: recentReports
    });

  } catch (error) {
    logger.error('Failed to fetch agent:', error);
    res.status(500).json({
      error: 'Failed to fetch agent',
      message: error.message
    });
  }
});

/**
 * Update agent status
 */
router.patch('/:agentId/status', async (req, res) => {
  const db = getDB();
  const { status } = req.body;
  
  const validStatuses = ['active', 'inactive', 'suspended'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({
      error: 'Invalid status',
      valid_statuses: validStatuses
    });
  }

  try {
    const updated = await db('agents')
      .where('agent_id', req.params.agentId)
      .update({
        status,
        updated_at: db.fn.now()
      });

    if (updated === 0) {
      return res.status(404).json({
        error: 'Agent not found'
      });
    }

    // Log audit event
    await db('audit_log').insert({
      action: 'agent_status_updated',
      resource_type: 'agent',
      resource_id: req.params.agentId,
      agent_id: req.params.agentId,
      ip_address: req.ip,
      details: JSON.stringify({ new_status: status })
    });

    res.json({
      success: true,
      message: 'Agent status updated'
    });

  } catch (error) {
    logger.error('Failed to update agent status:', error);
    res.status(500).json({
      error: 'Failed to update agent status',
      message: error.message
    });
  }
});

/**
 * Send heartbeat (update last_seen)
 */
router.post('/:agentId/heartbeat', async (req, res) => {
  const db = getDB();
  
  try {
    const updated = await db('agents')
      .where('agent_id', req.params.agentId)
      .update({
        last_seen: db.fn.now(),
        status: 'active'
      });

    if (updated === 0) {
      return res.status(404).json({
        error: 'Agent not found'
      });
    }

    res.json({
      success: true,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    logger.error('Failed to update heartbeat:', error);
    res.status(500).json({
      error: 'Failed to update heartbeat',
      message: error.message
    });
  }
});

/**
 * Delete an agent
 */
router.delete('/:agentId', async (req, res) => {
  const db = getDB();
  const { agentId } = req.params;
  
  try {
    // Check if agent exists
    const agent = await db('agents')
      .where('agent_id', agentId)
      .first();

    if (!agent) {
      return res.status(404).json({
        error: 'Agent not found',
        agent_id: agentId
      });
    }

    // Disconnect agent via WebSocket if online
    const io = req.app.get('io');
    if (io) {
      io.to(`agent-${agentId}`).emit('disconnect-command', {
        reason: 'Agent deleted from system',
        timestamp: new Date().toISOString()
      });
    }

    // Delete related records first (to handle foreign key constraints)
    // Delete reports associated with this agent
    await db('reports')
      .where('agent_id', agentId)
      .delete();

    // Delete API tokens associated with this agent
    await db('api_tokens')
      .where('agent_id', agentId)
      .delete();

    // Delete agent from database
    await db('agents')
      .where('agent_id', agentId)
      .delete();

    // Log audit event
    await db('audit_log').insert({
      action: 'agent_deleted',
      resource_type: 'agent',
      resource_id: agentId,
      agent_id: agentId,
      ip_address: req.ip,
      details: JSON.stringify({
        hostname: agent.hostname,
        deleted_at: new Date().toISOString()
      })
    });

    logger.audit('agent_deleted', {
      agent_id: agentId,
      hostname: agent.hostname,
      ip: req.ip
    });

    res.json({
      success: true,
      message: 'Agent deleted successfully',
      agent_id: agentId
    });

  } catch (error) {
    logger.error('Failed to delete agent:', error);
    res.status(500).json({
      error: 'Failed to delete agent',
      message: error.message
    });
  }
});

/**
 * Helper function to get relative time
 */
function getRelativeTime(date) {
  const now = new Date();
  const diffMs = now - new Date(date);
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins} minute${diffMins > 1 ? 's' : ''} ago`;
  if (diffHours < 24) return `${diffHours} hour${diffHours > 1 ? 's' : ''} ago`;
  return `${diffDays} day${diffDays > 1 ? 's' : ''} ago`;
}

module.exports = router;
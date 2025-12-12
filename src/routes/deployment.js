const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs').promises;
const logger = require('../utils/logger');

// Path to agent installers
const INSTALLERS_PATH = path.join(__dirname, '../../../pci-compliance-agent/installers');

/**
 * Get list of available agent installers
 */
router.get('/', async (req, res) => {
  try {
    // Check if installers directory exists
    try {
      await fs.access(INSTALLERS_PATH);
    } catch (error) {
      return res.json({
        success: true,
        data: [],
        message: 'No installers available. Run build_agent.py to create installers.'
      });
    }

    // Read metadata file if it exists
    const metadataPath = path.join(INSTALLERS_PATH, 'metadata.json');
    let metadata = null;
    
    try {
      const metadataContent = await fs.readFile(metadataPath, 'utf8');
      metadata = JSON.parse(metadataContent);
    } catch (error) {
      logger.warn('No metadata file found for installers');
    }

    // List all installer files
    const files = await fs.readdir(INSTALLERS_PATH);
    const installers = [];

    for (const file of files) {
      if (file.match(/\.(zip|tar\.gz|rpm|deb|exe)$/)) {
        const filePath = path.join(INSTALLERS_PATH, file);
        const stats = await fs.stat(filePath);
        
        // Determine platform from filename
        let platform = 'unknown';
        if (file.includes('windows')) platform = 'windows';
        else if (file.includes('linux')) platform = 'linux';
        else if (file.includes('macos')) platform = 'macos';
        
        installers.push({
          filename: file,
          platform,
          size: stats.size,
          sizeFormatted: formatBytes(stats.size),
          created: stats.mtime,
          downloadUrl: `/api/deployment/download/${file}`
        });
      }
    }

    res.json({
      success: true,
      data: {
        installers,
        metadata,
        totalCount: installers.length
      }
    });

  } catch (error) {
    logger.error('Failed to list installers:', error);
    res.status(500).json({
      error: 'Failed to list installers',
      message: error.message
    });
  }
});

/**
 * Download a specific installer
 */
router.get('/download/:filename', async (req, res) => {
  try {
    const { filename } = req.params;
    
    // Sanitize filename to prevent directory traversal
    const safeFilename = path.basename(filename);
    const filePath = path.join(INSTALLERS_PATH, safeFilename);

    // Check if file exists
    try {
      await fs.access(filePath);
    } catch (error) {
      return res.status(404).json({
        error: 'Installer not found',
        filename: safeFilename
      });
    }

    // Get file stats
    const stats = await fs.stat(filePath);

    // Set appropriate headers
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Content-Length', stats.size);

    // Log download
    logger.info('Agent installer downloaded', {
      filename: safeFilename,
      size: stats.size,
      ip: req.ip,
      userAgent: req.get('user-agent')
    });

    // Stream the file
    const fileStream = require('fs').createReadStream(filePath);
    fileStream.pipe(res);

  } catch (error) {
    logger.error('Failed to download installer:', error);
    res.status(500).json({
      error: 'Failed to download installer',
      message: error.message
    });
  }
});

/**
 * Auto-download installer for client's platform
 */
router.get('/download-auto', async (req, res) => {
  try {
    const userAgent = req.get('user-agent') || '';
    
    // Detect client platform from User-Agent
    let clientPlatform = 'unknown';
    if (userAgent.includes('Windows') || userAgent.includes('Win')) {
      clientPlatform = 'windows';
    } else if (userAgent.includes('Linux') || userAgent.includes('X11')) {
      clientPlatform = 'linux';
    } else if (userAgent.includes('Mac')) {
      clientPlatform = 'macos';
    }

    logger.info('Auto-download requested', {
      userAgent,
      detectedPlatform: clientPlatform,
      ip: req.ip
    });

    // Get list of installers
    const files = await fs.readdir(INSTALLERS_PATH);
    
    // Find matching installer for the platform
    let selectedFile = null;
    
    if (clientPlatform === 'windows') {
      // Prefer .zip for Windows
      selectedFile = files.find(f => f.includes('windows') && f.endsWith('.zip'));
    } else if (clientPlatform === 'linux') {
      // Prefer .rpm, then .tar.gz for Linux
      selectedFile = files.find(f => f.includes('linux') && f.endsWith('.rpm'));
      if (!selectedFile) {
        selectedFile = files.find(f => f.includes('linux') && f.endsWith('.tar.gz'));
      }
    } else if (clientPlatform === 'macos') {
      selectedFile = files.find(f => f.includes('macos'));
    }

    if (!selectedFile) {
      // If no exact match, try to find any installer
      const anyInstaller = files.find(f => f.match(/\.(zip|tar\.gz|rpm|deb)$/));
      
      if (anyInstaller) {
        logger.warn('No installer found for detected platform, using available installer', {
          detectedPlatform: clientPlatform,
          selectedFile: anyInstaller
        });
        return res.redirect(`/api/deployment/download/${anyInstaller}`);
      }
      
      return res.status(404).json({
        error: 'No installer found for your platform',
        detectedPlatform: clientPlatform,
        message: clientPlatform === 'linux' 
          ? 'Linux packages require Docker Desktop to be running on the server. Please start Docker and rebuild, or download the Windows installer and build Linux packages locally.'
          : 'No suitable installer available for your platform.',
        availableInstallers: files.filter(f => f.match(/\.(zip|tar\.gz|rpm|deb)$/))
      });
    }

    // Redirect to the specific download
    res.redirect(`/api/deployment/download/${selectedFile}`);

  } catch (error) {
    logger.error('Auto-download failed:', error);
    res.status(500).json({
      error: 'Auto-download failed',
      message: error.message
    });
  }
});


/**
 * Get deployment instructions for a platform
 */
router.get('/instructions/:platform', (req, res) => {
  const { platform } = req.params;
  
  const instructions = {
    windows: {
      title: 'Windows Installation',
      steps: [
        'Download the Windows installer (.zip file)',
        'Extract the ZIP file to a temporary location',
        'Run install.bat as Administrator',
        'Edit the configuration file at C:\\Program Files\\PCI-Compliance-Agent\\config.yaml',
        'Update the server_url to point to this server',
        'Start the agent: pci-agent.exe --websocket-mode --server-url http://YOUR_SERVER:3001'
      ],
      autoStart: {
        title: 'To run as a Windows Service',
        steps: [
          'Open Command Prompt as Administrator',
          'Run: sc create PCIAgent binPath= "C:\\Program Files\\PCI-Compliance-Agent\\pci-agent.exe --websocket-mode --server-url http://YOUR_SERVER:3001"',
          'Run: sc start PCIAgent'
        ]
      }
    },
    linux: {
      title: 'Linux Installation',
      steps: [
        'Download the Linux installer (.tar.gz file)',
        'Extract: tar -xzf pci-compliance-agent-*-linux-x64.tar.gz',
        'Navigate to extracted directory',
        'Run: sudo ./install.sh',
        'Edit configuration: sudo nano /etc/pci-compliance-agent/config.yaml',
        'Update the server_url to point to this server',
        'Start the agent: pci-agent --websocket-mode --server-url http://YOUR_SERVER:3001'
      ],
      autoStart: {
        title: 'To run as a Systemd Service',
        steps: [
          'Edit service file: sudo nano /etc/systemd/system/pci-agent.service',
          'Update the ExecStart line with your server URL',
          'Enable service: sudo systemctl enable pci-agent',
          'Start service: sudo systemctl start pci-agent',
          'Check status: sudo systemctl status pci-agent'
        ]
      }
    }
  };

  const platformInstructions = instructions[platform.toLowerCase()];
  
  if (!platformInstructions) {
    return res.status(404).json({
      error: 'Platform not supported',
      platform,
      supportedPlatforms: Object.keys(instructions)
    });
  }

  res.json({
    success: true,
    data: platformInstructions
  });
});

/**
 * Trigger a rebuild of agent installers (admin only)
 */
router.post('/build', async (req, res) => {
  try {
    const agentPath = path.join(__dirname, '../../../pci-compliance-agent');
    const buildScript = path.join(agentPath, 'build_agent.py');

    // Check if build script exists
    try {
      await fs.access(buildScript);
    } catch (error) {
      return res.status(404).json({
        error: 'Build script not found',
        path: buildScript
      });
    }

    logger.info('Starting agent build process...');

    // Get Socket.IO instance for notifications
    const io = req.app.get('io');

    // Notify GUI that build started
    if (io) {
      io.to('gui-updates').emit('build-status', {
        status: 'started',
        message: 'Build process started...',
        timestamp: new Date().toISOString()
      });
    }

    // Return immediately - build will run in background
    res.json({
      success: true,
      message: 'Build process started. You will be notified when it completes.',
      timestamp: new Date().toISOString()
    });

    // Execute build script asynchronously
    const { spawn } = require('child_process');
    
    // Determine which build script to use
    // Use cross-platform builder if available, otherwise fall back to platform-specific
    const crossPlatformScript = path.join(agentPath, 'build_cross_platform.py');
    const regularBuildScript = path.join(agentPath, 'build_agent.py');
    
    let scriptToUse = regularBuildScript;
    let buildArgs = ['-u'];
    
    try {
      await fs.access(crossPlatformScript);
      scriptToUse = crossPlatformScript;
      buildArgs.push(crossPlatformScript, '--skip-confirm');
      logger.info('Using cross-platform build script for Windows + Linux (RPM) builds');
    } catch {
      buildArgs.push(regularBuildScript);
      logger.info('Using platform-specific build script');
    }
    
    // Use python3 on Linux/Mac, python on Windows
    const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
    
    const buildProcess = spawn(pythonCmd, buildArgs, {
      cwd: agentPath,
      stdio: 'pipe',
      shell: true
    });

    let output = '';
    let errorOutput = '';

    buildProcess.stdout.on('data', (data) => {
      const text = data.toString();
      output += text;
      logger.info(`Build: ${text.trim()}`);
      
      // Send progress updates via WebSocket
      if (io) {
        io.to('gui-updates').emit('build-status', {
          status: 'in-progress',
          message: text.trim(),
          timestamp: new Date().toISOString()
        });
      }
    });

    buildProcess.stderr.on('data', (data) => {
      const text = data.toString();
      errorOutput += text;
      logger.error(`Build error: ${text.trim()}`);
      
      // Send error updates via WebSocket
      if (io) {
        io.to('gui-updates').emit('build-status', {
          status: 'error',
          message: text.trim(),
          timestamp: new Date().toISOString()
        });
      }
    });

    buildProcess.on('error', (error) => {
      logger.error('Build process error:', error);
      if (io) {
        io.to('gui-updates').emit('build-status', {
          status: 'failed',
          message: `Build process error: ${error.message}`,
          error: error.message,
          timestamp: new Date().toISOString()
        });
      }
    });

    buildProcess.on('close', (code) => {
      if (code === 0) {
        logger.info('Agent build completed successfully');
        if (io) {
          io.to('gui-updates').emit('build-status', {
            status: 'completed',
            message: 'Agent build completed successfully!',
            output,
            timestamp: new Date().toISOString()
          });
        }
      } else {
        logger.error('Agent build failed', { code, errorOutput });
        if (io) {
          io.to('gui-updates').emit('build-status', {
            status: 'failed',
            message: 'Agent build failed',
            code,
            output,
            errorOutput,
            timestamp: new Date().toISOString()
          });
        }
      }
    });

  } catch (error) {
    logger.error('Failed to start build:', error);
    res.status(500).json({
      error: 'Failed to start build',
      message: error.message
    });
  }
});

/**
 * Delete an installer file
 */
router.delete('/installer/:filename', async (req, res) => {
  try {
    const { filename } = req.params;
    
    // Sanitize filename to prevent directory traversal
    const safeFilename = path.basename(filename);
    const filePath = path.join(INSTALLERS_PATH, safeFilename);

    // Check if file exists
    try {
      await fs.access(filePath);
    } catch (error) {
      return res.status(404).json({
        error: 'Installer not found',
        filename: safeFilename
      });
    }

    // Delete the file
    await fs.unlink(filePath);

    // Log the deletion
    logger.info('Installer deleted', {
      filename: safeFilename,
      ip: req.ip,
      userAgent: req.get('user-agent')
    });

    res.json({
      success: true,
      message: 'Installer deleted successfully',
      filename: safeFilename
    });

  } catch (error) {
    logger.error('Failed to delete installer:', error);
    res.status(500).json({
      error: 'Failed to delete installer',
      message: error.message
    });
  }
});

/**
 * Get deployment statistics
 */
router.get('/stats', async (req, res) => {
  try {
    const { getDB } = require('../database/connection');
    const db = getDB();

    // Count agents by platform
    const agents = await db('agents')
      .select('os_info', 'version', 'status')
      .orderBy('last_seen', 'desc');

    const stats = {
      totalAgents: agents.length,
      activeAgents: agents.filter(a => a.status === 'active').length,
      byPlatform: {},
      byVersion: {}
    };

    agents.forEach(agent => {
      try {
        const osInfo = JSON.parse(agent.os_info || '{}');
        const platform = osInfo.system || 'unknown';
        
        stats.byPlatform[platform] = (stats.byPlatform[platform] || 0) + 1;
        stats.byVersion[agent.version || 'unknown'] = (stats.byVersion[agent.version || 'unknown'] || 0) + 1;
      } catch (e) {
        // Skip invalid JSON
      }
    });

    res.json({
      success: true,
      data: stats
    });

  } catch (error) {
    logger.error('Failed to get deployment stats:', error);
    res.status(500).json({
      error: 'Failed to get deployment stats',
      message: error.message
    });
  }
});

// Helper function to format bytes
function formatBytes(bytes, decimals = 2) {
  if (bytes === 0) return '0 Bytes';

  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];

  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

module.exports = router;
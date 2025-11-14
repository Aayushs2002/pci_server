const express = require('express');
const router = express.Router();
const { getDB } = require('../database/connection');
const logger = require('../utils/logger');

/**
 * Get dashboard metrics
 */
router.get('/metrics', async (req, res) => {
  const db = getDB();
  
  try {
    // Get basic metrics
    const totalReports = await db('reports').count('* as count').first();
    const todayReports = await db('reports')
      .whereRaw('DATE(created_at) = DATE(?)', [new Date()])
      .count('* as count')
      .first();
    
    const totalFindings = await db('reports')
      .sum('total_findings as sum')
      .first();
    
    const activeAgents = await db('agents')
      .where('status', 'active')
      .count('* as count')
      .first();

    // Get recent activity
    const recentReports = await db('reports')
      .select('report_id', 'agent_id', 'operator', 'total_findings', 'created_at')
      .orderBy('created_at', 'desc')
      .limit(10);

    // Get findings by card type (simplified)
    const findingsData = await db('reports')
      .select('total_findings', 'created_at')
      .where('total_findings', '>', 0)
      .orderBy('created_at', 'desc')
      .limit(30);

    res.json({
      metrics: {
        total_reports: totalReports.count || 0,
        today_reports: todayReports.count || 0,
        total_findings: totalFindings.sum || 0,
        active_agents: activeAgents.count || 0
      },
      recent_activity: recentReports,
      findings_trend: findingsData
    });

  } catch (error) {
    logger.error('Failed to fetch dashboard metrics:', error);
    res.status(500).json({
      error: 'Failed to fetch metrics',
      message: error.message
    });
  }
});

/**
 * Get compliance summary
 */
router.get('/compliance', async (req, res) => {
  const db = getDB();
  
  try {
    // Calculate compliance score based on findings
    const recentReports = await db('reports')
      .whereRaw('created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)')
      .select('total_findings', 'total_files_scanned');

    let totalFiles = 0;
    let totalFindings = 0;
    
    recentReports.forEach(report => {
      totalFiles += report.total_files_scanned;
      totalFindings += report.total_findings;
    });

    const complianceScore = totalFiles > 0 ? 
      Math.max(0, 100 - ((totalFindings / totalFiles) * 100)) : 100;

    // Get agent compliance status
    const agentStatus = await db('agents')
      .leftJoin('reports', 'agents.agent_id', 'reports.agent_id')
      .select('agents.agent_id', 'agents.hostname', 'agents.status', 'agents.last_seen')
      .groupBy('agents.agent_id', 'agents.hostname', 'agents.status', 'agents.last_seen');

    res.json({
      compliance_score: Math.round(complianceScore),
      total_files_scanned: totalFiles,
      total_findings: totalFindings,
      agent_status: agentStatus,
      recommendations: [
        'Schedule regular PCI compliance scans',
        'Review and remediate identified findings',
        'Implement data encryption for sensitive files',
        'Establish incident response procedures'
      ]
    });

  } catch (error) {
    logger.error('Failed to fetch compliance data:', error);
    res.status(500).json({
      error: 'Failed to fetch compliance data',
      message: error.message
    });
  }
});

module.exports = router;
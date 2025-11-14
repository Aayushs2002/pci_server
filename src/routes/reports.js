const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const { reportValidation, handleValidationErrors, sanitizeReport } = require('../utils/validation');
const { getDB } = require('../database/connection');

/**
 * Submit a new PCI compliance report
 */
router.post('/', reportValidation, handleValidationErrors, async (req, res) => {
  const db = getDB();
  const reportId = uuidv4();
  
  try {
    const reportData = {
      report_id: reportId,
      agent_id: req.body.agent_id,
      operator: req.body.operator,
      scan_date: req.body.scan_date,
      directories_scanned: JSON.stringify(req.body.directories_scanned),
      total_files_scanned: req.body.total_files_scanned,
      total_findings: req.body.findings ? req.body.findings.length : 0,
      findings: JSON.stringify(req.body.findings || []),
      scan_configuration: JSON.stringify(req.body.scan_configuration),
      scan_summary: JSON.stringify(req.body.scan_summary || {}),
      status: 'received'
    };

    // Insert report
    await db('reports').insert(reportData);

    // Log audit event
    await db('audit_log').insert({
      action: 'report_submitted',
      resource_type: 'report',
      resource_id: reportId,
      agent_id: req.body.agent_id,
      operator: req.body.operator,
      ip_address: req.ip,
      details: JSON.stringify({
        files_scanned: req.body.total_files_scanned,
        findings_count: reportData.total_findings
      })
    });

    logger.audit('report_submitted', {
      report_id: reportId,
      agent_id: req.body.agent_id,
      operator: req.body.operator,
      files_scanned: req.body.total_files_scanned,
      findings: reportData.total_findings,
      ip: req.ip
    });

    res.status(201).json({
      success: true,
      report_id: reportId,
      message: 'Report submitted successfully'
    });

  } catch (error) {
    logger.error('Failed to submit report:', error);
    res.status(500).json({
      error: 'Failed to submit report',
      message: error.message
    });
  }
});

/**
 * Get reports with pagination and filtering
 */
router.get('/', async (req, res) => {
  const db = getDB();
  
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const offset = (page - 1) * limit;

    let query = db('reports')
      .select('*')
      .orderBy('created_at', 'desc')
      .limit(limit)
      .offset(offset);

    // Apply filters
    if (req.query.agent_id) {
      query = query.where('agent_id', req.query.agent_id);
    }

    if (req.query.status) {
      query = query.where('status', req.query.status);
    }

    if (req.query.start_date && req.query.end_date) {
      query = query.whereBetween('scan_date', [req.query.start_date, req.query.end_date]);
    }

    const reports = await query;
    const total = await db('reports').count('* as count').first();

    // Sanitize reports before sending
    const sanitizedReports = reports.map(report => ({
      ...report,
      findings: JSON.parse(report.findings || '[]'),
      directories_scanned: JSON.parse(report.directories_scanned || '[]'),
      scan_configuration: JSON.parse(report.scan_configuration || '{}'),
      scan_summary: JSON.parse(report.scan_summary || '{}')
    })).map(sanitizeReport);

    res.json({
      reports: sanitizedReports,
      pagination: {
        page,
        limit,
        total: total.count,
        pages: Math.ceil(total.count / limit)
      }
    });

  } catch (error) {
    logger.error('Failed to fetch reports:', error);
    res.status(500).json({
      error: 'Failed to fetch reports',
      message: error.message
    });
  }
});

/**
 * Get a specific report by ID
 */
router.get('/:reportId', async (req, res) => {
  const db = getDB();
  
  try {
    const report = await db('reports')
      .where('report_id', req.params.reportId)
      .first();

    if (!report) {
      return res.status(404).json({
        error: 'Report not found'
      });
    }

    // Parse JSON fields
    const fullReport = {
      ...report,
      findings: JSON.parse(report.findings || '[]'),
      directories_scanned: JSON.parse(report.directories_scanned || '[]'),
      scan_configuration: JSON.parse(report.scan_configuration || '{}'),
      scan_summary: JSON.parse(report.scan_summary || '{}')
    };

    // Sanitize before sending
    const sanitizedReport = sanitizeReport(fullReport);

    // Log access
    await db('audit_log').insert({
      action: 'report_accessed',
      resource_type: 'report',
      resource_id: req.params.reportId,
      agent_id: report.agent_id,
      ip_address: req.ip
    });

    res.json(sanitizedReport);

  } catch (error) {
    logger.error('Failed to fetch report:', error);
    res.status(500).json({
      error: 'Failed to fetch report',
      message: error.message
    });
  }
});

/**
 * Update report status
 */
router.patch('/:reportId/status', async (req, res) => {
  const db = getDB();
  const { status } = req.body;
  
  const validStatuses = ['received', 'processing', 'reviewed', 'archived'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({
      error: 'Invalid status',
      valid_statuses: validStatuses
    });
  }

  try {
    const updated = await db('reports')
      .where('report_id', req.params.reportId)
      .update({
        status,
        updated_at: db.fn.now()
      });

    if (updated === 0) {
      return res.status(404).json({
        error: 'Report not found'
      });
    }

    // Log audit event
    await db('audit_log').insert({
      action: 'report_status_updated',
      resource_type: 'report',
      resource_id: req.params.reportId,
      ip_address: req.ip,
      details: JSON.stringify({ new_status: status })
    });

    res.json({
      success: true,
      message: 'Report status updated'
    });

  } catch (error) {
    logger.error('Failed to update report status:', error);
    res.status(500).json({
      error: 'Failed to update report status',
      message: error.message
    });
  }
});

/**
 * Delete a report (soft delete by changing status)
 */
router.delete('/:reportId', async (req, res) => {
  const db = getDB();
  
  try {
    const updated = await db('reports')
      .where('report_id', req.params.reportId)
      .update({
        status: 'deleted',
        updated_at: db.fn.now()
      });

    if (updated === 0) {
      return res.status(404).json({
        error: 'Report not found'
      });
    }

    // Log audit event
    await db('audit_log').insert({
      action: 'report_deleted',
      resource_type: 'report',
      resource_id: req.params.reportId,
      ip_address: req.ip
    });

    res.json({
      success: true,
      message: 'Report deleted'
    });

  } catch (error) {
    logger.error('Failed to delete report:', error);
    res.status(500).json({
      error: 'Failed to delete report',
      message: error.message
    });
  }
});

module.exports = router;
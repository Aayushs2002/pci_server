/**
 * Initial database schema for PCI Compliance Server
 */

exports.up = function(knex) {
  return Promise.all([
    // Agents table
    knex.schema.createTable('agents', table => {
      table.string('agent_id').primary();
      table.string('hostname').notNullable();
      table.json('os_info').notNullable();
      table.string('version').notNullable();
      table.string('status').defaultTo('active');
      table.timestamp('first_seen').defaultTo(knex.fn.now());
      table.timestamp('last_seen').defaultTo(knex.fn.now());
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.timestamp('updated_at').defaultTo(knex.fn.now());
    }),

    // Reports table
    knex.schema.createTable('reports', table => {
      table.increments('id').primary();
      table.string('report_id').unique().notNullable();
      table.string('agent_id').notNullable();
      table.string('operator').notNullable();
      table.timestamp('scan_date').notNullable();
      table.json('directories_scanned').notNullable();
      table.integer('total_files_scanned').notNullable();
      table.integer('total_findings').defaultTo(0);
      table.json('findings').notNullable();
      table.json('scan_configuration').notNullable();
      table.json('scan_summary').notNullable();
      table.string('status').defaultTo('received');
      table.timestamp('created_at').defaultTo(knex.fn.now());
      table.timestamp('updated_at').defaultTo(knex.fn.now());
      
      table.foreign('agent_id').references('agents.agent_id');
      table.index(['agent_id', 'scan_date']);
      table.index(['status']);
      table.index(['created_at']);
    }),

    // Audit log table
    knex.schema.createTable('audit_log', table => {
      table.increments('id').primary();
      table.string('action').notNullable();
      table.string('resource_type');
      table.string('resource_id');
      table.string('agent_id');
      table.string('operator');
      table.string('ip_address');
      table.json('details');
      table.timestamp('timestamp').defaultTo(knex.fn.now());
      
      table.index(['action']);
      table.index(['agent_id']);
      table.index(['timestamp']);
    }),

    // API tokens table
    knex.schema.createTable('api_tokens', table => {
      table.increments('id').primary();
      table.string('token_hash').unique().notNullable();
      table.string('name').notNullable();
      table.string('agent_id');
      table.json('permissions').notNullable();
      table.boolean('active').defaultTo(true);
      table.timestamp('expires_at').nullable();
      table.timestamp('last_used').nullable();
      table.timestamp('created_at').defaultTo(knex.fn.now());
      
      table.foreign('agent_id').references('agents.agent_id');
      table.index(['token_hash']);
      table.index(['active']);
    }),

    // Compliance metrics table
    knex.schema.createTable('compliance_metrics', table => {
      table.increments('id').primary();
      table.date('date').notNullable();
      table.integer('total_scans').defaultTo(0);
      table.integer('total_files_scanned').defaultTo(0);
      table.integer('total_findings').defaultTo(0);
      table.integer('active_agents').defaultTo(0);
      table.json('metrics_data');
      table.timestamp('created_at').defaultTo(knex.fn.now());
      
      table.unique(['date']);
      table.index(['date']);
    })
  ]);
};

exports.down = function(knex) {
  return Promise.all([
    knex.schema.dropTableIfExists('compliance_metrics'),
    knex.schema.dropTableIfExists('api_tokens'),
    knex.schema.dropTableIfExists('audit_log'),
    knex.schema.dropTableIfExists('reports'),
    knex.schema.dropTableIfExists('agents')
  ]);
};
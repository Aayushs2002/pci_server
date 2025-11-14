/**
 * Create users table for authentication
 */

exports.up = function(knex) {
  return knex.schema.createTable('users', table => {
    table.increments('id').primary();
    table.string('username').unique().notNullable();
    table.string('email').unique().notNullable();
    table.string('password_hash').notNullable();
    table.string('full_name');
    table.string('role').defaultTo('user'); // user, admin, auditor
    table.boolean('active').defaultTo(true);
    table.timestamp('last_login').nullable();
    table.string('last_login_ip').nullable();
    table.integer('failed_login_attempts').defaultTo(0);
    table.timestamp('locked_until').nullable();
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
    
    table.index(['username']);
    table.index(['email']);
    table.index(['active']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTableIfExists('users');
};

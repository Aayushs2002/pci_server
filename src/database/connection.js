const knex = require('knex');
const path = require('path');
const fs = require('fs');

let db = null;

/**
 * Initialize database connection
 */
async function initialize(config) {
  let client;
  if (config.type === 'postgresql') {
    client = 'pg';
  } else if (config.type === 'mysql') {
    client = 'mysql2';
  } else {
    client = 'sqlite3';
  }

  const knexConfig = {
    client: client,
    connection: {},
    useNullAsDefault: true,
    migrations: {
      directory: path.join(__dirname, 'migrations')
    },
    seeds: {
      directory: path.join(__dirname, 'seeds')
    }
  };

  if (config.type === 'postgresql') {
    knexConfig.connection = {
      host: config.host,
      port: config.port || 5432,
      user: config.user,
      password: config.password,
      database: config.name,
      ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false
    };
  } else if (config.type === 'mysql') {
    knexConfig.connection = {
      host: config.host,
      port: config.port || 3306,
      user: config.user,
      password: config.password,
      database: config.name,
      charset: 'utf8mb4'
    };
  } else {
    // SQLite configuration
    const dbDir = path.dirname(config.path);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    
    knexConfig.connection = {
      filename: config.path
    };
  }

  db = knex(knexConfig);

  // Test connection
  try {
    await db.raw('SELECT 1');
    console.log('Database connection established');
  } catch (error) {
    console.error('Database connection failed:', error);
    throw error;
  }

  // Run migrations
  try {
    await db.migrate.latest();
    console.log('Database migrations completed');
  } catch (error) {
    console.error('Database migration failed:', error);
    throw error;
  }

  return db;
}

/**
 * Get database instance
 */
function getDB() {
  if (!db) {
    throw new Error('Database not initialized');
  }
  return db;
}

/**
 * Close database connection
 */
async function close() {
  if (db) {
    await db.destroy();
    db = null;
  }
}

module.exports = {
  initialize,
  getDB,
  close
};
/**
 * Seed default admin user
 */
const bcrypt = require('bcryptjs');

exports.seed = async function(knex) {
  // Delete existing entries
  await knex('users').del();
  
  // Create default admin user
  const passwordHash = await bcrypt.hash('admin123', 10);
  
  await knex('users').insert([
    {
      username: 'admin',
      email: 'admin@pci-compliance.local',
      password_hash: passwordHash,
      full_name: 'System Administrator',
      role: 'admin',
      active: true,
      created_at: new Date(),
      updated_at: new Date()
    },
    {
      username: 'auditor',
      email: 'auditor@pci-compliance.local',
      password_hash: await bcrypt.hash('auditor123', 10),
      full_name: 'Security Auditor',
      role: 'auditor',
      active: true,
      created_at: new Date(),
      updated_at: new Date()
    }
  ]);
};

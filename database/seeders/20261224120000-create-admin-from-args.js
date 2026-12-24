'use strict';

const bcrypt = require('bcrypt');

function getOption(name, envName) {
  const args = process.argv.slice(2);
  const prefix = `--${name}=`;
  const inlineArg = args.find(arg => arg.startsWith(prefix));
  if (inlineArg) return inlineArg.slice(prefix.length);

  const optionIndex = args.lastIndexOf(`--${name}`);
  if (optionIndex !== -1 && args[optionIndex + 1] && !args[optionIndex + 1].startsWith('--')) {
    return args[optionIndex + 1];
  }

  return process.env[envName];
}

function getAdminEmail() {
  const email = getOption('admin-email', 'ADMIN_EMAIL');
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw new Error('Provide a valid --admin-email (or ADMIN_EMAIL environment variable).');
  }
  return email.trim().toLowerCase();
}

function getAdminPassword() {
  const password = getOption('admin-password', 'ADMIN_PASSWORD');
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('Admin password must be at least 8 characters.');
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('Admin password cannot exceed 72 UTF-8 bytes.');
  }
  return password;
}

module.exports = {
  async up(queryInterface) {
    const email = getAdminEmail();
    const password = getAdminPassword();
    const [existingAdmins] = await queryInterface.sequelize.query(
      'SELECT id FROM admins WHERE email = ? LIMIT 1',
      { replacements: [email] }
    );

    if (existingAdmins.length > 0) {
      throw new Error(`Admin account already exists for ${email}. No changes made.`);
    }

    const now = new Date();
    await queryInterface.bulkInsert('admins', [{
      email,
      password: await bcrypt.hash(password, 12),
      createdAt: now,
      updatedAt: now
    }]);

    console.log(`Admin account created for ${email}. Password was not logged.`);
  },

  async down(queryInterface) {
    const email = getAdminEmail();
    await queryInterface.bulkDelete('admins', { email });
    console.log(`Admin account removed for ${email}.`);
  }
};

const bcrypt = require('bcrypt');
const { admins } = require('../../database/models');

const MIN_PASSWORD_LENGTH = 8;

async function changePasswordController(req, res, next) {
  try {
    const { newPassword, confirmPassword } = req.body || {};

    if (typeof newPassword !== 'string' || typeof confirmPassword !== 'string') {
      return res.status(400).json({ success: false, message: 'Enter and confirm the new password.' });
    }

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ success: false, message: `New password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'New password and confirmation do not match.' });
    }

    const admin = await admins.findByPk(req.user.id);
    if (!admin) {
      return res.status(401).json({ success: false, message: 'Admin account not found.' });
    }

    admin.password = await bcrypt.hash(newPassword, 12);
    await admin.save();

    return res.json({ success: true, message: 'Password changed successfully.' });
  } catch (error) {
    next(error);
  }
}

module.exports = changePasswordController;

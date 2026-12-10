const fs = require('fs');
const path = require('path');
const { config } = require('../config/env');
const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const { cleanHeader } = require('../utils/validators');
const userModel = require('../models/userModel');
const settingsModel = require('../models/settingsModel');
const accountModel = require('../models/accountModel');

function profilePayload(userId) {
  const user = userModel.findById(userId);
  return {
    user: userModel.toPublic(user),
    settings: settingsModel.get(userId),
    email_accounts: accountModel.list(userId).map(accountModel.toPublic),
    system_smtp_configured: config.smtp.configured,
  };
}

const get = (req, res) => ok(res, profilePayload(req.user.id));

function update(req, res) {
  const patch = {};
  if (req.body.full_name !== undefined) {
    const name = cleanHeader(req.body.full_name, 100);
    if (name.length < 2) throw ApiError.badRequest('Please enter your full name', { fields: { full_name: 'Too short' } });
    patch.fullName = name;
  }
  if (req.body.remove_profile_image === true || req.body.remove_profile_image === 'true') {
    removeAvatarFile(req.user.profile_image);
    patch.profileImage = null;
  }
  userModel.updateProfile(req.user.id, patch);
  return ok(res, profilePayload(req.user.id));
}

function removeAvatarFile(url) {
  if (!url || !url.startsWith('/uploads/avatars/')) return;
  const file = path.join(config.uploadDir, 'avatars', path.basename(url));
  fs.promises.unlink(file).catch(() => {});
}

function uploadAvatar(req, res) {
  if (!req.file) throw ApiError.badRequest('Choose an image to upload');
  removeAvatarFile(req.user.profile_image);
  userModel.updateProfile(req.user.id, { profileImage: `/uploads/avatars/${req.file.filename}` });
  return ok(res, profilePayload(req.user.id));
}

module.exports = { get, update, uploadAvatar };

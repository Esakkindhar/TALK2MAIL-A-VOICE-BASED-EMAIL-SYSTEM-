const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { config } = require('../config/env');
const ApiError = require('../utils/ApiError');

const BLOCKED_EXT = new Set([
  '.exe', '.bat', '.cmd', '.com', '.msi', '.msp', '.scr', '.pif', '.vbs', '.vbe', '.js', '.jse', '.ws', '.wsf',
  '.ps1', '.psm1', '.reg', '.hta', '.cpl', '.jar', '.lnk', '.dll', '.sh', '.apk',
]);
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function storage(subdir) {
  const dir = path.join(config.uploadDir, subdir);
  return multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdir(dir, { recursive: true }, (err) => cb(err, dir));
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  });
}

const attachmentUpload = multer({
  storage: storage('attachments'),
  limits: { fileSize: config.attachments.maxBytes, files: config.attachments.maxCount, fields: 30 },
  fileFilter: (_req, file, cb) => {
    // Keep the original name safe for headers / display.
    file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\r\n"\\/]/g, '_').slice(0, 200);
    const ext = path.extname(file.originalname).toLowerCase();
    if (BLOCKED_EXT.has(ext)) return cb(ApiError.badRequest(`Files of type ${ext} cannot be attached for security reasons.`));
    cb(null, true);
  },
});

const avatarUpload = multer({
  storage: storage('avatars'),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!IMAGE_TYPES.has(file.mimetype)) return cb(ApiError.badRequest('Profile image must be PNG, JPEG, WebP or GIF.'));
    cb(null, true);
  },
});

module.exports = { attachmentUpload, avatarUpload };

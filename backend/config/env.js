const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const root = path.join(__dirname, '..');

function bool(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}
function int(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}
function resolvePath(p, fallback) {
  const v = p || fallback;
  return path.isAbsolute(v) ? v : path.join(root, v);
}

const config = {
  env: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  port: int(process.env.PORT, 5000),
  clientOrigins: (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  appUrl: process.env.APP_URL || 'http://localhost:5173',
  databasePath: process.env.DATABASE_PATH === ':memory:' ? ':memory:' : resolvePath(process.env.DATABASE_PATH, './data/voicemail.db'),
  uploadDir: resolvePath(process.env.UPLOAD_DIR, './uploads'),
  jwtSecret: process.env.JWT_SECRET || '',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  encryptionKey: process.env.ENCRYPTION_KEY || '',
  requireEmailVerification: bool(process.env.REQUIRE_EMAIL_VERIFICATION, true),
  nlp: {
    url: (process.env.NLP_SERVICE_URL || 'http://127.0.0.1:5001').replace(/\/$/, ''),
    timeoutMs: int(process.env.NLP_TIMEOUT_MS, 8000),
  },
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: int(process.env.SMTP_PORT, 587),
    secure: bool(process.env.SMTP_SECURE, false),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.EMAIL_FROM || process.env.SMTP_USER || '',
    connectionTimeoutMs: int(process.env.SMTP_CONNECTION_TIMEOUT_MS, 15000),
    allowSelfSigned: bool(process.env.SMTP_ALLOW_SELF_SIGNED, false),
  },
  imap: {
    syncIntervalMinutes: int(process.env.IMAP_SYNC_INTERVAL_MINUTES, 5),
    maxMessages: int(process.env.IMAP_SYNC_MAX_MESSAGES, 50),
    allowSelfSigned: bool(process.env.IMAP_ALLOW_SELF_SIGNED, false),
  },
  attachments: {
    maxBytes: int(process.env.MAX_ATTACHMENT_MB, 10) * 1024 * 1024,
    maxCount: int(process.env.MAX_ATTACHMENTS, 5),
  },
  logLevel: process.env.LOG_LEVEL || 'info',
};

// EMAIL_FROM may be "Name <address>" or a bare address.
(() => {
  const m = String(config.smtp.from).match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  config.smtp.fromName = m ? m[1].trim() : '';
  config.smtp.fromAddress = (m ? m[2] : config.smtp.from).trim();
})();
config.smtp.configured = Boolean(config.smtp.host && config.smtp.fromAddress);

/** Throws a descriptive error when mandatory configuration is missing. */
function validateConfig() {
  const problems = [];
  if (!config.jwtSecret || config.jwtSecret.length < 32) {
    problems.push('JWT_SECRET is missing or shorter than 32 characters');
  }
  if (!/^[0-9a-fA-F]{64}$/.test(config.encryptionKey)) {
    problems.push('ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes)');
  }
  if (problems.length) {
    const err = new Error(
      `Invalid backend configuration:\n  - ${problems.join('\n  - ')}\n` +
        'Run `npm run init:env` to generate backend/.env, or edit it manually.'
    );
    err.code = 'CONFIG_INVALID';
    throw err;
  }
}

module.exports = { config, validateConfig };

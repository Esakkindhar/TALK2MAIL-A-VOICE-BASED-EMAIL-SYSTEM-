// Minimal levelled logger. Never pass passwords, tokens or email bodies to it.
const { config } = require('../config/env');

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const current = LEVELS[config.logLevel] ?? LEVELS.info;
const SECRET_KEYS = /pass(word)?|token|secret|authorization|smtp_pass|imap_pass|body|html|text/i;

function scrub(meta) {
  if (!meta || typeof meta !== 'object') return meta;
  if (meta instanceof Error) return { message: meta.message, code: meta.code };
  const out = Array.isArray(meta) ? [] : {};
  for (const [k, v] of Object.entries(meta)) {
    if (SECRET_KEYS.test(k)) out[k] = '[redacted]';
    else if (v && typeof v === 'object') out[k] = scrub(v);
    else out[k] = v;
  }
  return out;
}

function log(level, message, meta) {
  if (config.isTest && level !== 'error') return;
  if (LEVELS[level] > current) return;
  const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${message}`;
  const payload = meta === undefined ? '' : ` ${JSON.stringify(scrub(meta))}`;
  (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line + payload);
}

module.exports = {
  error: (m, meta) => log('error', m, meta),
  warn: (m, meta) => log('warn', m, meta),
  info: (m, meta) => log('info', m, meta),
  debug: (m, meta) => log('debug', m, meta),
};

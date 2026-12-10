const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { config } = require('../config/env');

function limiter({ windowMs, limit, message, keyByUser = false }) {
  return rateLimit({
    windowMs,
    limit: config.isTest ? 10000 : limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: keyByUser ? (req) => (req.user ? `u:${req.user.id}` : ipKeyGenerator(req.ip)) : undefined,
    handler: (_req, res) =>
      res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message } }),
  });
}

module.exports = {
  globalLimiter: limiter({ windowMs: 60_000, limit: 300, message: 'Too many requests. Please slow down.' }),
  authLimiter: limiter({ windowMs: 15 * 60_000, limit: 20, message: 'Too many login attempts. Try again in 15 minutes.' }),
  nlpLimiter: limiter({ windowMs: 60_000, limit: 60, message: 'Too many voice commands. Please wait a moment.', keyByUser: true }),
  sendLimiter: limiter({ windowMs: 60_000, limit: 20, message: 'Too many emails sent in a short time. Please wait.', keyByUser: true }),
};

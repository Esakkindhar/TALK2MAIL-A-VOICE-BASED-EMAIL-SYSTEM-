const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { config } = require('./config/env');
const routes = require('./routes');
const { globalLimiter } = require('./middleware/rateLimiters');
const { notFound, errorHandler } = require('./middleware/errorHandler');

function corsOrigin(origin, cb) {
  // Allow same-origin / non-browser requests (no Origin header) and configured origins only.
  if (!origin || config.clientOrigins.includes(origin)) return cb(null, true);
  return cb(null, false);
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: corsOrigin, credentials: false, methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use('/api', globalLimiter);

  // Avatars only (random file names). Email attachments are served through authenticated routes.
  app.use(
    '/uploads/avatars',
    express.static(path.join(config.uploadDir, 'avatars'), { fallthrough: false, index: false, maxAge: '7d' })
  );

  app.get('/', (_req, res) => res.json({ success: true, data: { service: 'VoiceMail API', health: '/api/health' } }));
  app.use('/api', routes);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };

const { ok } = require('../utils/http');
const { config } = require('../config/env');
const { isHealthy } = require('../config/database');
const nlpService = require('../services/nlpService');
const emailService = require('../services/emailService');

async function health(req, res) {
  const nlp = await nlpService.health();
  const db = isHealthy();
  const status = db ? (nlp.reachable ? 'ok' : 'degraded') : 'error';
  return ok(res, {
    status,
    service: 'voicemail-backend',
    time: new Date().toISOString(),
    database: { ok: db },
    nlp: { url: config.nlp.url, ...nlp },
    smtp: { system_configured: config.smtp.configured },
  }, db ? 200 : 503);
}

/** Real connection check against the system SMTP server (may take a few seconds). */
async function smtpHealth(req, res) {
  return ok(res, await emailService.verifySystemSmtp());
}

module.exports = { health, smtpHealth };

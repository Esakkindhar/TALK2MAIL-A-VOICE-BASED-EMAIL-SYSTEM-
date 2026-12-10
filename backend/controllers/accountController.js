// Email provider accounts: SMTP (sending) + optional IMAP (inbox sync).
const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const { isEmail, cleanHeader, toInt } = require('../utils/validators');
const accountModel = require('../models/accountModel');
const emailService = require('../services/emailService');
const imapService = require('../services/imapService');
const { config } = require('../config/env');

const HOST_RE = /^[A-Za-z0-9.-]{1,253}$/;
const bool = (v) => v === true || v === 'true';

function readAccount(body, { isUpdate }) {
  const fields = {};
  const data = {
    label: cleanHeader(body.label || 'Primary', 60),
    email_address: String(body.email_address || '').trim(),
    display_name: cleanHeader(body.display_name, 100) || null,
    smtp_host: String(body.smtp_host || '').trim(),
    smtp_port: toInt(body.smtp_port, 0),
    smtp_secure: bool(body.smtp_secure),
    smtp_user: String(body.smtp_user || '').trim(),
    smtp_pass: body.smtp_pass ? String(body.smtp_pass) : '',
    imap_host: String(body.imap_host || '').trim() || null,
    imap_port: body.imap_host ? toInt(body.imap_port, 993) : null,
    imap_secure: body.imap_secure === undefined ? true : bool(body.imap_secure),
    imap_user: String(body.imap_user || '').trim() || null,
    imap_pass: body.imap_pass ? String(body.imap_pass) : '',
    is_default: bool(body.is_default),
  };
  if (!isEmail(data.email_address)) fields.email_address = 'Enter a valid email address';
  if (!HOST_RE.test(data.smtp_host)) fields.smtp_host = 'Enter the SMTP host, e.g. smtp.gmail.com';
  if (!(data.smtp_port > 0 && data.smtp_port < 65536)) fields.smtp_port = 'Enter a valid port (465 or 587)';
  if (!data.smtp_user) fields.smtp_user = 'SMTP username is required';
  if (!isUpdate && !data.smtp_pass) fields.smtp_pass = 'SMTP password / app password is required';
  if (data.imap_host) {
    if (!HOST_RE.test(data.imap_host)) fields.imap_host = 'Enter a valid IMAP host';
    if (!(data.imap_port > 0 && data.imap_port < 65536)) fields.imap_port = 'Enter a valid port (usually 993)';
    if (!data.imap_user) fields.imap_user = 'IMAP username is required';
  }
  if (Object.keys(fields).length) throw ApiError.badRequest('Please correct the account settings', { fields });
  return data;
}

function owned(req) {
  const row = accountModel.getById(req.user.id, toInt(req.params.id, 0));
  if (!row) throw ApiError.notFound('Email account not found');
  return row;
}

const list = (req, res) =>
  ok(res, accountModel.list(req.user.id).map(accountModel.toPublic), 200, { system_smtp_configured: config.smtp.configured });

function create(req, res) {
  const data = readAccount(req.body, { isUpdate: false });
  if (data.imap_host && !data.imap_pass) {
    throw ApiError.badRequest('IMAP password is required when IMAP is configured', { fields: { imap_pass: 'Required' } });
  }
  try {
    return ok(res, accountModel.toPublic(accountModel.create(req.user.id, data)), 201);
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') throw ApiError.conflict('This email account is already connected', 'ACCOUNT_EXISTS');
    throw err;
  }
}

function update(req, res) {
  const existing = owned(req);
  const data = readAccount(req.body, { isUpdate: true });
  if (data.imap_host && !data.imap_pass && !existing.imap_pass_enc) {
    throw ApiError.badRequest('IMAP password is required when IMAP is configured', { fields: { imap_pass: 'Required' } });
  }
  return ok(res, accountModel.toPublic(accountModel.update(req.user.id, existing.id, data)));
}

function remove(req, res) {
  const row = owned(req);
  accountModel.remove(req.user.id, row.id);
  return ok(res, { id: row.id, deleted: true });
}

/** Performs real SMTP (and IMAP, if configured) connection checks. */
async function test(req, res) {
  const acc = accountModel.withSecrets(owned(req));
  const smtp = await emailService.verifyTransport(
    emailService.buildTransport({
      host: acc.smtp_host,
      port: acc.smtp_port,
      secure: Boolean(acc.smtp_secure),
      user: acc.smtp_user,
      pass: acc.smtp_pass,
      allowSelfSigned: config.smtp.allowSelfSigned,
    })
  );
  const imap = acc.imap_host ? await imapService.testImap(acc) : { ok: null, message: 'IMAP not configured' };
  return ok(res, { smtp, imap });
}

async function sync(req, res) {
  const row = owned(req);
  if (!row.imap_host) throw ApiError.badRequest('IMAP is not configured for this account');
  return ok(res, await imapService.syncAccount(row));
}

module.exports = { list, create, update, remove, test, sync };

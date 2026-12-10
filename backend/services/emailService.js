// SMTP sending via Nodemailer plus the single shared "send and record" pipeline
// used by manual sends, drafts, replies, forwards and voice confirmations.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { config } = require('../config/env');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const accountModel = require('../models/accountModel');
const emailModel = require('../models/emailModel');
const userModel = require('../models/userModel');
const notificationService = require('./notificationService');
const { getDb } = require('../config/database');

const attachmentsDir = () => path.join(config.uploadDir, 'attachments');

function buildTransport({ host, port, secure, user, pass, allowSelfSigned }) {
  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: user ? { user, pass } : undefined,
    connectionTimeout: config.smtp.connectionTimeoutMs,
    greetingTimeout: config.smtp.connectionTimeoutMs,
    socketTimeout: config.smtp.connectionTimeoutMs * 2,
    disableFileAccess: true,
    disableUrlAccess: true,
    tls: allowSelfSigned ? { rejectUnauthorized: false } : undefined,
  });
}

function systemTransport() {
  if (!config.smtp.configured) return null;
  return buildTransport({ ...config.smtp, allowSelfSigned: config.smtp.allowSelfSigned });
}

/**
 * Resolves how a user's mail is sent: their own default account if configured,
 * otherwise the system SMTP account (with Reply-To set to the user's address).
 */
function resolveSender(user) {
  const account = accountModel.withSecrets(accountModel.getDefault(user.id));
  if (account) {
    return {
      kind: 'account',
      accountId: account.id,
      transport: buildTransport({
        host: account.smtp_host,
        port: account.smtp_port,
        secure: Boolean(account.smtp_secure),
        user: account.smtp_user,
        pass: account.smtp_pass,
        allowSelfSigned: config.smtp.allowSelfSigned,
      }),
      fromName: account.display_name || user.full_name,
      fromAddress: account.email_address,
      replyTo: undefined,
    };
  }
  const transport = systemTransport();
  if (!transport) return null;
  return {
    kind: 'system',
    accountId: null,
    transport,
    fromName: `${user.full_name} via ${config.smtp.fromName || 'VoiceMail'}`,
    fromAddress: config.smtp.fromAddress,
    replyTo: { name: user.full_name, address: user.email },
  };
}

function describeSmtpError(err) {
  const code = err.code || err.responseCode;
  if (code === 'EAUTH' || err.responseCode === 535) return 'The email provider rejected the SMTP username or password.';
  if (code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'ECONNECTION') {
    return 'Could not connect to the SMTP server (connection failed or timed out).';
  }
  if (code === 'ECONNREFUSED') return 'The SMTP server refused the connection. Check host and port.';
  if (code === 'EENVELOPE') return 'The email provider rejected one or more recipient addresses.';
  if (code === 'EDNS' || code === 'ENOTFOUND') return 'The SMTP host name could not be resolved.';
  return `The email provider reported an error: ${String(err.message || 'unknown error').slice(0, 200)}`;
}

/** Verifies SMTP connectivity/credentials. Returns { ok, message }. */
async function verifyTransport(transport) {
  try {
    await transport.verify();
    return { ok: true, message: 'SMTP connection verified' };
  } catch (err) {
    return { ok: false, message: describeSmtpError(err) };
  } finally {
    transport.close();
  }
}

async function verifySystemSmtp() {
  const t = systemTransport();
  if (!t) return { ok: false, configured: false, message: 'System SMTP is not configured' };
  return { configured: true, ...(await verifyTransport(t)) };
}

const fmt = (list) => list.map((a) => (a.name ? { name: a.name, address: a.email } : a.email));

function bodyToHtml(text) {
  const escaped = String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.6;color:#1f2937">${escaped
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 12px">${p.replace(/\n/g, '<br>')}</p>`)
    .join('')}</div>`;
}

/** Sends a system email (e.g. verification). Returns { sent, reason? }. */
async function sendSystemEmail({ to, subject, text }) {
  const transport = systemTransport();
  if (!transport) return { sent: false, reason: 'SMTP_NOT_CONFIGURED' };
  try {
    await transport.sendMail({
      from: { name: config.smtp.fromName || 'VoiceMail', address: config.smtp.fromAddress },
      to,
      subject,
      text,
      html: bodyToHtml(text),
    });
    return { sent: true };
  } catch (err) {
    logger.warn('System email failed', { code: err.code, message: err.message });
    return { sent: false, reason: describeSmtpError(err) };
  } finally {
    transport.close();
  }
}

/** Copies an existing stored attachment so the new email owns an independent file. */
function cloneStoredAttachment(row) {
  const ext = path.extname(row.stored_name);
  const newName = `${crypto.randomUUID()}${ext}`;
  fs.copyFileSync(path.join(attachmentsDir(), row.stored_name), path.join(attachmentsDir(), newName));
  return { originalName: row.original_name, storedName: newName, mimeType: row.mime_type, size: row.size_bytes };
}

function removeStoredFiles(names) {
  for (const n of names || []) {
    fs.promises.unlink(path.join(attachmentsDir(), n)).catch(() => {});
  }
}

/**
 * The single send pipeline.
 * @param {object} p
 * @param {number} p.userId
 * @param {object} p.message   { to, cc, bcc, subject, body_text }
 * @param {Array}  p.uploads   multer files (already on disk)
 * @param {number} [p.draftId] send an existing draft (its attachments are included)
 * @param {Array}  [p.inheritAttachments] attachment rows to clone (forward)
 * @param {object} [p.threading] { in_reply_to, references, thread_parent_id }
 * @param {string} [p.clientRequestId] idempotency key
 * @param {'manual'|'voice'} [p.createdVia]
 */
async function sendAndRecord(p) {
  try {
    return await sendAndRecordInner(p);
  } catch (err) {
    // Uploaded files are only kept when they were attached to a stored email row.
    if (!err.keepUploads) removeStoredFiles((p.uploads || []).map((f) => f.filename));
    throw err;
  }
}

async function sendAndRecordInner(p) {
  const user = userModel.findById(p.userId);
  if (!user) throw ApiError.unauthorized();
  if (config.requireEmailVerification && !user.email_verified) {
    throw ApiError.forbidden('Please verify your email address before sending email.', 'EMAIL_NOT_VERIFIED');
  }
  const { message } = p;
  if (!message.to || !message.to.length) throw ApiError.badRequest('At least one recipient is required', { field: 'to' });

  const sender = resolveSender(user);
  if (!sender) {
    throw ApiError.unavailable(
      'No email provider is configured. Add an account in Settings → Email accounts, or configure SMTP in backend/.env.',
      'SMTP_NOT_CONFIGURED'
    );
  }

  // Duplicate-submission guard (idempotency key).
  if (p.clientRequestId) {
    const existing = emailModel.findByClientRequestId(p.userId, p.clientRequestId);
    if (existing) {
      sender.transport.close();
      throw ApiError.conflict(
        existing.status === 'sent' ? 'This email has already been sent.' : 'This email is already being sent.',
        'DUPLICATE_SUBMISSION',
        { email: emailModel.toPublic(existing) }
      );
    }
  }

  const record = {
    folder: 'drafts',
    status: 'sending',
    to: message.to,
    cc: message.cc || [],
    bcc: message.bcc || [],
    subject: message.subject,
    body_text: message.body_text,
    client_request_id: p.clientRequestId || null,
    created_via: p.createdVia || 'manual',
    in_reply_to: p.threading?.in_reply_to,
    references: p.threading?.references,
    thread_parent_id: p.threading?.thread_parent_id,
  };

  let row;
  try {
    row = getDb().transaction(() => {
      let r;
      if (p.draftId) {
        if (!emailModel.claimDraftForSending(p.userId, p.draftId)) {
          throw ApiError.conflict('This draft is already being sent or no longer exists.', 'DUPLICATE_SUBMISSION');
        }
        emailModel.updateDraft(p.userId, p.draftId, record);
        getDb().prepare("UPDATE emails SET status = 'sending', created_via = ? WHERE id = ?").run(record.created_via, p.draftId);
        r = emailModel.getRow(p.userId, p.draftId);
      } else {
        r = emailModel.insertEmail(p.userId, record);
      }
      for (const f of p.uploads || []) {
        emailModel.addAttachment(p.userId, r.id, {
          originalName: f.originalname,
          storedName: f.filename,
          mimeType: f.mimetype,
          size: f.size,
        });
      }
      for (const a of p.inheritAttachments || []) {
        emailModel.addAttachment(p.userId, r.id, cloneStoredAttachment(a));
      }
      return r;
    })();
  } catch (err) {
    sender.transport.close();
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw ApiError.conflict('This email has already been submitted.', 'DUPLICATE_SUBMISSION');
    }
    throw err;
  }

  const attachments = emailModel.attachmentRows(row.id).map((a) => ({
    filename: a.original_name,
    path: path.join(attachmentsDir(), a.stored_name),
    contentType: a.mime_type,
  }));

  const mail = {
    from: { name: sender.fromName, address: sender.fromAddress },
    to: fmt(message.to),
    cc: message.cc?.length ? fmt(message.cc) : undefined,
    bcc: message.bcc?.length ? fmt(message.bcc) : undefined,
    replyTo: sender.replyTo,
    subject: message.subject,
    text: message.body_text,
    html: bodyToHtml(message.body_text),
    inReplyTo: p.threading?.in_reply_to || undefined,
    references: p.threading?.references || undefined,
    attachments,
  };

  try {
    // Nodemailer's internal file access is disabled; attachments are read here from our own upload dir.
    mail.attachments = await Promise.all(
      attachments.map(async (a) => ({ filename: a.filename, contentType: a.contentType, content: await fs.promises.readFile(a.path) }))
    );
    const info = await sender.transport.sendMail(mail);
    if (!info.accepted || info.accepted.length === 0) {
      const e = new Error('No recipients were accepted by the server');
      e.code = 'EENVELOPE';
      throw e;
    }
    const sent = emailModel.markSent(p.userId, row.id, {
      messageId: info.messageId,
      fromName: sender.fromName,
      fromAddress: sender.fromAddress,
      accountId: sender.accountId,
    });
    notificationService.notify(p.userId, {
      type: 'email_sent',
      title: 'Email sent',
      message: `"${message.subject || '(no subject)'}" was delivered to the mail server.`,
      link: `/sent?id=${sent.id}`,
    });
    logger.info('Email sent', { emailId: sent.id, userId: p.userId, via: sender.kind, accepted: info.accepted.length });
    return {
      email: emailModel.toPublic(sent, { full: true }),
      delivery: {
        status: 'sent',
        via: sender.kind,
        accepted: info.accepted,
        rejected: info.rejected || [],
        server_response: String(info.response || '').slice(0, 200),
      },
    };
  } catch (err) {
    const reason = describeSmtpError(err);
    const failed = emailModel.markFailed(p.userId, row.id, reason);
    notificationService.notify(p.userId, {
      type: 'email_failed',
      title: 'Email not sent',
      message: `"${message.subject || '(no subject)'}" could not be sent. It was kept in Drafts.`,
      link: `/drafts?id=${failed.id}`,
    });
    logger.warn('Email send failed', { emailId: row.id, userId: p.userId, code: err.code });
    const apiErr = new ApiError(502, 'SEND_FAILED', reason, { email: emailModel.toPublic(failed) });
    apiErr.keepUploads = true; // attachments now belong to the failed draft
    throw apiErr;
  } finally {
    sender.transport.close();
  }
}

module.exports = {
  buildTransport,
  verifyTransport,
  verifySystemSmtp,
  sendSystemEmail,
  sendAndRecord,
  resolveSender,
  describeSmtpError,
  removeStoredFiles,
  attachmentsDir,
};

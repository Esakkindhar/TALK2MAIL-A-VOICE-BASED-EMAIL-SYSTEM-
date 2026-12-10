const fs = require('fs');
const path = require('path');
const ApiError = require('../utils/ApiError');
const { ok } = require('../utils/http');
const { parseAddressList, cleanText, cleanHeader, toInt } = require('../utils/validators');
const emailModel = require('../models/emailModel');
const accountModel = require('../models/accountModel');
const emailService = require('../services/emailService');
const imapService = require('../services/imapService');

const MAX_BODY = 100000;

function parseId(value) {
  const id = toInt(value, NaN);
  if (!Number.isInteger(id) || id <= 0) throw ApiError.badRequest('Invalid email id');
  return id;
}

function ownedEmail(userId, id) {
  const row = emailModel.getRow(userId, id);
  if (!row) throw ApiError.notFound('Email not found');
  return row;
}

const truthy = (v) => v === true || v === 'true' || v === '1' || v === 1;

/** Validates a composed message. `strict` requires recipient, subject and body (for sending). */
function readMessage(body, { strict }) {
  const to = parseAddressList(body.to, 'to');
  const cc = parseAddressList(body.cc, 'cc');
  const bcc = parseAddressList(body.bcc, 'bcc');
  const subject = cleanHeader(body.subject, 255);
  const bodyText = cleanText(body.body ?? body.body_text, MAX_BODY);
  if (strict) {
    const fields = {};
    if (!to.length) fields.to = 'Add at least one recipient';
    if (!subject) fields.subject = 'Subject is required';
    if (!bodyText) fields.body = 'Message cannot be empty';
    if (Object.keys(fields).length) throw ApiError.badRequest('The email is incomplete', { fields });
  }
  return { to, cc, bcc, subject, body_text: bodyText };
}

function requireConfirmation(body) {
  if (!truthy(body.confirmed)) {
    throw ApiError.badRequest('Sending requires explicit confirmation (confirmed=true).', { reason: 'confirmation_required' });
  }
}

function list(req, res) {
  const folder = String(req.query.folder || 'inbox');
  if (!emailModel.FOLDERS.includes(folder)) throw ApiError.badRequest(`Unknown folder "${folder}"`);
  const source = req.query.source && ['local', 'imap'].includes(req.query.source) ? req.query.source : undefined;
  const result = emailModel.list(req.user.id, {
    folder,
    q: cleanText(req.query.q, 200) || undefined,
    from: cleanText(req.query.from, 200) || undefined,
    page: toInt(req.query.page, 1, { min: 1, max: 100000 }),
    limit: toInt(req.query.limit, 20, { min: 1, max: 100 }),
    unread: truthy(req.query.unread),
    starred: truthy(req.query.starred),
    source,
  });
  const accounts = accountModel.list(req.user.id);
  return ok(res, result.items, 200, {
    pagination: result.pagination,
    inbox_sync: {
      configured: accounts.some((a) => a.imap_host && a.imap_pass_enc),
      accounts: accounts.map((a) => ({ id: a.id, email_address: a.email_address, last_sync_at: a.last_sync_at, last_sync_status: a.last_sync_status, last_sync_error: a.last_sync_error })),
    },
  });
}

function getOne(req, res) {
  const row = ownedEmail(req.user.id, parseId(req.params.id));
  return ok(res, emailModel.toPublic(row, { full: true }));
}

function stats(req, res) {
  return ok(res, { ...emailModel.stats(req.user.id), recent: emailModel.recent(req.user.id, 8) });
}

async function send(req, res) {
  requireConfirmation(req.body);
  const message = readMessage(req.body, { strict: true });
  const draftId = req.body.draft_id ? parseId(req.body.draft_id) : null;
  let inherit = [];
  if (draftId) {
    const draft = ownedEmail(req.user.id, draftId);
    if (draft.folder !== 'drafts') throw ApiError.badRequest('Only drafts can be sent with draft_id');
  }
  if (req.body.forward_attachments_from) {
    const src = ownedEmail(req.user.id, parseId(req.body.forward_attachments_from));
    inherit = emailModel.attachmentRows(src.id);
  }
  const result = await emailService.sendAndRecord({
    userId: req.user.id,
    message,
    uploads: req.files,
    draftId,
    inheritAttachments: inherit,
    clientRequestId: cleanHeader(req.body.client_request_id, 100) || null,
    createdVia: req.body.created_via === 'voice' ? 'voice' : 'manual',
  });
  return ok(res, result, 201);
}

function saveDraft(req, res) {
  const message = readMessage(req.body, { strict: false });
  const id = req.body.id ? parseId(req.body.id) : null;
  let row;
  if (id) {
    const existing = ownedEmail(req.user.id, id);
    if (existing.folder !== 'drafts' || existing.status === 'sending') {
      throw ApiError.conflict('Only drafts can be edited', 'NOT_A_DRAFT');
    }
    row = emailModel.updateDraft(req.user.id, id, message);
  } else {
    if (!message.to.length && !message.subject && !message.body_text && !(req.files || []).length) {
      throw ApiError.badRequest('Cannot save an empty draft');
    }
    row = emailModel.insertEmail(req.user.id, {
      ...message,
      folder: 'drafts',
      status: 'draft',
      created_via: req.body.created_via === 'voice' ? 'voice' : 'manual',
      in_reply_to: req.body.in_reply_to ? cleanHeader(req.body.in_reply_to, 500) : null,
      thread_parent_id: req.body.thread_parent_id ? parseId(req.body.thread_parent_id) : null,
    });
  }
  for (const f of req.files || []) {
    emailModel.addAttachment(req.user.id, row.id, {
      originalName: f.originalname,
      storedName: f.filename,
      mimeType: f.mimetype,
      size: f.size,
    });
  }
  return ok(res, emailModel.toPublic(row, { full: true }), id ? 200 : 201);
}

function update(req, res) {
  const id = parseId(req.params.id);
  const row = ownedEmail(req.user.id, id);
  let updated = row;
  if (truthy(req.body.restore)) {
    if (row.folder !== 'trash') throw ApiError.badRequest('Only emails in Trash can be restored');
    updated = emailModel.restore(req.user.id, id);
  }
  if (req.body.is_read !== undefined || req.body.is_starred !== undefined) {
    updated = emailModel.setFlags(req.user.id, id, {
      is_read: req.body.is_read === undefined ? undefined : truthy(req.body.is_read),
      is_starred: req.body.is_starred === undefined ? undefined : truthy(req.body.is_starred),
    });
  }
  if (['to', 'cc', 'bcc', 'subject', 'body'].some((k) => req.body[k] !== undefined)) {
    if (row.folder !== 'drafts') throw ApiError.badRequest('Only drafts can have their content edited');
    updated = emailModel.updateDraft(req.user.id, id, readMessage(req.body, { strict: false }));
  }
  return ok(res, emailModel.toPublic(updated, { full: true }));
}

function remove(req, res) {
  const id = parseId(req.params.id);
  const row = ownedEmail(req.user.id, id);
  if (row.status === 'sending') throw ApiError.conflict('This email is being sent and cannot be deleted right now.');
  if (row.folder === 'trash') {
    if (!truthy(req.query.permanent)) {
      throw ApiError.badRequest('This email is already in Trash. Use ?permanent=true to delete it forever.');
    }
    const files = emailModel.deletePermanently(req.user.id, id);
    emailService.removeStoredFiles(files);
    return ok(res, { id, deleted: 'permanent' });
  }
  const moved = emailModel.moveToTrash(req.user.id, id);
  return ok(res, { id, deleted: 'trash', email: emailModel.toPublic(moved) });
}

function emptyTrash(req, res) {
  const { count, files } = emailModel.emptyTrash(req.user.id);
  emailService.removeStoredFiles(files);
  return ok(res, { deleted: count });
}

function quote(row) {
  const from = row.from_name ? `${row.from_name} <${row.from_address}>` : row.from_address || 'unknown sender';
  const when = new Date(row.received_at || row.sent_at || row.created_at).toUTCString();
  const quoted = (row.body_text || '').split('\n').map((l) => `> ${l}`).join('\n');
  return `\n\nOn ${when}, ${from} wrote:\n${quoted}`;
}

function prefixed(prefix, subject) {
  const s = subject || '';
  return new RegExp(`^${prefix}:`, 'i').test(s) ? s : `${prefix}: ${s}`.trim();
}

/** Builds reply / reply-all / forward fields from an existing email (server-side, single source). */
function buildTemplate(userId, row, mode, userEmail) {
  const pub = emailModel.toPublic(row, { full: true });
  const me = String(userEmail).toLowerCase();
  const ownAddresses = new Set([me, ...accountModel.list(userId).map((a) => a.email_address.toLowerCase())]);
  const isOwn = (r) => ownAddresses.has(r.email.toLowerCase());
  const threading = {
    in_reply_to: row.message_id || null,
    references: [row.references_header, row.message_id].filter(Boolean).join(' ') || null,
    thread_parent_id: row.id,
  };
  if (mode === 'forward') {
    const header =
      `\n\n---------- Forwarded message ----------\nFrom: ${pub.from.name ? `${pub.from.name} <${pub.from.email}>` : pub.from.email}\n` +
      `Date: ${new Date(pub.date).toUTCString()}\nSubject: ${pub.subject}\nTo: ${pub.to.map((t) => t.email).join(', ')}\n\n${pub.body_text}`;
    return { mode, to: [], cc: [], subject: prefixed('Fwd', pub.subject), body: header, attachments: pub.attachments, threading };
  }
  // For sent mail, "reply" goes back to the original recipients.
  const original = row.folder === 'sent' || isOwn(pub.from) ? pub.to : [pub.from];
  const to = original.filter((r) => r.email && !isOwn(r));
  let cc = [];
  if (mode === 'reply_all') {
    const toSet = new Set(to.map((r) => r.email.toLowerCase()));
    cc = [...pub.to, ...pub.cc].filter((r) => r.email && !isOwn(r) && !toSet.has(r.email.toLowerCase()));
  }
  return { mode, to: to.length ? to : original, cc, subject: prefixed('Re', pub.subject), body: quote(row), attachments: [], threading };
}

function composeTemplate(req, res) {
  const row = ownedEmail(req.user.id, parseId(req.params.id));
  const mode = ['reply', 'reply_all', 'forward'].includes(req.query.mode) ? req.query.mode : 'reply';
  return ok(res, buildTemplate(req.user.id, row, mode, req.user.email));
}

async function sendThreaded(req, res, mode) {
  requireConfirmation(req.body);
  const row = ownedEmail(req.user.id, parseId(req.params.id));
  const effectiveMode = mode === 'reply' && truthy(req.body.reply_all) ? 'reply_all' : mode;
  const tpl = buildTemplate(req.user.id, row, effectiveMode, req.user.email);
  const message = readMessage(
    {
      to: req.body.to ?? tpl.to,
      cc: req.body.cc ?? tpl.cc,
      bcc: req.body.bcc,
      subject: req.body.subject || tpl.subject,
      body: req.body.body,
    },
    { strict: true }
  );
  const includeOriginal = mode === 'forward' && req.body.include_attachments !== 'false' && req.body.include_attachments !== false;
  const result = await emailService.sendAndRecord({
    userId: req.user.id,
    message,
    uploads: req.files,
    inheritAttachments: includeOriginal ? emailModel.attachmentRows(row.id) : [],
    threading: mode === 'forward' ? { thread_parent_id: row.id } : tpl.threading,
    clientRequestId: cleanHeader(req.body.client_request_id, 100) || null,
    createdVia: req.body.created_via === 'voice' ? 'voice' : 'manual',
  });
  return ok(res, result, 201);
}

const reply = (req, res) => sendThreaded(req, res, 'reply');
const forward = (req, res) => sendThreaded(req, res, 'forward');

function downloadAttachment(req, res) {
  const att = emailModel.getAttachment(req.user.id, toInt(req.params.attachmentId, 0));
  if (!att || att.email_id !== parseId(req.params.id)) throw ApiError.notFound('Attachment not found');
  const file = path.join(emailService.attachmentsDir(), att.stored_name);
  if (!fs.existsSync(file)) throw ApiError.notFound('Attachment file is missing on the server');
  res.setHeader('Content-Type', att.mime_type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(att.original_name)}`);
  fs.createReadStream(file).pipe(res);
}

function removeAttachment(req, res) {
  const row = ownedEmail(req.user.id, parseId(req.params.id));
  if (row.folder !== 'drafts') throw ApiError.badRequest('Attachments can only be removed from drafts');
  const att = emailModel.getAttachment(req.user.id, toInt(req.params.attachmentId, 0));
  if (!att || att.email_id !== row.id) throw ApiError.notFound('Attachment not found');
  emailModel.removeAttachment(req.user.id, att.id);
  emailService.removeStoredFiles([att.stored_name]);
  return ok(res, { removed: att.id });
}

async function sync(req, res) {
  const accounts = accountModel.list(req.user.id).filter((a) => a.imap_host && a.imap_pass_enc);
  if (!accounts.length) {
    throw ApiError.badRequest('No IMAP account is configured. Add one in Settings → Email accounts to sync your inbox.', {
      reason: 'imap_not_configured',
    });
  }
  const results = [];
  for (const acc of accounts) {
    try {
      results.push({ account_id: acc.id, email_address: acc.email_address, ok: true, ...(await imapService.syncAccount(acc)) });
    } catch (err) {
      results.push({ account_id: acc.id, email_address: acc.email_address, ok: false, error: err.message });
    }
  }
  const anyOk = results.some((r) => r.ok);
  if (!anyOk) throw new ApiError(502, 'IMAP_SYNC_FAILED', results[0].error, { results });
  return ok(res, { results });
}

module.exports = {
  list,
  getOne,
  stats,
  send,
  saveDraft,
  update,
  remove,
  emptyTrash,
  composeTemplate,
  reply,
  forward,
  downloadAttachment,
  removeAttachment,
  sync,
};

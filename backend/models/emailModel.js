const { getDb, nowIso } = require('../config/database');

const FOLDERS = ['inbox', 'sent', 'drafts', 'trash'];

function parseList(json) {
  try {
    const v = JSON.parse(json || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function listAttachments(emailId) {
  return getDb()
    .prepare('SELECT id, original_name, mime_type, size_bytes, created_at FROM attachments WHERE email_id = ? ORDER BY id')
    .all(emailId);
}

function toPublic(row, { full = false } = {}) {
  if (!row) return null;
  const preview = (row.body_text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const out = {
    id: row.id,
    folder: row.folder,
    previous_folder: row.previous_folder,
    source: row.source,
    account_id: row.account_id,
    status: row.status,
    from: { name: row.from_name || '', email: row.from_address || '' },
    to: parseList(row.to_addresses),
    cc: parseList(row.cc_addresses),
    bcc: parseList(row.bcc_addresses),
    subject: row.subject,
    preview,
    is_read: Boolean(row.is_read),
    is_starred: Boolean(row.is_starred),
    error_message: row.error_message,
    created_via: row.created_via,
    message_id: row.message_id,
    in_reply_to: row.in_reply_to,
    thread_parent_id: row.thread_parent_id,
    attachment_count: row.attachment_count ?? undefined,
    sent_at: row.sent_at,
    received_at: row.received_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    date: row.received_at || row.sent_at || row.updated_at || row.created_at,
  };
  if (full) {
    out.body_text = row.body_text;
    out.body_html = row.body_html;
    out.references = row.references_header;
    out.attachments = listAttachments(row.id);
  }
  return out;
}

function escapeLike(q) {
  return `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
}

function list(userId, { folder = 'inbox', q, from, page = 1, limit = 20, unread, starred, source } = {}) {
  const where = ['e.user_id = ?', 'e.folder = ?'];
  const params = [userId, folder];
  if (q) {
    where.push(
      `(e.subject LIKE ? ESCAPE '\\' OR e.body_text LIKE ? ESCAPE '\\' OR e.from_address LIKE ? ESCAPE '\\'
        OR e.from_name LIKE ? ESCAPE '\\' OR e.to_addresses LIKE ? ESCAPE '\\')`
    );
    const like = escapeLike(q);
    params.push(like, like, like, like, like);
  }
  if (from) {
    where.push("(e.from_address LIKE ? ESCAPE '\\' OR e.from_name LIKE ? ESCAPE '\\')");
    params.push(escapeLike(from), escapeLike(from));
  }
  if (unread) where.push('e.is_read = 0');
  if (starred) where.push('e.is_starred = 1');
  if (source) {
    where.push('e.source = ?');
    params.push(source);
  }
  const whereSql = where.join(' AND ');
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) AS n FROM emails e WHERE ${whereSql}`).get(...params).n;
  const rows = db
    .prepare(
      `SELECT e.*, (SELECT COUNT(*) FROM attachments a WHERE a.email_id = e.id) AS attachment_count
       FROM emails e WHERE ${whereSql}
       ORDER BY COALESCE(e.received_at, e.sent_at, e.updated_at) DESC, e.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, (page - 1) * limit);
  return {
    items: rows.map((r) => toPublic(r)),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
}

function getRow(userId, id) {
  return getDb().prepare('SELECT * FROM emails WHERE user_id = ? AND id = ?').get(userId, id);
}

function findByClientRequestId(userId, clientRequestId) {
  if (!clientRequestId) return null;
  return getDb().prepare('SELECT * FROM emails WHERE user_id = ? AND client_request_id = ?').get(userId, clientRequestId);
}

function insertEmail(userId, data) {
  const now = nowIso();
  const info = getDb()
    .prepare(
      `INSERT INTO emails (user_id, account_id, folder, source, from_name, from_address, to_addresses, cc_addresses,
         bcc_addresses, subject, body_text, body_html, is_read, status, client_request_id, created_via,
         in_reply_to, references_header, thread_parent_id, created_at, updated_at)
       VALUES (?, ?, ?, 'local', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      userId,
      data.account_id || null,
      data.folder,
      data.from_name || null,
      data.from_address || null,
      JSON.stringify(data.to || []),
      JSON.stringify(data.cc || []),
      JSON.stringify(data.bcc || []),
      data.subject || '',
      data.body_text || '',
      data.body_html || null,
      data.status,
      data.client_request_id || null,
      data.created_via || 'manual',
      data.in_reply_to || null,
      data.references || null,
      data.thread_parent_id || null,
      now,
      now
    );
  return getRow(userId, info.lastInsertRowid);
}

function updateDraft(userId, id, data) {
  getDb()
    .prepare(
      `UPDATE emails SET to_addresses = ?, cc_addresses = ?, bcc_addresses = ?, subject = ?, body_text = ?,
         in_reply_to = COALESCE(?, in_reply_to), references_header = COALESCE(?, references_header),
         thread_parent_id = COALESCE(?, thread_parent_id), status = 'draft', error_message = NULL, updated_at = ?
       WHERE user_id = ? AND id = ? AND folder = 'drafts'`
    )
    .run(
      JSON.stringify(data.to || []),
      JSON.stringify(data.cc || []),
      JSON.stringify(data.bcc || []),
      data.subject || '',
      data.body_text || '',
      data.in_reply_to || null,
      data.references || null,
      data.thread_parent_id || null,
      nowIso(),
      userId,
      id
    );
  return getRow(userId, id);
}

/** Atomically claims a draft for sending so double-clicks cannot send twice. */
function claimDraftForSending(userId, id) {
  return (
    getDb()
      .prepare(
        `UPDATE emails SET status = 'sending', updated_at = ?
         WHERE user_id = ? AND id = ? AND folder = 'drafts' AND status IN ('draft','failed')`
      )
      .run(nowIso(), userId, id).changes === 1
  );
}

function markSent(userId, id, { messageId, fromName, fromAddress, accountId }) {
  const now = nowIso();
  getDb()
    .prepare(
      `UPDATE emails SET folder = 'sent', status = 'sent', message_id = ?, from_name = ?, from_address = ?,
         account_id = ?, error_message = NULL, sent_at = ?, updated_at = ?
       WHERE user_id = ? AND id = ?`
    )
    .run(messageId || null, fromName || null, fromAddress || null, accountId || null, now, now, userId, id);
  return getRow(userId, id);
}

/** A failed send is kept as a draft with the error so nothing is lost or misreported. */
function markFailed(userId, id, errorMessage) {
  getDb()
    .prepare(
      `UPDATE emails SET folder = 'drafts', status = 'failed', error_message = ?, client_request_id = NULL, updated_at = ?
       WHERE user_id = ? AND id = ?`
    )
    .run(String(errorMessage).slice(0, 500), nowIso(), userId, id);
  return getRow(userId, id);
}

function setFlags(userId, id, { is_read, is_starred }) {
  const sets = [];
  const vals = [];
  if (is_read !== undefined) {
    sets.push('is_read = ?');
    vals.push(is_read ? 1 : 0);
  }
  if (is_starred !== undefined) {
    sets.push('is_starred = ?');
    vals.push(is_starred ? 1 : 0);
  }
  if (!sets.length) return getRow(userId, id);
  getDb()
    .prepare(`UPDATE emails SET ${sets.join(', ')}, updated_at = ? WHERE user_id = ? AND id = ?`)
    .run(...vals, nowIso(), userId, id);
  return getRow(userId, id);
}

function moveToTrash(userId, id) {
  const now = nowIso();
  getDb()
    .prepare(
      `UPDATE emails SET previous_folder = folder, folder = 'trash', deleted_at = ?, updated_at = ?
       WHERE user_id = ? AND id = ? AND folder != 'trash'`
    )
    .run(now, now, userId, id);
  return getRow(userId, id);
}

function restore(userId, id) {
  getDb()
    .prepare(
      `UPDATE emails SET folder = COALESCE(previous_folder, CASE status WHEN 'received' THEN 'inbox'
         WHEN 'sent' THEN 'sent' ELSE 'drafts' END), previous_folder = NULL, deleted_at = NULL, updated_at = ?
       WHERE user_id = ? AND id = ? AND folder = 'trash'`
    )
    .run(nowIso(), userId, id);
  return getRow(userId, id);
}

/** Returns stored attachment file names so the caller can delete them from disk. */
function deletePermanently(userId, id) {
  const db = getDb();
  return db.transaction(() => {
    const files = db.prepare('SELECT stored_name FROM attachments WHERE user_id = ? AND email_id = ?').all(userId, id);
    const changes = db.prepare("DELETE FROM emails WHERE user_id = ? AND id = ? AND folder = 'trash'").run(userId, id).changes;
    return changes ? files.map((f) => f.stored_name) : null;
  })();
}

function emptyTrash(userId) {
  const db = getDb();
  return db.transaction(() => {
    const files = db
      .prepare(
        `SELECT a.stored_name FROM attachments a JOIN emails e ON e.id = a.email_id
         WHERE e.user_id = ? AND e.folder = 'trash'`
      )
      .all(userId);
    const count = db.prepare("DELETE FROM emails WHERE user_id = ? AND folder = 'trash'").run(userId).changes;
    return { count, files: files.map((f) => f.stored_name) };
  })();
}

function addAttachment(userId, emailId, { originalName, storedName, mimeType, size }) {
  getDb()
    .prepare(
      'INSERT INTO attachments (email_id, user_id, original_name, stored_name, mime_type, size_bytes) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(emailId, userId, originalName, storedName, mimeType, size);
}

function getAttachment(userId, attachmentId) {
  return getDb().prepare('SELECT * FROM attachments WHERE user_id = ? AND id = ?').get(userId, attachmentId);
}

function removeAttachment(userId, attachmentId) {
  return getDb().prepare('DELETE FROM attachments WHERE id = ? AND user_id = ?').run(attachmentId, userId).changes > 0;
}

function attachmentRows(emailId) {
  return getDb().prepare('SELECT * FROM attachments WHERE email_id = ? ORDER BY id').all(emailId);
}

/** Inserts a message fetched from IMAP; duplicates (same account/mailbox/uid) are ignored. */
function insertSynced(userId, accountId, msg) {
  const info = getDb()
    .prepare(
      `INSERT OR IGNORE INTO emails (user_id, account_id, folder, source, provider_mailbox, provider_uid, message_id,
         in_reply_to, references_header, from_name, from_address, to_addresses, cc_addresses, subject, body_text,
         body_html, is_read, status, created_via, received_at, created_at, updated_at)
       VALUES (?, ?, 'inbox', 'imap', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', 'sync', ?, ?, ?)`
    )
    .run(
      userId,
      accountId,
      msg.mailbox,
      msg.uid,
      msg.messageId || null,
      msg.inReplyTo || null,
      msg.references || null,
      msg.fromName || null,
      msg.fromAddress || null,
      JSON.stringify(msg.to || []),
      JSON.stringify(msg.cc || []),
      msg.subject || '',
      msg.text || '',
      msg.html || null,
      msg.seen ? 1 : 0,
      msg.date,
      nowIso(),
      nowIso()
    );
  return info.changes > 0 ? info.lastInsertRowid : null;
}

function knownUids(accountId, mailbox) {
  return new Set(
    getDb()
      .prepare('SELECT provider_uid FROM emails WHERE account_id = ? AND provider_mailbox = ? AND provider_uid IS NOT NULL')
      .all(accountId, mailbox)
      .map((r) => r.provider_uid)
  );
}

function stats(userId) {
  const rows = getDb()
    .prepare(
      `SELECT folder, COUNT(*) AS total, SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END) AS unread
       FROM emails WHERE user_id = ? GROUP BY folder`
    )
    .all(userId);
  const out = Object.fromEntries(FOLDERS.map((f) => [f, { total: 0, unread: 0 }]));
  for (const r of rows) out[r.folder] = { total: r.total, unread: r.unread || 0 };
  const sentWeek = getDb()
    .prepare("SELECT COUNT(*) AS n FROM emails WHERE user_id = ? AND folder = 'sent' AND sent_at >= ?")
    .get(userId, new Date(Date.now() - 7 * 864e5).toISOString()).n;
  const voiceSent = getDb()
    .prepare("SELECT COUNT(*) AS n FROM emails WHERE user_id = ? AND status = 'sent' AND created_via = 'voice'")
    .get(userId).n;
  return { folders: out, sent_last_7_days: sentWeek, sent_by_voice: voiceSent };
}

function recent(userId, limit = 8) {
  return getDb()
    .prepare(
      `SELECT * FROM emails WHERE user_id = ? AND folder != 'trash'
       ORDER BY COALESCE(received_at, sent_at, updated_at) DESC, id DESC LIMIT ?`
    )
    .all(userId, limit)
    .map((r) => toPublic(r));
}

/** Finds the most recent inbox email, optionally from a sender matching `fromQuery`. */
function latestInbox(userId, { fromQuery, unreadOnly } = {}) {
  const where = ["user_id = ?", "folder = 'inbox'"];
  const params = [userId];
  if (fromQuery) {
    where.push("(from_name LIKE ? ESCAPE '\\' OR from_address LIKE ? ESCAPE '\\')");
    params.push(escapeLike(fromQuery), escapeLike(fromQuery));
  }
  if (unreadOnly) where.push('is_read = 0');
  return getDb()
    .prepare(`SELECT * FROM emails WHERE ${where.join(' AND ')} ORDER BY COALESCE(received_at, created_at) DESC, id DESC LIMIT 1`)
    .get(...params);
}

module.exports = {
  FOLDERS,
  toPublic,
  list,
  getRow,
  findByClientRequestId,
  insertEmail,
  updateDraft,
  claimDraftForSending,
  markSent,
  markFailed,
  setFlags,
  moveToTrash,
  restore,
  deletePermanently,
  emptyTrash,
  addAttachment,
  getAttachment,
  attachmentRows,
  removeAttachment,
  listAttachments,
  insertSynced,
  knownUids,
  stats,
  recent,
  latestInbox,
};

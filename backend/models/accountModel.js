// Per-user email provider accounts (SMTP for sending, IMAP for inbox sync).
// Passwords are stored encrypted (AES-256-GCM) and never returned to clients.
const { getDb, nowIso } = require('../config/database');
const { encrypt, decrypt } = require('../utils/crypto');

function toPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    label: row.label,
    email_address: row.email_address,
    display_name: row.display_name,
    smtp_host: row.smtp_host,
    smtp_port: row.smtp_port,
    smtp_secure: Boolean(row.smtp_secure),
    smtp_user: row.smtp_user,
    has_smtp_password: Boolean(row.smtp_pass_enc),
    imap_host: row.imap_host,
    imap_port: row.imap_port,
    imap_secure: Boolean(row.imap_secure),
    imap_user: row.imap_user,
    has_imap_password: Boolean(row.imap_pass_enc),
    imap_configured: Boolean(row.imap_host && row.imap_user && row.imap_pass_enc),
    is_default: Boolean(row.is_default),
    last_sync_at: row.last_sync_at,
    last_sync_status: row.last_sync_status,
    last_sync_error: row.last_sync_error,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** Internal shape with decrypted credentials — never send this to the client. */
function withSecrets(row) {
  if (!row) return null;
  return {
    ...row,
    smtp_pass: row.smtp_pass_enc ? decrypt(row.smtp_pass_enc) : '',
    imap_pass: row.imap_pass_enc ? decrypt(row.imap_pass_enc) : '',
  };
}

function list(userId) {
  return getDb().prepare('SELECT * FROM email_accounts WHERE user_id = ? ORDER BY is_default DESC, id').all(userId);
}

function getById(userId, id) {
  return getDb().prepare('SELECT * FROM email_accounts WHERE user_id = ? AND id = ?').get(userId, id);
}

function getDefault(userId) {
  return getDb()
    .prepare('SELECT * FROM email_accounts WHERE user_id = ? ORDER BY is_default DESC, id LIMIT 1')
    .get(userId);
}

function listSyncable() {
  return getDb()
    .prepare('SELECT * FROM email_accounts WHERE imap_host IS NOT NULL AND imap_user IS NOT NULL AND imap_pass_enc IS NOT NULL')
    .all();
}

function create(userId, data) {
  const db = getDb();
  return db.transaction(() => {
    const isFirst = !db.prepare('SELECT 1 FROM email_accounts WHERE user_id = ?').get(userId);
    const makeDefault = isFirst || data.is_default;
    if (makeDefault) db.prepare('UPDATE email_accounts SET is_default = 0 WHERE user_id = ?').run(userId);
    const info = db
      .prepare(
        `INSERT INTO email_accounts (user_id, label, email_address, display_name, smtp_host, smtp_port, smtp_secure,
           smtp_user, smtp_pass_enc, imap_host, imap_port, imap_secure, imap_user, imap_pass_enc, is_default)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        data.label,
        data.email_address,
        data.display_name || null,
        data.smtp_host,
        data.smtp_port,
        data.smtp_secure ? 1 : 0,
        data.smtp_user,
        encrypt(data.smtp_pass),
        data.imap_host || null,
        data.imap_port || null,
        data.imap_secure ? 1 : 0,
        data.imap_user || null,
        data.imap_pass ? encrypt(data.imap_pass) : null,
        makeDefault ? 1 : 0
      );
    return getById(userId, info.lastInsertRowid);
  })();
}

/** Passwords are only replaced when a non-empty value is supplied. */
function update(userId, id, data) {
  const db = getDb();
  const existing = getById(userId, id);
  if (!existing) return null;
  return db.transaction(() => {
    if (data.is_default) db.prepare('UPDATE email_accounts SET is_default = 0 WHERE user_id = ?').run(userId);
    db.prepare(
      `UPDATE email_accounts SET label = ?, email_address = ?, display_name = ?, smtp_host = ?, smtp_port = ?,
         smtp_secure = ?, smtp_user = ?, smtp_pass_enc = ?, imap_host = ?, imap_port = ?, imap_secure = ?,
         imap_user = ?, imap_pass_enc = ?, is_default = ?, updated_at = ?
       WHERE user_id = ? AND id = ?`
    ).run(
      data.label,
      data.email_address,
      data.display_name || null,
      data.smtp_host,
      data.smtp_port,
      data.smtp_secure ? 1 : 0,
      data.smtp_user,
      data.smtp_pass ? encrypt(data.smtp_pass) : existing.smtp_pass_enc,
      data.imap_host || null,
      data.imap_port || null,
      data.imap_secure ? 1 : 0,
      data.imap_user || null,
      data.imap_host ? (data.imap_pass ? encrypt(data.imap_pass) : existing.imap_pass_enc) : null,
      data.is_default || existing.is_default ? 1 : 0,
      nowIso(),
      userId,
      id
    );
    return getById(userId, id);
  })();
}

function remove(userId, id) {
  const db = getDb();
  return db.transaction(() => {
    const row = getById(userId, id);
    if (!row) return false;
    db.prepare('DELETE FROM email_accounts WHERE user_id = ? AND id = ?').run(userId, id);
    if (row.is_default) {
      const next = db.prepare('SELECT id FROM email_accounts WHERE user_id = ? ORDER BY id LIMIT 1').get(userId);
      if (next) db.prepare('UPDATE email_accounts SET is_default = 1 WHERE id = ?').run(next.id);
    }
    return true;
  })();
}

function recordSync(id, status, error = null) {
  getDb()
    .prepare('UPDATE email_accounts SET last_sync_at = ?, last_sync_status = ?, last_sync_error = ? WHERE id = ?')
    .run(nowIso(), status, error, id);
}

module.exports = { toPublic, withSecrets, list, getById, getDefault, listSyncable, create, update, remove, recordSync };

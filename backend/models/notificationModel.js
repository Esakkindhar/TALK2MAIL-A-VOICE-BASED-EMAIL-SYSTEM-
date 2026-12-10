const { getDb, nowIso } = require('../config/database');

const toPublic = (r) => ({ ...r, is_read: Boolean(r.is_read) });

function create(userId, { type, title, message = '', link = null }) {
  const info = getDb()
    .prepare('INSERT INTO notifications (user_id, type, title, message, link, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, type, title, message, link, nowIso());
  return toPublic(getDb().prepare('SELECT * FROM notifications WHERE id = ?').get(info.lastInsertRowid));
}

function list(userId, { limit = 20, unreadOnly = false } = {}) {
  const rows = getDb()
    .prepare(
      `SELECT * FROM notifications WHERE user_id = ? ${unreadOnly ? 'AND is_read = 0' : ''}
       ORDER BY created_at DESC, id DESC LIMIT ?`
    )
    .all(userId, limit);
  const unread = getDb().prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0').get(userId).n;
  return { items: rows.map(toPublic), unread };
}

function markRead(userId, id) {
  return getDb().prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND id = ?').run(userId, id).changes > 0;
}

function markAllRead(userId) {
  return getDb().prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(userId).changes;
}

module.exports = { create, list, markRead, markAllRead };

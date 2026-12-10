const { getDb, nowIso } = require('../config/database');

function list(userId, q) {
  if (q) {
    const like = `%${q.replace(/[%_]/g, (c) => `\\${c}`)}%`;
    return getDb()
      .prepare(
        `SELECT * FROM contacts WHERE user_id = ?
           AND (name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR nickname LIKE ? ESCAPE '\\')
         ORDER BY name COLLATE NOCASE`
      )
      .all(userId, like, like, like);
  }
  return getDb().prepare('SELECT * FROM contacts WHERE user_id = ? ORDER BY name COLLATE NOCASE').all(userId);
}

function getById(userId, id) {
  return getDb().prepare('SELECT * FROM contacts WHERE user_id = ? AND id = ?').get(userId, id);
}

function findByEmail(userId, email) {
  return getDb().prepare('SELECT * FROM contacts WHERE user_id = ? AND email = ?').get(userId, email);
}

function create(userId, { name, email, nickname, notes }) {
  const info = getDb()
    .prepare('INSERT INTO contacts (user_id, name, email, nickname, notes) VALUES (?, ?, ?, ?, ?)')
    .run(userId, name, email, nickname || null, notes || null);
  return getById(userId, info.lastInsertRowid);
}

function update(userId, id, { name, email, nickname, notes }) {
  getDb()
    .prepare(
      `UPDATE contacts SET name = ?, email = ?, nickname = ?, notes = ?, updated_at = ?
       WHERE user_id = ? AND id = ?`
    )
    .run(name, email, nickname || null, notes || null, nowIso(), userId, id);
  return getById(userId, id);
}

function remove(userId, id) {
  return getDb().prepare('DELETE FROM contacts WHERE user_id = ? AND id = ?').run(userId, id).changes > 0;
}

/**
 * Resolves a spoken name to contacts. Exact full-name / nickname matches win;
 * otherwise first-name or partial word matches. Never fabricates addresses.
 */
function resolveName(userId, spokenName) {
  const target = String(spokenName || '').trim().toLowerCase();
  if (!target) return [];
  const all = list(userId);
  const exact = all.filter(
    (c) => c.name.toLowerCase() === target || (c.nickname && c.nickname.toLowerCase() === target)
  );
  if (exact.length) return exact;
  const targetWords = target.split(/\s+/);
  return all.filter((c) => {
    const words = `${c.name} ${c.nickname || ''}`.toLowerCase().split(/\s+/).filter(Boolean);
    return targetWords.every((tw) => words.some((w) => w === tw || (tw.length >= 3 && w.startsWith(tw))));
  });
}

module.exports = { list, getById, findByEmail, create, update, remove, resolveName };

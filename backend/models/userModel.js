const { getDb, nowIso } = require('../config/database');

function toPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    email_verified: Boolean(row.email_verified),
    profile_image: row.profile_image || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function findByEmail(email) {
  return getDb().prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim());
}

function findById(id) {
  return getDb().prepare('SELECT * FROM users WHERE id = ?').get(id);
}

/** Creates the user and their default settings row atomically. */
function create({ fullName, email, passwordHash }) {
  const db = getDb();
  const tx = db.transaction(() => {
    const info = db
      .prepare('INSERT INTO users (full_name, email, password_hash) VALUES (?, ?, ?)')
      .run(fullName, email.trim(), passwordHash);
    db.prepare('INSERT INTO user_settings (user_id) VALUES (?)').run(info.lastInsertRowid);
    return info.lastInsertRowid;
  });
  return findById(tx());
}

function updateProfile(id, { fullName, profileImage }) {
  const fields = [];
  const values = [];
  if (fullName !== undefined) {
    fields.push('full_name = ?');
    values.push(fullName);
  }
  if (profileImage !== undefined) {
    fields.push('profile_image = ?');
    values.push(profileImage);
  }
  if (!fields.length) return findById(id);
  fields.push('updated_at = ?');
  values.push(nowIso(), id);
  getDb().prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return findById(id);
}

function updatePassword(id, passwordHash) {
  getDb().prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(passwordHash, nowIso(), id);
}

function markVerified(id) {
  getDb().prepare('UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?').run(nowIso(), id);
}

module.exports = { toPublic, findByEmail, findById, create, updateProfile, updatePassword, markVerified };

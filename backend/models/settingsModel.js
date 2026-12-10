const { getDb, nowIso } = require('../config/database');

const BOOL_FIELDS = ['voice_enabled', 'continuous_listening', 'wake_word_enabled', 'auto_read_replies'];

function toPublic(row) {
  const out = { ...row };
  delete out.user_id;
  for (const f of BOOL_FIELDS) out[f] = Boolean(out[f]);
  return out;
}

function get(userId) {
  const db = getDb();
  let row = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId);
  if (!row) {
    db.prepare('INSERT OR IGNORE INTO user_settings (user_id) VALUES (?)').run(userId);
    row = db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userId);
  }
  return toPublic(row);
}

/** `patch` must already be validated; keys are whitelisted column names. */
function update(userId, patch) {
  const keys = Object.keys(patch);
  if (!keys.length) return get(userId);
  get(userId); // ensure row exists
  const sets = keys.map((k) => `${k} = ?`);
  const values = keys.map((k) => (BOOL_FIELDS.includes(k) ? (patch[k] ? 1 : 0) : patch[k]));
  getDb()
    .prepare(`UPDATE user_settings SET ${sets.join(', ')}, updated_at = ? WHERE user_id = ?`)
    .run(...values, nowIso(), userId);
  return get(userId);
}

module.exports = { get, update, BOOL_FIELDS };

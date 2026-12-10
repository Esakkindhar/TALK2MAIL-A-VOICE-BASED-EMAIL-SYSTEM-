const { getDb, nowIso } = require('../config/database');

function record(userId, { sessionId, transcript, intent, confidence, responseText }) {
  getDb()
    .prepare(
      `INSERT INTO voice_history (user_id, session_id, transcript, intent, confidence, response_text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(userId, sessionId || null, transcript, intent || null, confidence ?? null, responseText || null, nowIso());
}

function list(userId, limit = 20) {
  return getDb()
    .prepare('SELECT * FROM voice_history WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(userId, limit);
}

function clear(userId) {
  return getDb().prepare('DELETE FROM voice_history WHERE user_id = ?').run(userId).changes;
}

module.exports = { record, list, clear };

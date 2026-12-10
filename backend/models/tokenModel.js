const { getDb, nowIso } = require('../config/database');
const { sha256 } = require('../utils/crypto');

const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;

function createVerificationToken(userId, rawToken) {
  const db = getDb();
  const expires = new Date(Date.now() + VERIFY_TTL_MS).toISOString();
  db.transaction(() => {
    // Only the newest unused token is valid.
    db.prepare('DELETE FROM email_verification_tokens WHERE user_id = ? AND used_at IS NULL').run(userId);
    db.prepare('INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)').run(
      userId,
      sha256(rawToken),
      expires
    );
  })();
  return expires;
}

/** Returns { status: 'ok'|'invalid'|'expired'|'used', userId? } and consumes valid tokens. */
function consumeVerificationToken(rawToken) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM email_verification_tokens WHERE token_hash = ?').get(sha256(rawToken));
  if (!row) return { status: 'invalid' };
  if (row.used_at) return { status: 'used', userId: row.user_id };
  if (row.expires_at < nowIso()) return { status: 'expired', userId: row.user_id };
  db.prepare('UPDATE email_verification_tokens SET used_at = ? WHERE id = ?').run(nowIso(), row.id);
  return { status: 'ok', userId: row.user_id };
}

function revokeJwt(jti, userId, expiresAtSec) {
  getDb()
    .prepare('INSERT OR IGNORE INTO revoked_tokens (jti, user_id, expires_at) VALUES (?, ?, ?)')
    .run(jti, userId, new Date(expiresAtSec * 1000).toISOString());
}

function isJwtRevoked(jti) {
  return Boolean(getDb().prepare('SELECT 1 FROM revoked_tokens WHERE jti = ?').get(jti));
}

function purgeExpired() {
  const now = nowIso();
  const db = getDb();
  db.prepare('DELETE FROM revoked_tokens WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM email_verification_tokens WHERE expires_at < ? AND used_at IS NULL').run(now);
}

module.exports = { createVerificationToken, consumeVerificationToken, revokeJwt, isJwtRevoked, purgeExpired };

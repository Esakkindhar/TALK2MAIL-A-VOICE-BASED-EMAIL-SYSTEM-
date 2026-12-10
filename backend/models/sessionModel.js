// Persistent voice-assistant composition sessions (confirmation state machine).
const crypto = require('crypto');
const { getDb, nowIso } = require('../config/database');

const STATES = [
  'IDLE',
  'LISTENING',
  'PROCESSING',
  'COMPOSING',
  'REVIEW',
  'AWAITING_CONFIRMATION',
  'SENDING',
  'SENT',
  'FAILED',
  'CANCELLED',
];

const EMPTY_DRAFT = () => ({ to: [], cc: [], bcc: [], subject: '', body: '', tone: 'neutral', topic: '' });

function hydrate(row) {
  if (!row) return null;
  let draft;
  let pending = null;
  try {
    draft = { ...EMPTY_DRAFT(), ...JSON.parse(row.draft_json || '{}') };
  } catch {
    draft = EMPTY_DRAFT();
  }
  try {
    pending = row.pending_json ? JSON.parse(row.pending_json) : null;
  } catch {
    pending = null;
  }
  return {
    id: row.id,
    user_id: row.user_id,
    state: row.state,
    draft,
    draft_version: row.draft_version,
    pending,
    sent_email_id: row.sent_email_id,
    last_error: row.last_error,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function create(userId) {
  const id = crypto.randomUUID();
  getDb()
    .prepare('INSERT INTO assistant_sessions (id, user_id, state, draft_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, userId, 'IDLE', JSON.stringify(EMPTY_DRAFT()), nowIso(), nowIso());
  return get(userId, id);
}

function get(userId, id) {
  return hydrate(getDb().prepare('SELECT * FROM assistant_sessions WHERE user_id = ? AND id = ?').get(userId, id));
}

/** Persists the full session. Bumps draft_version when the draft content changes. */
function save(session, { draftChanged = false } = {}) {
  if (!STATES.includes(session.state)) throw new Error(`Invalid assistant state ${session.state}`);
  const version = draftChanged ? session.draft_version + 1 : session.draft_version;
  getDb()
    .prepare(
      `UPDATE assistant_sessions SET state = ?, draft_json = ?, draft_version = ?, pending_json = ?,
         sent_email_id = ?, last_error = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(
      session.state,
      JSON.stringify(session.draft),
      version,
      session.pending ? JSON.stringify(session.pending) : null,
      session.sent_email_id || null,
      session.last_error || null,
      nowIso(),
      session.id,
      session.user_id
    );
  session.draft_version = version;
  return session;
}

/**
 * Compare-and-swap state transition used to guarantee a single send per confirmation.
 * Returns true only for the caller that won the transition.
 */
function transition(userId, id, from, to, extra = {}) {
  const fromList = Array.isArray(from) ? from : [from];
  const placeholders = fromList.map(() => '?').join(',');
  const params = [to, extra.last_error ?? null, extra.sent_email_id ?? null, nowIso(), userId, id, ...fromList];
  return (
    getDb()
      .prepare(
        `UPDATE assistant_sessions SET state = ?, last_error = ?, sent_email_id = COALESCE(?, sent_email_id), updated_at = ?
         WHERE user_id = ? AND id = ? AND state IN (${placeholders})`
      )
      .run(...params).changes === 1
  );
}

function purgeOld(days = 7) {
  getDb()
    .prepare('DELETE FROM assistant_sessions WHERE updated_at < ?')
    .run(new Date(Date.now() - days * 864e5).toISOString());
}

module.exports = { STATES, EMPTY_DRAFT, create, get, save, transition, purgeOld };

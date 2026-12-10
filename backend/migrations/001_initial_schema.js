// Initial schema. Migrations are additive only — never DROP user tables here.
const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";

module.exports = {
  id: 1,
  name: 'initial_schema',
  up: `
    CREATE TABLE IF NOT EXISTS users (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name       TEXT    NOT NULL,
      email           TEXT    NOT NULL COLLATE NOCASE UNIQUE,
      password_hash   TEXT    NOT NULL,
      email_verified  INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0,1)),
      profile_image   TEXT,
      created_at      TEXT    NOT NULL DEFAULT ${NOW},
      updated_at      TEXT    NOT NULL DEFAULT ${NOW}
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id               INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      preferred_language    TEXT    NOT NULL DEFAULT 'en-IN',
      voice_enabled         INTEGER NOT NULL DEFAULT 1 CHECK (voice_enabled IN (0,1)),
      voice_language        TEXT    NOT NULL DEFAULT 'en-IN',
      speech_rate           REAL    NOT NULL DEFAULT 1.0 CHECK (speech_rate BETWEEN 0.5 AND 2.0),
      speech_pitch          REAL    NOT NULL DEFAULT 1.0 CHECK (speech_pitch BETWEEN 0.0 AND 2.0),
      voice_name            TEXT,
      continuous_listening  INTEGER NOT NULL DEFAULT 0 CHECK (continuous_listening IN (0,1)),
      wake_word_enabled     INTEGER NOT NULL DEFAULT 0 CHECK (wake_word_enabled IN (0,1)),
      wake_word             TEXT    NOT NULL DEFAULT 'hey voicemail',
      auto_read_replies     INTEGER NOT NULL DEFAULT 1 CHECK (auto_read_replies IN (0,1)),
      updated_at            TEXT    NOT NULL DEFAULT ${NOW}
    );

    CREATE TABLE IF NOT EXISTS email_accounts (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label            TEXT    NOT NULL DEFAULT 'Primary',
      email_address    TEXT    NOT NULL COLLATE NOCASE,
      display_name     TEXT,
      smtp_host        TEXT    NOT NULL,
      smtp_port        INTEGER NOT NULL,
      smtp_secure      INTEGER NOT NULL DEFAULT 0,
      smtp_user        TEXT    NOT NULL,
      smtp_pass_enc    TEXT    NOT NULL,
      imap_host        TEXT,
      imap_port        INTEGER,
      imap_secure      INTEGER NOT NULL DEFAULT 1,
      imap_user        TEXT,
      imap_pass_enc    TEXT,
      is_default       INTEGER NOT NULL DEFAULT 0,
      last_sync_at     TEXT,
      last_sync_status TEXT,
      last_sync_error  TEXT,
      created_at       TEXT    NOT NULL DEFAULT ${NOW},
      updated_at       TEXT    NOT NULL DEFAULT ${NOW},
      UNIQUE (user_id, email_address)
    );
    CREATE INDEX IF NOT EXISTS idx_email_accounts_user ON email_accounts(user_id);

    CREATE TABLE IF NOT EXISTS emails (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      account_id         INTEGER REFERENCES email_accounts(id) ON DELETE SET NULL,
      folder             TEXT    NOT NULL CHECK (folder IN ('inbox','sent','drafts','trash')),
      previous_folder    TEXT,
      source             TEXT    NOT NULL DEFAULT 'local' CHECK (source IN ('local','imap')),
      provider_mailbox   TEXT,
      provider_uid       INTEGER,
      message_id         TEXT,
      in_reply_to        TEXT,
      references_header  TEXT,
      thread_parent_id   INTEGER REFERENCES emails(id) ON DELETE SET NULL,
      from_name          TEXT,
      from_address       TEXT,
      to_addresses       TEXT    NOT NULL DEFAULT '[]',
      cc_addresses       TEXT    NOT NULL DEFAULT '[]',
      bcc_addresses      TEXT    NOT NULL DEFAULT '[]',
      subject            TEXT    NOT NULL DEFAULT '',
      body_text          TEXT    NOT NULL DEFAULT '',
      body_html          TEXT,
      is_read            INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0,1)),
      is_starred         INTEGER NOT NULL DEFAULT 0 CHECK (is_starred IN (0,1)),
      status             TEXT    NOT NULL DEFAULT 'draft'
                           CHECK (status IN ('draft','sending','sent','failed','received')),
      error_message      TEXT,
      client_request_id  TEXT,
      created_via        TEXT    NOT NULL DEFAULT 'manual' CHECK (created_via IN ('manual','voice','sync')),
      sent_at            TEXT,
      received_at        TEXT,
      deleted_at         TEXT,
      created_at         TEXT    NOT NULL DEFAULT ${NOW},
      updated_at         TEXT    NOT NULL DEFAULT ${NOW}
    );
    CREATE INDEX IF NOT EXISTS idx_emails_user_folder ON emails(user_id, folder, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_emails_user_read ON emails(user_id, folder, is_read);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_emails_client_request
      ON emails(user_id, client_request_id) WHERE client_request_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_emails_provider_uid
      ON emails(account_id, provider_mailbox, provider_uid) WHERE provider_uid IS NOT NULL;

    CREATE TABLE IF NOT EXISTS attachments (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      email_id       INTEGER NOT NULL REFERENCES emails(id) ON DELETE CASCADE,
      user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      original_name  TEXT    NOT NULL,
      stored_name    TEXT    NOT NULL UNIQUE,
      mime_type      TEXT    NOT NULL,
      size_bytes     INTEGER NOT NULL,
      created_at     TEXT    NOT NULL DEFAULT ${NOW}
    );
    CREATE INDEX IF NOT EXISTS idx_attachments_email ON attachments(email_id);

    CREATE TABLE IF NOT EXISTS contacts (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name        TEXT    NOT NULL,
      email       TEXT    NOT NULL COLLATE NOCASE,
      nickname    TEXT,
      notes       TEXT,
      created_at  TEXT    NOT NULL DEFAULT ${NOW},
      updated_at  TEXT    NOT NULL DEFAULT ${NOW},
      UNIQUE (user_id, email)
    );
    CREATE INDEX IF NOT EXISTS idx_contacts_user_name ON contacts(user_id, name);

    CREATE TABLE IF NOT EXISTS notifications (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type        TEXT    NOT NULL,
      title       TEXT    NOT NULL,
      message     TEXT    NOT NULL DEFAULT '',
      link        TEXT,
      is_read     INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0,1)),
      created_at  TEXT    NOT NULL DEFAULT ${NOW}
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);

    CREATE TABLE IF NOT EXISTS voice_history (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_id     TEXT,
      transcript     TEXT    NOT NULL,
      intent         TEXT,
      confidence     REAL,
      response_text  TEXT,
      created_at     TEXT    NOT NULL DEFAULT ${NOW}
    );
    CREATE INDEX IF NOT EXISTS idx_voice_history_user ON voice_history(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash  TEXT    NOT NULL UNIQUE,
      expires_at  TEXT    NOT NULL,
      used_at     TEXT,
      created_at  TEXT    NOT NULL DEFAULT ${NOW}
    );
    CREATE INDEX IF NOT EXISTS idx_verification_user ON email_verification_tokens(user_id);

    CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti         TEXT PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assistant_sessions (
      id             TEXT    PRIMARY KEY,
      user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      state          TEXT    NOT NULL DEFAULT 'IDLE' CHECK (state IN
                       ('IDLE','LISTENING','PROCESSING','COMPOSING','REVIEW',
                        'AWAITING_CONFIRMATION','SENDING','SENT','FAILED','CANCELLED')),
      draft_json     TEXT    NOT NULL DEFAULT '{}',
      draft_version  INTEGER NOT NULL DEFAULT 0,
      pending_json   TEXT,
      sent_email_id  INTEGER REFERENCES emails(id) ON DELETE SET NULL,
      last_error     TEXT,
      created_at     TEXT    NOT NULL DEFAULT ${NOW},
      updated_at     TEXT    NOT NULL DEFAULT ${NOW}
    );
    CREATE INDEX IF NOT EXISTS idx_assistant_sessions_user ON assistant_sessions(user_id, updated_at DESC);
  `,
};

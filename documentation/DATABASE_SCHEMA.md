# Database Schema (SQLite via better-sqlite3)

- File: `backend/data/voicemail.db` (`DATABASE_PATH`). Pragmas: `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`.
- Timestamps are ISO-8601 UTC strings (`2026-11-25T16:00:00.000Z`).
- All queries are parameterized prepared statements. Every private table carries `user_id`, and every query filters on the authenticated user.

## Migrations
`backend/migrations/NNN_name.js`, registered in `migrations/index.js`. On startup, `config/database.js` creates `schema_migrations` and applies each unapplied migration inside its own transaction. Migrations are **additive only**: startup never drops or truncates user data. To add a change, create `002_…js` with an `up` (SQL string or function) and append it to the index. Run `npm run migrate` to apply without starting the server.

## Tables
| Table | Purpose | Key columns / constraints |
|---|---|---|
| `users` | Accounts | `email` UNIQUE COLLATE NOCASE, `password_hash` (bcrypt), `email_verified`, `profile_image` |
| `user_settings` | 1:1 preferences | PK/FK `user_id`; `preferred_language`, `voice_enabled`, `voice_language` (default `en-IN`), `speech_rate` CHECK 0.5–2, `speech_pitch` CHECK 0–2, `voice_name`, `continuous_listening`, `wake_word_enabled`, `wake_word`, `auto_read_replies` |
| `email_accounts` | Provider SMTP/IMAP accounts | FK `user_id`; UNIQUE (`user_id`,`email_address`); `smtp_pass_enc`, `imap_pass_enc` (AES-256-GCM `v1:iv:tag:data`); `is_default`; `last_sync_*` |
| `emails` | All mail records | FK `user_id`, `account_id`; `folder` CHECK (inbox, sent, drafts, trash); `previous_folder`; `source` CHECK (local, imap); `provider_mailbox`, `provider_uid`; `message_id`, `in_reply_to`, `references_header`, `thread_parent_id`; address lists as JSON; `status` CHECK (draft, sending, sent, failed, received); `client_request_id`; `created_via` (manual, voice, sync) |
| `attachments` | Files on disk under `uploads/attachments` | FK `email_id` ON DELETE CASCADE; `stored_name` UNIQUE (random UUID) |
| `contacts` | Address book | UNIQUE (`user_id`, `email`) |
| `notifications` | In-app notifications | `type`, `title`, `message`, `link`, `is_read` |
| `voice_history` | Recognised command text (never audio) | `transcript`, `intent`, `confidence`, `response_text` |
| `email_verification_tokens` | Email verification | `token_hash` UNIQUE (SHA-256 of the emailed token), `expires_at` (24 h), `used_at` |
| `revoked_tokens` | Logged-out JWT ids | PK `jti`, `expires_at` (purged hourly) |
| `assistant_sessions` | Voice confirmation state machine | PK UUID, `state` CHECK (10 states), `draft_json`, `draft_version`, `pending_json`, `sent_email_id`, `last_error` |
| `schema_migrations` | Applied migrations | `id`, `name`, `applied_at` |

## Indexes
`idx_emails_user_folder (user_id, folder, created_at DESC)`, `idx_emails_user_read`,
`uq_emails_client_request (user_id, client_request_id)` (partial unique index; prevents duplicate sends),
`uq_emails_provider_uid (account_id, provider_mailbox, provider_uid)` (partial unique index; makes IMAP sync idempotent),
plus indexes on attachments, contacts, notifications, voice history, verification tokens and sessions.

## Integrity guarantees
- **Single send:** `assistant_sessions` uses compare-and-swap (`UPDATE … WHERE state='AWAITING_CONFIRMATION'`), drafts use `claimDraftForSending`, and direct sends are deduplicated by the unique `client_request_id`.
- **Failed sends** move to `drafts` with `status='failed'` and the provider error. They are never stored as sent.
- **Deleting a user** cascades to all of their rows.

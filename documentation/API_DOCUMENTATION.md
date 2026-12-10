# API Documentation

Base URL: `http://localhost:5000/api`. All bodies are JSON unless marked *multipart*.
Authenticated routes need `Authorization: Bearer <JWT>`.

## Response envelope
```json
{ "success": true, "data": { }, "meta": { } }
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "…", "details": { "fields": { "to": "…" } } } }
```
| Status | Typical codes |
|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_JSON`, `UPLOAD_ERROR` |
| 401 | `UNAUTHORIZED`, `TOKEN_INVALID`, `TOKEN_EXPIRED`, `TOKEN_REVOKED`, `INVALID_CREDENTIALS` |
| 403 | `EMAIL_NOT_VERIFIED`, `FORBIDDEN` |
| 404 | `NOT_FOUND` (also returned for other users' resources) |
| 409 | `EMAIL_TAKEN`, `DUPLICATE_SUBMISSION`, `NOT_AWAITING_CONFIRMATION`, `DRAFT_CHANGED` |
| 429 | `RATE_LIMITED` |
| 502 | `SEND_FAILED`, `IMAP_SYNC_FAILED`, `NLP_BAD_RESPONSE` |
| 503 / 504 | `SMTP_NOT_CONFIGURED`, `NLP_UNAVAILABLE` / `NLP_TIMEOUT` |

## Health
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | – | Database, NLP reachability (`status`: ok / degraded / error), SMTP configured |
| GET | `/health/smtp` | ✓ | Live SMTP connection check of the system sender |

## Authentication
| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/auth/register` | `full_name, email, password` | 201 → `{ user, token, verification: { email_sent, reason?, dev_verification_url? } }`. Password: 8+ chars with upper, lower and digit. `dev_verification_url` appears only in non-production when SMTP fails |
| POST | `/auth/login` | `email, password` | → `{ user, token, settings }` |
| POST | `/auth/logout` | – | Revokes the current JWT (`jti`) |
| GET | `/auth/me` | – | → `{ user, settings, require_email_verification }` |
| POST | `/auth/verify-email` | `token` | 410 `TOKEN_EXPIRED` after 24 h |
| POST | `/auth/resend-verification` | – | |
| POST | `/auth/change-password` | `current_password, new_password` | |

## Emails
| Method | Path | Description |
|---|---|---|
| GET | `/emails?folder=inbox\|sent\|drafts\|trash&q=&from=&unread=true&starred=true&source=local\|imap&page=1&limit=20` | List. `meta.pagination`, `meta.inbox_sync` |
| GET | `/emails/stats` | Folder counts, sent last 7 days, sent by voice, recent activity |
| GET | `/emails/:id` | Full email incl. `body_text`, `attachments[]` |
| POST | `/emails/send` *(multipart or JSON)* | `to, cc, bcc` (array of `{name,email}`, JSON string or comma list), `subject, body, confirmed=true` (**required**), `client_request_id` (idempotency), `draft_id`, `attachments[]` (≤5 × 10 MB). 201 → `{ email, delivery: { status, via, accepted, rejected } }`. SMTP failure → 502 `SEND_FAILED`; the email is kept in Drafts with `status: failed` |
| POST | `/emails/draft` *(multipart or JSON)* | Create (`id` omitted) or update (`id`) a draft |
| PUT | `/emails/:id` | `is_read`, `is_starred`, `restore: true` (from Trash), or draft fields `to, cc, bcc, subject, body` |
| DELETE | `/emails/:id` | Moves to Trash. In Trash, requires `?permanent=true` |
| DELETE | `/emails/trash` | Empty Trash permanently |
| GET | `/emails/:id/compose-template?mode=reply\|reply_all\|forward` | Server-built recipients, subject and quoted body |
| POST | `/emails/:id/reply` | `body, confirmed=true`, optional `to, cc, bcc, subject, reply_all`. Sets `In-Reply-To` / `References` |
| POST | `/emails/:id/forward` | `to, body, confirmed=true`, `include_attachments` (default true) |
| GET | `/emails/:id/attachments/:attachmentId` | Download (owner only) |
| DELETE | `/emails/:id/attachments/:attachmentId` | Remove an attachment from a draft |
| POST | `/emails/sync` | IMAP sync of all of the user's IMAP accounts. 400 `imap_not_configured` if none |

## NLP / voice assistant
| Method | Path | Description |
|---|---|---|
| POST | `/nlp/process` | `{ transcript, session_id?, draft?, selection?: { contact_id }, context_email_id? }` → `{ session, reply, speak[], action, nlp: { intent, confidence, entities } }`. **Never sends mail.** |
| POST | `/nlp/confirm` *(multipart or JSON)* | `{ session_id, confirm: true, draft_version?, attachments[] }`. Sends only from `AWAITING_CONFIRMATION`, exactly once |
| POST | `/nlp/sessions` | New session |
| GET | `/nlp/sessions/:id` | Get session |
| PUT | `/nlp/sessions/:id/draft` | `{ draft }`. Sync on-screen edits; a reviewed email returns to `REVIEW` |
| POST | `/nlp/sessions/:id/request-confirmation` | Move a complete draft to `AWAITING_CONFIRMATION` |
| POST | `/nlp/sessions/:id/cancel` | Cancel |
| GET / DELETE | `/nlp/history` | Voice command history (text only) |

`action.type` values: `execute_send` (the client should call `/nlp/confirm`), `read_draft`, `read_email`, `navigate { to }`, `confirm_delete { email }`, `offer_save_contact { name, email }`, `draft_saved { email_id }`, `cancelled`.

Session `state`: `IDLE, COMPOSING, REVIEW, AWAITING_CONFIRMATION, SENDING, SENT, FAILED, CANCELLED` (`LISTENING` and `PROCESSING` are client-side). `pending.type`: `recipient, recipient_email, select_contact, message, subject, read_offer, send_confirm`.

## Contacts
`GET /contacts?q=` · `POST /contacts {name, email, nickname?, notes?}` · `PUT /contacts/:id` · `DELETE /contacts/:id` (409 `CONTACT_EXISTS` on duplicate email)

## Profile & settings
| Method | Path | Body |
|---|---|---|
| GET | `/profile` | → `{ user, settings, email_accounts[], system_smtp_configured }` |
| PUT | `/profile` | `full_name`, `remove_profile_image` |
| POST | `/profile/avatar` *(multipart)* | `avatar` (PNG/JPEG/WebP/GIF ≤ 2 MB) |
| GET / PUT | `/settings` | `preferred_language, voice_language` (BCP-47), `voice_enabled, continuous_listening, wake_word_enabled, auto_read_replies` (bool), `speech_rate` (0.5–2), `speech_pitch` (0–2), `voice_name`, `wake_word` (2+ words) |

## Email accounts
`GET /accounts` · `POST /accounts` · `PUT /accounts/:id` · `DELETE /accounts/:id` · `POST /accounts/:id/test` (live SMTP + IMAP check) · `POST /accounts/:id/sync`

Body fields: `label, email_address, display_name, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass, imap_host, imap_port, imap_secure, imap_user, imap_pass, is_default`. Passwords are write-only: responses contain only `has_smtp_password` / `has_imap_password`.

## Notifications
`GET /notifications?limit=&unread=true` (`meta.unread`) · `PUT /notifications/:id/read` · `PUT /notifications/read-all`

Real-time: connect Socket.IO to `http://localhost:5000` with `auth: { token }`. Events: `notification`, `inbox:updated`.

## Rate limits
300 requests/min per IP overall; 20 per 15 min on auth endpoints; 60 voice commands/min and 20 sends/min per user.

---
# NLP engine API (`http://127.0.0.1:5001`)
| Method | Path | Body |
|---|---|---|
| GET | `/health` | – |
| GET | `/api/intents` | – |
| POST | `/api/process` | `{ text, context?: { state, pending, has_draft } }` → `{ success, intent, confidence, entities, missing[], requires_confirmation }` |
| POST | `/api/generate` | `{ mode: "compose", message, topic?, tone?, sender_name?, recipient_name? }` or `{ mode: "rewrite", body, tone }` → `{ body, subject? }` |

Tones: `neutral, professional, friendly, concise, urgent`. Errors: `INVALID_JSON, INVALID_CONTENT_TYPE, MISSING_TEXT, TEXT_TOO_LONG, UNSUPPORTED_TONE, UNSUPPORTED_MODE, NLP_PROCESSING_ERROR`.

Example:
```json
POST /api/process {"text":"Tell Rahul that the meeting is postponed to Monday."}
{
  "success": true, "intent": "compose_email", "confidence": 0.82,
  "entities": { "recipients": [{"name": "Rahul"}], "message": "The meeting is postponed to Monday.",
                "subject_suggestion": "Meeting Postponement", "date": "2026-11-30", "cc": [], "bcc": [] },
  "missing": [], "requires_confirmation": true
}
```

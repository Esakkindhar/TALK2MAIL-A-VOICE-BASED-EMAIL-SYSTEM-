# Project Progress Record

Use this to continue development without changing the established architecture.

## Status: all 12 phases complete
| Phase | Status |
|---|---|
| 1 Architecture & structure | ✅ |
| 2 Database schema & backend foundation | ✅ migrations/001 |
| 3 Authentication | ✅ register, login, JWT + revocation, verification, password change |
| 4 Python NLP engine | ✅ command / semantic / entity modules, Flask, 50 tests |
| 5 Frontend foundation & landing | ✅ |
| 6 Voice recognition & TTS | ✅ useSpeechRecognition (single implementation), SpeechContext |
| 7 Compose & confirmation workflow | ✅ server-side state machine (assistantService.js) |
| 8 Inbox, Sent, Drafts, Trash, reply/forward | ✅ MailboxView shared by four pages |
| 9 Provider integration | ✅ Nodemailer SMTP, ImapFlow IMAP, per-user encrypted accounts |
| 10 Profile, settings, notifications | ✅ Socket.IO push |
| 11 Integration testing | ✅ 123 automated tests across 4 suites |
| 12 Build & ZIP | ✅ |

## Architectural decisions (keep these)
- **Server owns the send decision.** `/api/nlp/process` never sends. A "yes" while `AWAITING_CONFIRMATION` returns `execute_send`, the client calls `/api/nlp/confirm`, and the server transitions with compare-and-swap.
- **One send pipeline:** `emailService.sendAndRecord` handles manual sends, drafts, replies, forwards and voice sends.
- **NLP dependency direction:** `utils ← entity_extraction ← command_processor`; `utils ← semantic_processor`; `services/nlp_pipeline` imports the processors; `app.py` imports the pipeline. There are no cycles.
- **Names are never turned into addresses:** resolution happens only against `contacts`.
- **Inbox shows only IMAP-synced mail** (`source='imap'`). Local records are labelled separately.
- **Frontend API access only via `src/services/api.js`.** Speech recognition only via `useSpeechRecognition`.

## Ideas for future work
- OAuth2 (Gmail API / Microsoft Graph) instead of app passwords.
- HTML email rendering in a sandboxed iframe (the reader currently shows the text part).
- More NLP coverage (e.g. scheduling "send it tomorrow at 9", multilingual parsing — recognition already supports multiple languages, but parsing is English-only).
- Server-side TTS for browsers without voices.

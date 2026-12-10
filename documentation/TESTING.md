# Testing

Every result below was produced by actually running the suites (last run on 25 Nov 2026: Linux, Node 22.23, Python 3.13.18, Chrome headless). Windows 11 was **not** available in the build environment. The project avoids OS-specific code and documents the Windows-specific steps, but you should run the suites on your machine to confirm.

| Suite | Command | Result |
|---|---|---|
| NLP unit + HTTP | `cd nlp-engine && python -m pip install -r requirements-dev.txt && python -m pytest -q` | **50 passed** |
| Backend unit + integration | `cd backend && npm test` | **49 passed** |
| Frontend unit | `cd frontend && npm test` | **5 passed** |
| Browser end-to-end | `cd frontend && npm run test:e2e` | **19 passed** |
| CSS coverage | `cd frontend && npm run check:css` | 346/346 classes defined |
| Production build | `cd frontend && npm run build` | success |
| Native SQLite binding | `cd backend && npm run check:sqlite` | `SQLite binding working` |

## What the suites cover
**NLP (`nlp-engine/tests/test_nlp.py`)** — the specification's commands ("Send an email to Rahul.", "Tell Alex that I will attend the meeting.", "Change the subject.", "Add Priya in CC.", "Read the email.", "Cancel the email.", "Confirm sending."). Also: multi-recipient + CC/BCC + date/time, spoken addresses, pronoun → second-person conversion, ask/remind phrasing, subject rules, tone rewrite, mailbox commands, strict confirmation (unrelated speech is never a "yes"), invalid input, and the Flask error handlers.

**Backend (`backend/tests/*.test.js`)** — each file boots an isolated temp database and a **real SMTP server** (smtp-server). The email tests also start a **real IMAP server** (hoodiecrow-imap), and the assistant tests start the **real Python NLP process**.
- `auth`: schema, validation, bcrypt hashing, verification email actually delivered, duplicate accounts, JWT missing/malformed/expired/forged, logout revocation, password change, invalid JSON.
- `emails`: confirmation required, validation, real delivery with CC/BCC/attachment (BCC hidden from headers), duplicate `client_request_id`, **3 parallel identical requests → exactly 1 delivery**, blocked file types, search/pagination, cross-user isolation (404), drafts lifecycle, SMTP rejection and SMTP-down failures kept as drafts and never reported as sent, reply threading headers, forward with attachments, trash/restore/permanent delete, IMAP sync (real fetch, idempotent, read flags, sender filter), sending via a personal account.
- `assistant` (React-less integration Node → Python → Node → SQLite → SMTP): the specification's full dialogue, unrelated speech ignored, confirm refused unless awaiting, draft-version re-confirmation, subject correction keeps the body, CC keeps the primary recipient, tone change, ambiguous and unknown names, cancel, voice save-draft, navigation actions, history, session privacy, NLP outage → 503 with the backend still healthy.
- `profile`: contacts CRUD + scoping, settings validation + persistence in SQLite, avatar upload, encrypted provider passwords never returned, notifications, migrations re-run safely, SQL-injection strings treated as data.

**Frontend unit (`frontend/tests/components.test.jsx`)** — VoiceButton (unsupported browser, interim/final transcript, en-IN default, permission-denied message), EmailPreview missing-field flags, and the ProtectedRoute redirect.

**End-to-end (`frontend/tests/e2e/run-e2e.mjs`)** starts its own NLP, backend, Vite and SMTP capture on ports 5150/5151/5180/2626 and drives real Chrome. It covers the landing page, the protected-route redirect, registration with validation, the verification email and link, the dashboard, contacts, a typed command → NLP → generated email → confirm → SMTP delivery, the voice flow, manual compose with an attachment and the confirmation dialog, drafts, Sent search and reader, reply threading, Trash, the IMAP notice, assistant navigation, settings persistence, profile account validation, mobile layout (no horizontal overflow, drawer menu), logout and wrong-password login, and **zero browser console errors**. Set `CHROME_PATH` if Chrome is not in a standard location.

## Honest limitations of automated testing
- **Real microphone input** cannot be automated. The E2E voice test injects a scripted `SpeechRecognition` object so the real VoiceButton → assistant → server pipeline runs, but actual recognition accuracy depends on the browser's speech service. Test it manually in Chrome or Edge.
- **Real providers (Gmail, Outlook):** SMTP and IMAP were tested against real protocol servers running locally, not against Gmail or Outlook, because no credentials were available. Configure your account and use **Profile → Test connection** to verify it.
- **Text-to-speech audio** output is not asserted; only the controls and the call flow are tested.

## Manual test checklist (with real credentials)
1. Configure SMTP (Setup Guide §6), restart the backend, register, and click the emailed link.
2. Add contacts, then on Compose say: "Send an email to <name> saying the report is ready" → "yes" (hear it) → "yes" (send). Check the recipient's inbox.
3. Add an IMAP account, press Sync, open an email, press Read aloud, then Reply.
4. Deny microphone permission and confirm the error message; try Firefox and confirm the unsupported notice.

# VoiceMail – AI-Powered Voice Email Assistant

Compose, review, hear and send email by speaking naturally.

> “Send an email to Rahul explaining that I completed the project and will submit the report tomorrow.”

VoiceMail captures your speech in the browser and sends the transcript to a Python NLP engine. The engine recognises the intent and extracts the recipient, CC/BCC, subject and message. VoiceMail then builds a structured email, reads it back on request, and sends it only after you clearly confirm. It reports the real delivery result.

| Layer | Stack | Port |
|---|---|---|
| Frontend | React 19, Vite 7, React Router 7, Axios, Web Speech API, SpeechSynthesis, Socket.IO client | `5173` |
| Backend | Node.js 22, Express 4, better-sqlite3 12, JWT, bcrypt, Nodemailer, ImapFlow, Socket.IO, Multer | `5000` |
| NLP engine | Python 3.13, Flask 3, Waitress | `5001` |
| Database | SQLite (WAL mode, versioned migrations) | file: `backend/data/voicemail.db` |

## Quick start (Windows 11, three terminals)

Prerequisites: **Node.js 22 LTS**, **Python 3.13+**, and **Google Chrome or Microsoft Edge** (both are needed for speech recognition). See [documentation/SETUP_GUIDE.md](documentation/SETUP_GUIDE.md) for details and troubleshooting.

```powershell
# Terminal 1 – Backend  (first run creates backend\.env with random secrets)
cd backend
npm install
npm run dev

# Terminal 2 – NLP engine
cd nlp-engine
python -m pip install -r requirements.txt
python app.py

# Terminal 3 – Frontend
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**, create an account and add a few contacts. Then press **Compose** or **Assistant** and speak.

### Sending real email
Edit `backend\.env` and set `SMTP_*` / `EMAIL_FROM` (Gmail: `smtp.gmail.com`, port `465`, `SMTP_SECURE=true`, plus a 16-character **App Password**). Alternatively, each user can add their own SMTP + IMAP account under **Profile → Email accounts**.

To try everything without real credentials, run the local SMTP catcher with `cd backend && npm run smtp:dev`. Then set `SMTP_HOST=127.0.0.1`, `SMTP_PORT=2525`. Messages are printed in that terminal and **not** delivered.

## Features
- **Voice and text commands:** compose, send, read, reply, forward, delete, search, cancel, confirm, reject, save draft, change subject/CC/BCC/body, change tone.
- **NLP engine:** separate command, semantic and entity-extraction modules. It extracts recipients, CC, BCC, subject, message, date, time, tone and important entities, and understands spoken addresses ("rahul at example dot com"). It **never invents an email address from a name**: ambiguous names prompt a choice, and unknown names prompt for an address.
- **Confirmation state machine** (`IDLE → LISTENING → PROCESSING → COMPOSING → REVIEW → AWAITING_CONFIRMATION → SENDING → SENT | FAILED | CANCELLED`), enforced on the server:
  - Nothing is sent without confirmation.
  - Unrelated speech is never treated as a "yes".
  - Edits after review require a fresh confirmation (draft versioning).
  - Duplicate sends are blocked atomically.
  - Failures are never reported as success; failed emails are kept in Drafts.
- **Email workspace:** Inbox (real IMAP sync), Sent, Drafts, Trash (restore / permanent delete), search, filters, pagination, read/unread, star, reply, reply-all, forward (with attachments), and attachments up to 10 MB.
- **Text-to-speech:** read drafts and received emails, with pause/resume/stop, rate, pitch, voice and language.
- **Wake word:** a configurable phrase. It works only while the tab is open and visible; browsers do not allow background listening.
- **Accounts:** registration, email verification, bcrypt, JWT with server-side logout (token revocation), profile and avatar, persistent settings, and real-time notifications over Socket.IO.
- **Security:** parameterized SQL, per-user data scoping, rate limiting, Helmet, CORS allow-list, upload restrictions, AES-256-GCM encryption of provider passwords, and secret-free logs.

## Tests (all executed — see documentation/TESTING.md)

| Suite | Command | Result |
|---|---|---|
| NLP engine (pytest) | `cd nlp-engine && python -m pip install -r requirements-dev.txt && python -m pytest -q` | 50 passed |
| Backend + integration (node:test, real SMTP / IMAP / NLP) | `cd backend && npm test` | 49 passed |
| Frontend unit (Vitest) | `cd frontend && npm test` | 5 passed |
| Browser E2E (real Chrome, full stack) | `cd frontend && npm run test:e2e` | 19 passed |
| CSS coverage | `cd frontend && npm run check:css` | all 346 classes defined |
| Production build | `cd frontend && npm run build` | succeeds |

## Project layout
```
VoiceMail/
├── frontend/      React app (components, pages, hooks, context, services/api.js)
├── backend/       Express API (config, migrations, models, controllers, routes, services, tests)
├── nlp-engine/    Flask NLP (processors/, services/nlp_pipeline.py, utils/, tests/)
└── documentation/ API, database, setup, testing and progress docs
```

## Documentation
- [Setup guide (Windows 11)](documentation/SETUP_GUIDE.md)
- [API documentation](documentation/API_DOCUMENTATION.md)
- [Database schema](documentation/DATABASE_SCHEMA.md)
- [Testing](documentation/TESTING.md)
- [Project progress record](documentation/PROJECT_PROGRESS.md)

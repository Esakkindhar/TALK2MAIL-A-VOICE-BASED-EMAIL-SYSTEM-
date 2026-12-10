# Setup Guide (Windows 11)

## 1. Install prerequisites
| Tool | Version | Check |
|---|---|---|
| Node.js | **22 LTS** (22.12 or newer) | `node -v` |
| npm | bundled with Node | `npm -v` |
| Python | **3.13+** (tick "Add python.exe to PATH" during install) | `python --version` |
| Browser | Google Chrome or Microsoft Edge (required for speech recognition) | — |
| Editor | VS Code (recommended) | — |

SQLite needs no separate install: `better-sqlite3` bundles it.

## 2. Extract the project
Extract `VoiceMail-Complete-Project.zip` to a path **without special characters**, e.g. `C:\Projects\VoiceMail`. Avoid OneDrive-synced folders, because they lock SQLite files.

## 3. Backend (Terminal 1)
```powershell
cd C:\Projects\VoiceMail\backend
npm install
npm run check:sqlite      # must print: SQLite binding working (...)
npm run dev
```
- On the first run, `npm run dev` creates `backend\.env` from `.env.example` with random `JWT_SECRET` and `ENCRYPTION_KEY` values. It never overwrites an existing `.env`.
- The database `backend\data\voicemail.db` and all tables are created automatically. Migrations are versioned (`schema_migrations` table), run inside transactions, and never delete existing data. To run them manually: `npm run migrate`.
- Health check: http://localhost:5000/api/health

### better-sqlite3 / native module issues
1. **Verify the binding:**
   `node -e "const Database = require('better-sqlite3'); const db = new Database(':memory:'); console.log('SQLite binding working'); db.close();"`
2. **npm blocked install scripts.** If you (or your organisation) set `ignore-scripts=true`, the native binary is never downloaded. Review the packages first: better-sqlite3 runs `prebuild-install` to download a prebuilt binary from its GitHub release, and bcrypt ships N-API prebuilds. Then approve them explicitly:
   ```powershell
   npm rebuild better-sqlite3 bcrypt --ignore-scripts=false
   ```
   Then run `npm run check:sqlite` again to confirm the binding loads.
3. **No prebuilt binary for your Node version.** If you are not on Node 22 LTS, npm will try to compile from source. Install **Visual Studio Build Tools 2022** with the **"Desktop development with C++"** workload, then run:
   ```powershell
   rmdir /s /q node_modules
   npm install
   ```
   Do not ignore `gyp ERR!` output: the backend start script refuses to start if the binding does not load.
4. **`EBUSY` / locked files:** stop running Node processes and pause antivirus or OneDrive scanning for the folder.

## 4. NLP engine (Terminal 2)
```powershell
cd C:\Projects\VoiceMail\nlp-engine
python -m venv .venv            # optional but recommended
.\.venv\Scripts\activate
python -m pip install -r requirements.txt
python app.py
```
- It serves on http://127.0.0.1:5001 via Waitress. Health check: http://127.0.0.1:5001/health
- Optional settings go in `nlp-engine\.env` (see `.env.example`).
- If PowerShell blocks `activate`, run: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

## 5. Frontend (Terminal 3)
```powershell
cd C:\Projects\VoiceMail\frontend
npm install
npm run dev
```
Open http://localhost:5173. The API URL defaults to `http://localhost:5000`; to change it, copy `.env.example` to `.env` and edit `VITE_API_URL`.
The `frontend\.npmrc` sets `legacy-peer-deps=true`. This works around an npm 10 peer-resolution crash with Vitest 4. All required peers are listed explicitly.

## 6. Email provider configuration
VoiceMail sends with Nodemailer over SMTP and syncs the inbox over IMAP.

### Option A — system sender (backend\.env)
Used for verification emails and for users who haven't added their own account. Replies go to the user's address.
```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=you@gmail.com
SMTP_PASS=abcdabcdabcdabcd        # Google App Password, not your normal password
EMAIL_FROM="VoiceMail <you@gmail.com>"
```
Restart the backend after editing `.env`. To verify the connection, log in and open `GET /api/health/smtp`, or use the account test in the UI.

### Option B — per-user accounts (Profile → Email accounts)
Presets are provided for Gmail, Outlook/Microsoft 365, Yahoo and Zoho. Enter SMTP details (for sending) and optionally IMAP details (for inbox sync), then press **Test connection** and **Sync inbox**. Passwords are encrypted with AES-256-GCM using `ENCRYPTION_KEY`; keep that key safe, because changing it makes stored passwords unreadable.

| Provider | SMTP | IMAP | Notes |
|---|---|---|---|
| Gmail | smtp.gmail.com : 465 SSL | imap.gmail.com : 993 | Requires 2-Step Verification + App Password; enable IMAP in Gmail settings |
| Outlook / M365 | smtp.office365.com : 587 STARTTLS | outlook.office365.com : 993 | Tenant must allow SMTP AUTH; personal accounts may need an app password |
| Yahoo | smtp.mail.yahoo.com : 465 SSL | imap.mail.yahoo.com : 993 | App password required |

Inbox sync fetches the newest `IMAP_SYNC_INTERVAL_MINUTES`/`IMAP_SYNC_MAX_MESSAGES` messages automatically, or on demand with the **Sync** button. Synced messages are tagged "Synced from provider"; everything VoiceMail sends is tagged "Stored in VoiceMail".

### Option C — local testing without credentials
```powershell
cd backend
npm run smtp:dev       # prints every message; nothing is delivered
```
Then set `SMTP_HOST=127.0.0.1`, `SMTP_PORT=2525`, `SMTP_SECURE=false`, `SMTP_USER=dev`, `SMTP_PASS=dev` and `EMAIL_FROM="VoiceMail Dev <noreply@voicemail.local>"`.

Without any SMTP configuration in development, registration still works: the verification link is shown on screen and printed in the backend log. This happens in development only, never in production.

## 7. Voice features
- Speech recognition uses the browser's Web Speech API. It works in **Chrome and Edge** on `http://localhost` or HTTPS. Firefox does not support it, but typed commands work in every browser.
- Allow microphone access when prompted. If you denied it, click the padlock in the address bar → Microphone → Allow.
- Chrome's recognition uses Google's online service, so an internet connection is required.
- The default language is **en-IN**; change it in the assistant or in Settings.
- The wake word only listens while the VoiceMail tab is open and visible.

## 8. Ports & CORS
| Service | URL | Setting |
|---|---|---|
| Frontend | http://localhost:5173 | `vite.config.js` |
| Backend | http://localhost:5000 | `PORT`, `CLIENT_ORIGIN` (CORS allow-list) |
| NLP | http://127.0.0.1:5001 | `NLP_PORT`, backend `NLP_SERVICE_URL` |

If a port is busy, find the process with `netstat -ano | findstr :5000` and stop it with `taskkill /PID <pid> /F`.
If the NLP engine is down, the backend keeps running and voice commands return a clear "language engine is offline" message.

## 9. Production build
```powershell
cd frontend
npm run build        # outputs frontend\dist
npm run preview      # serves the built app on http://localhost:4173 (add it to CLIENT_ORIGIN)
```
For production, also set `NODE_ENV=production`, use HTTPS, set a real `APP_URL` and `CLIENT_ORIGIN`, and keep `.env` out of version control.

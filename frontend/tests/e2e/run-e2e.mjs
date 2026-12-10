// End-to-end test in a real Chrome browser:
//   React (Vite) → Node.js API → Python NLP → Node.js → SQLite → SMTP.
// The script starts its own isolated stack on alternate ports (temp database, local SMTP
// capture server), drives the UI with playwright-core and shuts everything down.
//
//   npm run test:e2e            (from the frontend folder)
//   CHROME_PATH="C:\Program Files\Google\Chrome\Application\chrome.exe" npm run test:e2e
//
// Speech recognition cannot use a real microphone in an automated browser, so one test
// injects a scripted SpeechRecognition object to exercise the real VoiceButton → assistant
// pipeline. Everything else (APIs, NLP, database, SMTP) is real.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.join(here, '..', '..');
const backendDir = path.join(frontendDir, '..', 'backend');
const nlpDir = path.join(frontendDir, '..', 'nlp-engine');
const shotsDir = path.join(here, 'screenshots');
const requireBackend = createRequire(path.join(backendDir, 'package.json'));

const PORTS = { backend: 5150, nlp: 5151, frontend: 5180, smtp: 2626 };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voicemail-e2e-'));
const procs = [];
const results = [];
const consoleErrors = [];
let currentPage = null;
const only = process.env.E2E_ONLY ? new RegExp(process.env.E2E_ONLY, 'i') : null;

// ───────────────────────── infrastructure ─────────────────────────
function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome/Edge not found. Set CHROME_PATH to your browser executable.');
  return found;
}

function python() {
  for (const cmd of [process.env.PYTHON, 'python', 'python3', 'py'].filter(Boolean)) {
    if (spawnSync(cmd, ['--version']).status === 0) return cmd;
  }
  throw new Error('Python not found');
}

function start(name, cmd, args, opts) {
  const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' && cmd === 'npx' });
  let log = '';
  p.stdout.on('data', (d) => (log += d));
  p.stderr.on('data', (d) => (log += d));
  p.on('exit', (code) => code && code !== 0 && code !== null && console.error(`[${name}] exited with ${code}\n${log.slice(-800)}`));
  procs.push(p);
  return p;
}

async function waitFor(url, label, timeout = 40000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not ready */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${label} did not start at ${url}`);
}

async function startSmtpCapture() {
  const { SMTPServer } = requireBackend('smtp-server');
  const { simpleParser } = requireBackend('mailparser');
  const received = [];
  const server = new SMTPServer({
    secure: false,
    authOptional: true,
    allowInsecureAuth: true,
    disabledCommands: ['STARTTLS'],
    onAuth: (_a, _s, cb) => cb(null, { user: 'e2e' }),
    onData(stream, session, cb) {
      simpleParser(stream).then((parsed) => {
        received.push({ envelope: session.envelope, parsed });
        cb();
      }, cb);
    },
  });
  await new Promise((r) => server.listen(PORTS.smtp, '127.0.0.1', r));
  return { server, received };
}

async function bootStack() {
  const smtp = await startSmtpCapture();
  start('nlp', python(), ['app.py'], { cwd: nlpDir, env: { ...process.env, NLP_PORT: String(PORTS.nlp), NLP_LOG_LEVEL: 'WARNING' } });
  start('backend', process.execPath, ['server.js'], {
    cwd: backendDir,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(PORTS.backend),
      CLIENT_ORIGIN: `http://localhost:${PORTS.frontend}`,
      APP_URL: `http://localhost:${PORTS.frontend}`,
      DATABASE_PATH: path.join(tmp, 'e2e.db'),
      UPLOAD_DIR: path.join(tmp, 'uploads'),
      JWT_SECRET: 'e2e-secret-'.padEnd(64, 'z'),
      ENCRYPTION_KEY: 'b'.repeat(64),
      NLP_SERVICE_URL: `http://127.0.0.1:${PORTS.nlp}`,
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(PORTS.smtp),
      SMTP_SECURE: 'false',
      SMTP_USER: 'e2e',
      SMTP_PASS: 'e2e',
      EMAIL_FROM: 'VoiceMail E2E <noreply@voicemail.test>',
      IMAP_SYNC_INTERVAL_MINUTES: '0',
      LOG_LEVEL: 'warn',
    },
  });
  start('frontend', process.execPath, [path.join(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORTS.frontend), '--strictPort'], {
    cwd: frontendDir,
    env: { ...process.env, VITE_API_URL: `http://localhost:${PORTS.backend}` },
  });
  await waitFor(`http://127.0.0.1:${PORTS.nlp}/health`, 'NLP engine');
  await waitFor(`http://localhost:${PORTS.backend}/api/health`, 'Backend');
  await waitFor(`http://localhost:${PORTS.frontend}/`, 'Frontend');
  return smtp;
}

function shutdown(smtp) {
  for (const p of procs) {
    try {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F']);
      else p.kill('SIGTERM');
    } catch {
      /* already gone */
    }
  }
  smtp?.server.close();
}

// ───────────────────────── test helpers ─────────────────────────
async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`  ✓ ${name} (${Date.now() - t0} ms)`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    if (currentPage) {
      const file = path.join(shotsDir, `FAILED-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 50)}.png`);
      await currentPage.screenshot({ path: file }).catch(() => {});
    }
    console.log(`  ✗ ${name}\n      ${err.message.split('\n')[0]}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
async function waitUntil(fn, msg, timeout = 15000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out: ${msg}`);
}

// Scripted SpeechRecognition used to exercise the voice UI without a microphone.
const FAKE_SPEECH = () => {
  class FakeRecognition {
    constructor() {
      this.lang = 'en-IN';
      this.continuous = false;
      this.interimResults = true;
    }
    start() {
      const text = window.__nextTranscript || '';
      window.__recognitionLang = this.lang;
      setTimeout(() => this.onstart?.(), 10);
      setTimeout(() => {
        const interim = { 0: { transcript: text.split(' ').slice(0, 3).join(' ') }, isFinal: false, length: 1 };
        this.onresult?.({ resultIndex: 0, results: { 0: interim, length: 1 } });
      }, 60);
      setTimeout(() => {
        const fin = { 0: { transcript: text }, isFinal: true, length: 1 };
        this.onresult?.({ resultIndex: 0, results: { 0: fin, length: 1 } });
      }, 140);
      setTimeout(() => this.onend?.(), 200);
    }
    stop() {
      this.onend?.();
    }
    abort() {
      this.onend?.();
    }
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
};

// ───────────────────────── the tests ─────────────────────────
async function run() {
  fs.mkdirSync(shotsDir, { recursive: true });
  console.log('Starting isolated stack (NLP, backend, frontend, SMTP capture)…');
  const smtp = await bootStack();
  const delivered = (subject) => smtp.received.filter((m) => m.parsed.subject === subject);
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(FAKE_SPEECH);
  const page = await context.newPage();
  currentPage = page;
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text());
  });
  const base = `http://localhost:${PORTS.frontend}`;
  const user = { name: 'Ben Kumar', email: `ben.${Date.now()}@example.com`, password: 'VoiceMail1' };
  const shot = (n) => page.screenshot({ path: path.join(shotsDir, `${n}.png`), fullPage: false });

  console.log('Running browser tests:');
  try {
    await test('Landing page renders hero, navigation, features and footer', async () => {
      await page.goto(base);
      await page.getByRole('heading', { name: 'Email should feel as natural as speaking.' }).waitFor();
      for (const label of ['Features', 'How It Works', 'Voice AI', 'Security']) {
        assert(await page.locator('.landing-links a', { hasText: label }).count(), `nav link ${label}`);
      }
      for (const f of ['Speak Naturally', 'AI Understands', 'Review Before Sending', 'Know What Happened', 'Smart Contacts', 'Complete Email Workspace']) {
        assert(await page.getByRole('heading', { name: f }).count(), `feature card ${f}`);
      }
      assert(await page.locator('footer.footer').isVisible(), 'footer');
      await shot('01-landing');
    });

    await test('Protected routes redirect anonymous users to login', async () => {
      await page.goto(`${base}/inbox`);
      await page.waitForURL(/\/login$/);
    });

    await test('Registration validates input and creates an account', async () => {
      await page.goto(`${base}/register`);
      await page.getByRole('button', { name: 'Create account' }).click();
      assert(await page.locator('.field-error').count() >= 3, 'client-side validation errors shown');
      await page.fill('#full_name', user.name);
      await page.fill('#reg-email', user.email);
      await page.fill('#reg-password', user.password);
      await page.fill('#reg-confirm', user.password);
      await page.getByRole('button', { name: 'Create account' }).click();
      await page.getByRole('heading', { name: 'Check your email' }).waitFor();
      await shot('02-registered');
    });

    await test('Verification email is delivered over SMTP and the link verifies the account', async () => {
      const mail = await waitUntil(() => smtp.received.find((m) => m.envelope.rcptTo.some((r) => r.address === user.email)), 'verification email');
      const link = mail.parsed.text.match(/http:\/\/\S+verify-email\?token=[a-f0-9]{64}/)[0];
      await page.getByRole('button', { name: 'Continue to dashboard' }).click();
      await page.locator('.verify-banner').waitFor();
      await page.goto(link);
      await page.getByText('Your email address is verified').waitFor();
      await page.getByRole('link', { name: 'Go to dashboard' }).click();
      await page.waitForURL(/\/home$/);
      assert(!(await page.locator('.verify-banner').count()), 'banner gone after verification');
    });

    await test('Dashboard shows statistics, quick actions and notifications', async () => {
      await page.locator('.stat-card').first().waitFor();
      assert((await page.locator('.stat-card').count()) === 4, 'four stat cards');
      await page.getByRole('button', { name: 'Talk to VoiceMail' }).waitFor();
      assert(await page.locator('.notification-panel').count(), 'notification panel');
      await shot('03-dashboard');
    });

    await test('Contacts: add contacts used by the voice assistant', async () => {
      await page.click('a.side-link[href="/contacts"]');
      for (const [n, e] of [['Rahul Sharma', 'rahul@example.com'], ['Priya Nair', 'priya@example.com']]) {
        await page.fill('#c-name', n);
        await page.fill('#c-email', e);
        await page.getByRole('button', { name: 'Add contact' }).click();
        await page.locator('.contact-row', { hasText: n }).waitFor();
      }
    });

    await test('Typed command → NLP → generated email → confirm → real SMTP delivery', async () => {
      await page.goto(`${base}/compose`);
      await page.fill('.command-form input', 'Send an email to Rahul explaining that I completed the project and will submit the report tomorrow.');
      await page.click('.command-form button[type=submit]');
      await page.locator('.chip', { hasText: 'rahul@example.com' }).waitFor();
      assert((await page.inputValue('#subject')) === 'Project Completion and Report Submission', `subject was ${await page.inputValue('#subject')}`);
      const body = await page.inputValue('#body');
      assert(body.startsWith('Hi Rahul,') && body.includes('I completed the project and will submit the report tomorrow.') && body.trim().endsWith('Ben Kumar'), 'generated body');
      await page.getByText('Would you like me to read it?').waitFor();
      assert(!delivered('Project Completion and Report Submission').length, 'nothing sent before confirmation');
      await shot('04-compose-review');
      await page.getByRole('button', { name: 'Skip reading' }).click();
      await page.locator('.confirm-bar').waitFor();
      await shot('05-awaiting-confirmation');
      await page.getByRole('button', { name: 'Yes, send now' }).click();
      await page.getByRole('heading', { name: 'Email sent' }).waitFor();
      const msgs = await waitUntil(() => delivered('Project Completion and Report Submission').length && delivered('Project Completion and Report Submission'), 'smtp delivery');
      assert(msgs.length === 1 && msgs[0].parsed.to.value[0].address === 'rahul@example.com', 'delivered exactly once to Rahul');
    });

    await test('Voice input (scripted recogniser) drives compose, CC edit and spoken confirmation', async () => {
      await page.goto(`${base}/compose`);
      const say = async (text) => {
        await page.evaluate((t) => (window.__nextTranscript = t), text);
        await page.click('.voice-button');
        await page.locator('.bubble-user', { hasText: text }).last().waitFor();
      };
      await say('Tell Rahul that the meeting is postponed to Monday');
      await page.locator('.chip', { hasText: 'rahul@example.com' }).waitFor();
      assert((await page.inputValue('#subject')) === 'Meeting Postponement', 'subject from semantic rules');
      assert((await page.evaluate(() => window.__recognitionLang)) === 'en-IN', 'default recognition language en-IN');
      await say('Add Priya in CC');
      await page.locator('#cc').waitFor();
      await page.locator('.chip', { hasText: 'priya@example.com' }).waitFor();
      assert(await page.locator('.chip', { hasText: 'rahul@example.com' }).count(), 'primary recipient kept');
      await say('Change the subject to Meeting Reminder');
      await waitUntil(async () => (await page.inputValue('#subject')) === 'Meeting Reminder', 'subject changed');
      assert((await page.inputValue('#body')).includes('the meeting is postponed to Monday'), 'body untouched by subject change');
      await say('no');
      await page.locator('.confirm-bar').waitFor();
      await say('yes I think the weather is nice today');
      await page.getByText('I need a clear yes or no').waitFor();
      assert(!delivered('Meeting Reminder').length, 'unrelated speech did not send');
      await say('yes');
      await page.getByRole('heading', { name: 'Email sent' }).waitFor();
      const [m] = await waitUntil(() => delivered('Meeting Reminder').length && delivered('Meeting Reminder'), 'voice send delivered');
      assert(m.parsed.cc.value[0].address === 'priya@example.com', 'CC delivered');
      await shot('06-sent');
    });

    await test('Manual compose with attachment, recipient validation and confirmation dialog', async () => {
      await page.goto(`${base}/compose`);
      await page.fill('#to', 'not-an-email');
      await page.press('#to', 'Enter');
      await page.locator('.field-error', { hasText: 'isn’t a valid email address' }).waitFor();
      await page.fill('#to', 'manager@example.com');
      await page.press('#to', 'Enter');
      await page.fill('#subject', 'Weekly status');
      await page.fill('#body', 'Hi,\n\nAll milestones are on track.\n\nThanks');
      await page.setInputFiles('.attach-zone input[type=file]', { name: 'status.txt', mimeType: 'text/plain', buffer: Buffer.from('status report') });
      await page.locator('.attach-chip', { hasText: 'status.txt' }).waitFor();
      await page.getByRole('button', { name: 'Review & send' }).click();
      await page.getByRole('dialog').getByText('Weekly status').waitFor();
      await shot('07-confirm-dialog');
      await page.getByRole('button', { name: 'Send email' }).click();
      await page.getByRole('heading', { name: 'Email sent' }).waitFor();
      const [m] = await waitUntil(() => delivered('Weekly status').length && delivered('Weekly status'), 'manual send delivered');
      assert(m.parsed.attachments[0]?.filename === 'status.txt', 'attachment delivered');
    });

    await test('Drafts: save, list, reopen and send', async () => {
      await page.goto(`${base}/compose`);
      await page.fill('#to', 'priya@example.com');
      await page.press('#to', 'Enter');
      await page.fill('#subject', 'Draft for later');
      await page.fill('#body', 'Will finish this later.');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await page.getByText('Draft saved').waitFor();
      await page.click('a.side-link[href="/drafts"]');
      await page.locator('.email-card', { hasText: 'Draft for later' }).click();
      await page.waitForURL(/compose\?draft=/);
      await waitUntil(async () => (await page.inputValue('#subject')) === 'Draft for later', 'draft loaded');
      await page.getByRole('button', { name: 'Review & send' }).click();
      await page.getByRole('button', { name: 'Send email' }).click();
      await page.getByRole('heading', { name: 'Email sent' }).waitFor();
      await page.click('a.side-link[href="/drafts"]');
      await page.getByText('No drafts').waitFor();
    });

    await test('Sent list, search, reader, read-aloud controls and reply with threading', async () => {
      await page.click('a.side-link[href="/sent"]');
      await page.locator('.email-card').first().waitFor();
      assert((await page.locator('.email-card').count()) === 4, 'four sent emails');
      await page.fill('.search-box input', 'milestones');
      await page.press('.search-box input', 'Enter');
      await waitUntil(async () => (await page.locator('.email-card').count()) === 1, 'search filters to one');
      await page.locator('.email-card').first().click();
      await page.locator('.reader-subject', { hasText: 'Weekly status' }).waitFor();
      assert(await page.getByRole('button', { name: 'Read aloud' }).count(), 'read aloud button');
      await shot('08-reader');
      await page.getByRole('button', { name: 'Reply', exact: true }).click();
      await page.waitForURL(/mode=reply/);
      await waitUntil(async () => (await page.inputValue('#subject')) === 'Re: Weekly status', 'reply subject');
      await page.locator('#body').press('Control+Home');
      await page.locator('#body').type('Adding one more note.');
      await page.getByRole('button', { name: 'Review & send' }).click();
      await page.getByRole('button', { name: 'Send email' }).click();
      await page.getByRole('heading', { name: 'Email sent' }).waitFor();
      const [m] = await waitUntil(() => delivered('Re: Weekly status').length && delivered('Re: Weekly status'), 'reply delivered');
      assert(m.parsed.inReplyTo && m.parsed.text.includes('> All milestones are on track.'), 'threaded reply with quote');
    });

    await test('Trash: delete with confirmation, then restore', async () => {
      await page.goto(`${base}/sent?q=Weekly`);
      await page.locator('.email-card', { hasText: 'Re: Weekly status' }).click();
      await page.getByRole('button', { name: 'Delete' }).click();
      await page.getByRole('button', { name: 'Move to Trash' }).click();
      await page.click('a.side-link[href="/trash"]');
      await page.locator('.email-card', { hasText: 'Re: Weekly status' }).click();
      await page.getByRole('button', { name: 'Restore' }).click();
      await page.getByText('Restored to sent').waitFor();
    });

    await test('Inbox clearly reports that IMAP sync is not configured', async () => {
      await page.click('a.side-link[href="/inbox"]');
      await page.getByText('Inbox sync isn’t set up').waitFor();
      await page.getByText('Your inbox is empty').waitFor();
    });

    await test('Global assistant drawer handles navigation commands', async () => {
      await page.getByRole('button', { name: 'Assistant' }).click();
      await page.locator('.assistant-drawer.open').waitFor();
      await page.fill('.assistant-drawer .command-form input', 'search sent emails about milestones');
      await page.press('.assistant-drawer .command-form input', 'Enter');
      await page.waitForURL(/\/sent\?q=milestones/);
      await page.click('.drawer-head [aria-label="Close assistant"]');
    });

    await test('Settings persist in SQLite across reloads', async () => {
      await page.click('a.side-link[href="/settings"]');
      await page.locator('#s-rate').fill('1.5');
      await page.selectOption('#s-vlang', 'hi-IN');
      await page.getByRole('button', { name: 'Save settings' }).click();
      await page.getByText('Settings saved').waitFor();
      await page.reload();
      await waitUntil(async () => (await page.inputValue('#s-vlang')) === 'hi-IN', 'language persisted');
      assert((await page.inputValue('#s-rate')) === '1.5', 'rate persisted');
      await shot('09-settings');
    });

    await test('Profile page shows provider settings and validates a new account form', async () => {
      await page.click('a.side-link[href="/profile"]');
      await page.getByRole('heading', { name: 'Email accounts' }).waitFor();
      await page.getByRole('button', { name: 'Add account' }).click();
      await page.getByRole('button', { name: 'Gmail' }).click();
      assert((await page.inputValue('#acc-smtp_host')) === 'smtp.gmail.com', 'preset applied');
      await page.getByRole('button', { name: 'Save account' }).click();
      await page.locator('.account-form .field-error').first().waitFor();
      await page.getByRole('button', { name: 'Cancel' }).click();
    });

    await test('Responsive layout: no horizontal overflow on mobile; sidebar becomes a drawer', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      for (const url of ['/home', '/compose', '/sent', '/settings']) {
        await page.goto(`${base}${url}`);
        await page.locator('.app-content > *').first().waitFor();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert(overflow <= 1, `${url} overflows by ${overflow}px`);
      }
      await page.goto(`${base}/home`);
      await page.locator('.stat-card').first().waitFor();
      await shot('10-mobile-dashboard');
      await page.click('.topbar-menu');
      await page.locator('.sidebar.open').waitFor();
      await shot('11-mobile-menu');
      await page.click('.sidebar.open a.side-link[href="/inbox"]');
      await page.waitForURL(/\/inbox$/);
      await page.context().clearCookies();
      await page.goto(base);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 1, `landing overflows by ${overflow}px`);
      await shot('12-mobile-landing');
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    await test('Logout ends the session', async () => {
      await page.goto(`${base}/home`);
      await page.click('.avatar-button');
      await page.locator('.popover-menu').getByRole('button', { name: 'Log out' }).click();
      await page.waitForURL(`${base}/`);
      await page.goto(`${base}/home`);
      await page.waitForURL(/\/login$/);
      await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
      await page.waitForLoadState('networkidle');
      await page.fill('#email', user.email);
      await page.fill('#password', 'WrongPass1');
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByText('Incorrect email or password.').waitFor();
    });

    await test('No browser console errors during the session', async () => {
      assert(consoleErrors.length === 0, `console errors:\n${consoleErrors.join('\n')}`);
    });
  } finally {
    await browser.close();
    shutdown(smtp);
  }
}

run()
  .catch((err) => {
    console.error(`E2E setup failed: ${err.message}`);
    shutdown();
    process.exitCode = 1;
  })
  .finally(() => {
    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} end-to-end tests passed.`);
    if (failed.length) process.exitCode = 1;
    setTimeout(() => process.exit(process.exitCode || 0), 500);
  });

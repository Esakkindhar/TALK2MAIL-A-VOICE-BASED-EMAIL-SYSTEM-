// Test harness: isolated temp database, a REAL local SMTP server (smtp-server),
// a REAL local IMAP server (hoodiecrow-imap) and the REAL Python NLP engine.
// Must be required before any application module so the environment is in place.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voicemail-test-'));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function configureEnv({ smtpPort, nlpPort }) {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_PATH: path.join(tmp, 'test.db'),
    UPLOAD_DIR: path.join(tmp, 'uploads'),
    JWT_SECRET: 'test-secret-'.padEnd(64, 'x'),
    ENCRYPTION_KEY: 'a'.repeat(64),
    REQUIRE_EMAIL_VERIFICATION: 'true',
    NLP_SERVICE_URL: `http://127.0.0.1:${nlpPort}`,
    NLP_TIMEOUT_MS: '5000',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtpPort),
    SMTP_SECURE: 'false',
    SMTP_USER: 'mailer',
    SMTP_PASS: 'mailer-pass',
    EMAIL_FROM: 'VoiceMail <noreply@voicemail.test>',
    SMTP_CONNECTION_TIMEOUT_MS: '4000',
    SMTP_ALLOW_SELF_SIGNED: 'true',
    IMAP_SYNC_INTERVAL_MINUTES: '0',
    APP_URL: 'http://localhost:5173',
    LOG_LEVEL: 'error',
  });
}

/** Real SMTP server that records every delivered message (parsed). */
async function startSmtp(port) {
  const { SMTPServer } = require('smtp-server');
  const { simpleParser } = require('mailparser');
  const received = [];
  const server = new SMTPServer({
    secure: false,
    authOptional: false,
    allowInsecureAuth: true,
    disabledCommands: ['STARTTLS'],
    onAuth(auth, _session, cb) {
      if (auth.username === 'mailer' && auth.password === 'mailer-pass') return cb(null, { user: 'mailer' });
      return cb(new Error('Invalid username or password'));
    },
    onRcptTo(address, _session, cb) {
      if (address.address.endsWith('@reject.test')) return cb(new Error('Mailbox unavailable'));
      return cb();
    },
    onData(stream, session, cb) {
      simpleParser(stream)
        .then((parsed) => {
          received.push({ envelope: session.envelope, parsed });
          cb();
        })
        .catch(cb);
    },
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { server, received, close: () => new Promise((r) => server.close(r)) };
}

/** Real IMAP server with one message in INBOX. */
async function startImap(port) {
  const hoodiecrow = require('hoodiecrow-imap');
  const server = hoodiecrow({
    plugins: ['IDLE', 'UIDPLUS', 'ENABLE', 'CONDSTORE', 'SPECIAL-USE', 'ID', 'UNSELECT', 'LITERALPLUS', 'SASL-IR'],
    users: { imapuser: { password: 'imap-pass' } },
    storage: {
      INBOX: {
        messages: [
          {
            raw:
              'From: Rahul Sharma <rahul@example.com>\r\nTo: tester@example.com\r\nSubject: Report status\r\n' +
              'Message-ID: <report-1@example.com>\r\nDate: Wed, 25 Nov 2026 10:00:00 +0000\r\n\r\nHi, the quarterly report is ready for review.\r\n',
            flags: [],
          },
          {
            raw:
              'From: Priya Nair <priya@example.com>\r\nTo: tester@example.com\r\nSubject: Lunch on Friday\r\n' +
              'Message-ID: <lunch-1@example.com>\r\nDate: Wed, 25 Nov 2026 11:00:00 +0000\r\n\r\nAre you free for lunch on Friday?\r\n',
            flags: ['\\Seen'],
          },
        ],
      },
    },
  });
  await new Promise((resolve) => server.listen(port, resolve));
  return { server, close: () => new Promise((r) => server.close(r)) };
}

function pythonCommand() {
  for (const cmd of [process.env.PYTHON || '', 'python3', 'python', 'py']) {
    if (!cmd) continue;
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8' });
    if (r.status === 0) return cmd;
  }
  throw new Error('Python 3 is required to run the NLP integration tests');
}

/** Starts the real Flask NLP engine and waits until /health answers. */
async function startNlp(port) {
  const cwd = path.join(__dirname, '..', '..', 'nlp-engine');
  const proc = spawn(pythonCommand(), ['app.py'], {
    cwd,
    env: { ...process.env, NLP_PORT: String(port), NLP_HOST: '127.0.0.1', NLP_LOG_LEVEL: 'WARNING' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', (d) => (stderr += d));
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return { proc, stop: () => proc.kill() };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill();
  throw new Error(`NLP engine did not start: ${stderr.slice(-500)}`);
}

/**
 * Boots everything and returns { app, request, smtp, nlp, ports, shutdown }.
 * Each test file runs in its own process (node --test), so state is isolated per file.
 */
async function bootstrap({ withNlp = true, withImap = false } = {}) {
  const ports = { smtp: await freePort(), nlp: await freePort(), imap: await freePort() };
  configureEnv({ smtpPort: ports.smtp, nlpPort: ports.nlp });
  const smtp = await startSmtp(ports.smtp);
  const nlp = withNlp ? await startNlp(ports.nlp) : null;
  const imap = withImap ? await startImap(ports.imap) : null;
  const { initDatabase, closeDatabase } = require('../config/database');
  initDatabase();
  const { createApp } = require('../app');
  const app = createApp();
  const supertest = require('supertest');
  return {
    app,
    request: () => supertest(app),
    smtp,
    nlp,
    imap,
    ports,
    tmp,
    async shutdown() {
      if (nlp) nlp.stop();
      if (imap) await imap.close();
      await smtp.close();
      closeDatabase();
    },
  };
}

/** Registers + verifies a user and returns { token, user }. */
async function createVerifiedUser(ctx, { name = 'Test User', email = `user${Date.now()}${Math.random().toString(16).slice(2, 6)}@example.com`, password = 'Passw0rd!' } = {}) {
  const reg = await ctx.request().post('/api/auth/register').send({ full_name: name, email, password });
  if (reg.status !== 201) throw new Error(`register failed: ${JSON.stringify(reg.body)}`);
  const url = reg.body.data.verification.dev_verification_url;
  // The verification email was actually delivered to the SMTP test server; read the token from it.
  const delivered = ctx.smtp.received.find((m) => m.envelope.rcptTo.some((r) => r.address === email));
  const token = (delivered?.parsed.text.match(/token=([a-f0-9]{64})/) || (url || '').match(/token=([a-f0-9]{64})/) || [])[1];
  const ver = await ctx.request().post('/api/auth/verify-email').send({ token });
  if (ver.status !== 200) throw new Error(`verify failed: ${JSON.stringify(ver.body)}`);
  return { token: reg.body.data.token, user: reg.body.data.user, email, password };
}

const auth = (token) => ({ Authorization: `Bearer ${token}` });

module.exports = { bootstrap, createVerifiedUser, auth, freePort };

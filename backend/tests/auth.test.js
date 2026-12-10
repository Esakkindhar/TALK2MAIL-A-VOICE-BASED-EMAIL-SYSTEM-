const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, auth } = require('./helpers');

let ctx;
before(async () => {
  ctx = await bootstrap({ withNlp: false });
});
after(async () => ctx && ctx.shutdown());

const email = 'alice@example.com';
const password = 'Str0ngPass';
let token;

test('database initialises with all required tables and foreign keys', () => {
  const { getDb } = require('../config/database');
  const tables = getDb().prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  for (const t of ['users', 'email_accounts', 'emails', 'contacts', 'attachments', 'notifications', 'voice_history', 'user_settings', 'email_verification_tokens', 'schema_migrations']) {
    assert.ok(tables.includes(t), `missing table ${t}`);
  }
  assert.equal(getDb().pragma('foreign_keys', { simple: true }), 1);
});

test('registration validates input', async () => {
  const r = await ctx.request().post('/api/auth/register').send({ full_name: 'A', email: 'not-an-email', password: 'weak' });
  assert.equal(r.status, 400);
  assert.equal(r.body.success, false);
  assert.ok(r.body.error.details.fields.email);
  assert.ok(r.body.error.details.fields.password);
  assert.ok(r.body.error.details.fields.full_name);
});

test('registration creates a user, hashes the password and sends a real verification email', async () => {
  const r = await ctx.request().post('/api/auth/register').send({ full_name: 'Alice Smith', email, password });
  assert.equal(r.status, 201);
  assert.equal(r.body.data.user.email, email);
  assert.equal(r.body.data.user.email_verified, false);
  assert.ok(r.body.data.token);
  assert.equal(r.body.data.verification.email_sent, true);
  token = r.body.data.token;

  const { getDb } = require('../config/database');
  const row = getDb().prepare('SELECT password_hash FROM users WHERE email = ?').get(email);
  assert.notEqual(row.password_hash, password);
  assert.match(row.password_hash, /^\$2[aby]\$/);

  const mail = ctx.smtp.received.find((m) => m.parsed.subject === 'Verify your VoiceMail account');
  assert.ok(mail, 'verification email was delivered to the SMTP server');
  assert.match(mail.parsed.text, /verify-email\?token=[a-f0-9]{64}/);
});

test('duplicate accounts are rejected (case-insensitive)', async () => {
  const r = await ctx.request().post('/api/auth/register').send({ full_name: 'Alice Again', email: 'ALICE@example.com', password });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'EMAIL_TAKEN');
});

test('login rejects wrong password and accepts the right one', async () => {
  const bad = await ctx.request().post('/api/auth/login').send({ email, password: 'Wrong1234' });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error.code, 'INVALID_CREDENTIALS');
  const unknown = await ctx.request().post('/api/auth/login').send({ email: 'nobody@example.com', password });
  assert.equal(unknown.status, 401);
  const good = await ctx.request().post('/api/auth/login').send({ email, password });
  assert.equal(good.status, 200);
  assert.ok(good.body.data.token);
  assert.equal(good.body.data.settings.voice_language, 'en-IN');
});

test('JWT validation: missing, malformed and expired tokens are rejected', async () => {
  assert.equal((await ctx.request().get('/api/auth/me')).status, 401);
  const malformed = await ctx.request().get('/api/auth/me').set(auth('abc.def.ghi'));
  assert.equal(malformed.status, 401);
  assert.equal(malformed.body.error.code, 'TOKEN_INVALID');
  const jwt = require('jsonwebtoken');
  const expired = jwt.sign({ sub: '1', jti: 'x' }, process.env.JWT_SECRET, { expiresIn: -10 });
  const r = await ctx.request().get('/api/auth/me').set(auth(expired));
  assert.equal(r.status, 401);
  assert.equal(r.body.error.code, 'TOKEN_EXPIRED');
  const forged = jwt.sign({ sub: '1', jti: 'y' }, 'some-other-secret-value-that-is-long-enough', { expiresIn: 60 });
  assert.equal((await ctx.request().get('/api/auth/me').set(auth(forged))).status, 401);
});

test('GET /me returns the profile for a valid token', async () => {
  const r = await ctx.request().get('/api/auth/me').set(auth(token));
  assert.equal(r.status, 200);
  assert.equal(r.body.data.user.email, email);
  assert.equal(r.body.data.require_email_verification, true);
});

test('email verification consumes the emailed token once', async () => {
  const mail = ctx.smtp.received.find((m) => m.parsed.subject === 'Verify your VoiceMail account');
  const raw = mail.parsed.text.match(/token=([a-f0-9]{64})/)[1];
  assert.equal((await ctx.request().post('/api/auth/verify-email').send({ token: 'f'.repeat(64) })).status, 400);
  const ok = await ctx.request().post('/api/auth/verify-email').send({ token: raw });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.verified, true);
  const again = await ctx.request().post('/api/auth/verify-email').send({ token: raw });
  assert.equal(again.status, 200);
  assert.equal(again.body.data.already, true);
  const me = await ctx.request().get('/api/auth/me').set(auth(token));
  assert.equal(me.body.data.user.email_verified, true);
});

test('protected APIs require authentication', async () => {
  for (const [method, url] of [['get', '/api/emails'], ['post', '/api/emails/send'], ['get', '/api/contacts'], ['post', '/api/nlp/process'], ['get', '/api/settings'], ['get', '/api/notifications']]) {
    const r = await ctx.request()[method](url);
    assert.equal(r.status, 401, `${method.toUpperCase()} ${url}`);
  }
});

test('logout revokes the token', async () => {
  const login = await ctx.request().post('/api/auth/login').send({ email, password });
  const t = login.body.data.token;
  assert.equal((await ctx.request().post('/api/auth/logout').set(auth(t))).status, 200);
  const r = await ctx.request().get('/api/auth/me').set(auth(t));
  assert.equal(r.status, 401);
  assert.equal(r.body.error.code, 'TOKEN_REVOKED');
});

test('change password requires the current password', async () => {
  const bad = await ctx.request().post('/api/auth/change-password').set(auth(token)).send({ current_password: 'nope', new_password: 'NewPassw0rd' });
  assert.equal(bad.status, 400);
  const ok = await ctx.request().post('/api/auth/change-password').set(auth(token)).send({ current_password: password, new_password: 'NewPassw0rd' });
  assert.equal(ok.status, 200);
  assert.equal((await ctx.request().post('/api/auth/login').send({ email, password: 'NewPassw0rd' })).status, 200);
});

test('invalid JSON body returns a clean 400', async () => {
  const r = await ctx.request().post('/api/auth/login').set('Content-Type', 'application/json').send('{bad json');
  assert.equal(r.status, 400);
  assert.equal(r.body.error.code, 'INVALID_JSON');
});

test('unknown routes return JSON 404', async () => {
  const r = await ctx.request().get('/api/does-not-exist');
  assert.equal(r.status, 404);
  assert.equal(r.body.success, false);
});

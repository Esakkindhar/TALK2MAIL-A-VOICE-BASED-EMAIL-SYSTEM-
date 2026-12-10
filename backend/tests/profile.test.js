const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, createVerifiedUser, auth } = require('./helpers');

let ctx;
let a;
let b;
before(async () => {
  ctx = await bootstrap({ withNlp: false });
  a = await createVerifiedUser(ctx, { name: 'Ann Lee', email: 'ann@example.com' });
  b = await createVerifiedUser(ctx, { name: 'Ben Roy', email: 'benroy@example.com' });
});
after(async () => ctx && ctx.shutdown());

test('contacts CRUD with validation, duplicates and per-user scoping', async () => {
  const bad = await ctx.request().post('/api/contacts').set(auth(a.token)).send({ name: '', email: 'nope' });
  assert.equal(bad.status, 400);
  const c = await ctx.request().post('/api/contacts').set(auth(a.token)).send({ name: 'Rahul Sharma', email: 'rahul@example.com', nickname: 'RS' });
  assert.equal(c.status, 201);
  const dup = await ctx.request().post('/api/contacts').set(auth(a.token)).send({ name: 'Other', email: 'RAHUL@example.com' });
  assert.equal(dup.status, 409);
  const upd = await ctx.request().put(`/api/contacts/${c.body.data.id}`).set(auth(a.token)).send({ name: 'Rahul S.', email: 'rahul@example.com' });
  assert.equal(upd.body.data.name, 'Rahul S.');
  assert.equal((await ctx.request().get('/api/contacts?q=rah').set(auth(a.token))).body.data.length, 1);
  assert.equal((await ctx.request().get('/api/contacts').set(auth(b.token))).body.data.length, 0);
  assert.equal((await ctx.request().put(`/api/contacts/${c.body.data.id}`).set(auth(b.token)).send({ name: 'x', email: 'x@y.com' })).status, 404);
  assert.equal((await ctx.request().delete(`/api/contacts/${c.body.data.id}`).set(auth(b.token))).status, 404);
  assert.equal((await ctx.request().delete(`/api/contacts/${c.body.data.id}`).set(auth(a.token))).status, 200);
});

test('settings validate and persist in SQLite', async () => {
  const bad = await ctx.request().put('/api/settings').set(auth(a.token)).send({ speech_rate: 9, voice_language: 'english!!', wake_word: 'hi' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.details.fields.speech_rate && bad.body.error.details.fields.voice_language && bad.body.error.details.fields.wake_word);
  const ok = await ctx.request().put('/api/settings').set(auth(a.token)).send({
    voice_language: 'hi-IN', speech_rate: 1.25, speech_pitch: 0.8, voice_enabled: false, continuous_listening: true,
    wake_word_enabled: true, wake_word: 'Hey Mailbox', voice_name: 'Google हिन्दी',
  });
  assert.equal(ok.status, 200);
  const { getDb } = require('../config/database');
  const row = getDb().prepare('SELECT * FROM user_settings WHERE user_id = ?').get(a.user.id);
  assert.equal(row.voice_language, 'hi-IN');
  assert.equal(row.speech_rate, 1.25);
  assert.equal(row.voice_enabled, 0);
  assert.equal(row.wake_word, 'hey mailbox');
  const get = await ctx.request().get('/api/settings').set(auth(a.token));
  assert.equal(get.body.data.continuous_listening, true);
  assert.equal((await ctx.request().get('/api/settings').set(auth(b.token))).body.data.voice_language, 'en-IN');
});

test('profile update and avatar upload', async () => {
  const r = await ctx.request().put('/api/profile').set(auth(a.token)).send({ full_name: 'Ann Lee-Smith' });
  assert.equal(r.body.data.user.full_name, 'Ann Lee-Smith');
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const up = await ctx.request().post('/api/profile/avatar').set(auth(a.token)).attach('avatar', png, { filename: 'me.png', contentType: 'image/png' });
  assert.equal(up.status, 200);
  assert.match(up.body.data.user.profile_image, /^\/uploads\/avatars\/[0-9a-f-]+\.png$/);
  const served = await ctx.request().get(up.body.data.user.profile_image);
  assert.equal(served.status, 200);
  const notImage = await ctx.request().post('/api/profile/avatar').set(auth(a.token)).attach('avatar', Buffer.from('x'), { filename: 'a.txt', contentType: 'text/plain' });
  assert.equal(notImage.status, 400);
});

test('email account passwords are encrypted at rest and never returned', async () => {
  const r = await ctx.request().post('/api/accounts').set(auth(a.token)).send({
    email_address: 'ann@work.test', smtp_host: 'smtp.work.test', smtp_port: 587, smtp_user: 'ann', smtp_pass: 'super-secret-app-password',
  });
  assert.equal(r.status, 201);
  assert.equal(JSON.stringify(r.body).includes('super-secret'), false);
  const { getDb } = require('../config/database');
  const row = getDb().prepare('SELECT smtp_pass_enc FROM email_accounts WHERE id = ?').get(r.body.data.id);
  assert.match(row.smtp_pass_enc, /^v1:/);
  assert.equal(row.smtp_pass_enc.includes('super-secret'), false);
  const profile = await ctx.request().get('/api/profile').set(auth(a.token));
  assert.equal(JSON.stringify(profile.body).includes('super-secret'), false);
  assert.equal(profile.body.data.email_accounts.length, 1);
  assert.equal((await ctx.request().get('/api/accounts').set(auth(b.token))).body.data.length, 0);
});

test('notifications list, mark read and mark all read', async () => {
  const list = await ctx.request().get('/api/notifications').set(auth(a.token));
  assert.ok(list.body.data.length >= 2, 'welcome + verified notifications');
  assert.ok(list.body.meta.unread >= 2);
  const id = list.body.data[0].id;
  assert.equal((await ctx.request().put(`/api/notifications/${id}/read`).set(auth(b.token))).status, 404);
  assert.equal((await ctx.request().put(`/api/notifications/${id}/read`).set(auth(a.token))).status, 200);
  await ctx.request().put('/api/notifications/read-all').set(auth(a.token));
  assert.equal((await ctx.request().get('/api/notifications').set(auth(a.token))).body.meta.unread, 0);
});

test('re-running migrations on startup never deletes existing data', () => {
  const { getDb, runMigrations } = require('../config/database');
  const before = getDb().prepare('SELECT COUNT(*) AS n FROM users').get().n;
  assert.deepEqual(runMigrations(getDb()), [], 'no migration re-applied');
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM users').get().n, before);
  const rows = getDb().prepare('SELECT id FROM schema_migrations').all();
  assert.deepEqual(rows.map((r) => r.id), [1]);
});

test('SQL injection attempts are treated as plain data', async () => {
  const r = await ctx.request().get(`/api/emails?folder=inbox&q=${encodeURIComponent("' OR 1=1 --")}`).set(auth(a.token));
  assert.equal(r.status, 200);
  assert.equal(r.body.data.length, 0);
  const f = await ctx.request().get(`/api/emails?folder=${encodeURIComponent("inbox' OR '1'='1")}`).set(auth(a.token));
  assert.equal(f.status, 400);
});

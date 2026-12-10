const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, createVerifiedUser, auth } = require('./helpers');

let ctx;
let alice;
let bob;
before(async () => {
  ctx = await bootstrap({ withNlp: false, withImap: true });
  alice = await createVerifiedUser(ctx, { name: 'Alice Smith', email: 'alice@example.com' });
  bob = await createVerifiedUser(ctx, { name: 'Bob Jones', email: 'bob@example.com' });
});
after(async () => ctx && ctx.shutdown());

const delivered = (subject) => ctx.smtp.received.filter((m) => m.parsed.subject === subject);

test('unverified users cannot send email', async () => {
  const reg = await ctx.request().post('/api/auth/register').send({ full_name: 'New Person', email: 'new@example.com', password: 'Passw0rd1' });
  const r = await ctx.request().post('/api/emails/send').set(auth(reg.body.data.token)).send({ to: 'x@example.com', subject: 'Hi', body: 'Hello', confirmed: true });
  assert.equal(r.status, 403);
  assert.equal(r.body.error.code, 'EMAIL_NOT_VERIFIED');
});

test('sending requires explicit confirmation', async () => {
  const r = await ctx.request().post('/api/emails/send').set(auth(alice.token)).send({ to: 'rahul@example.com', subject: 'Hi', body: 'Hello' });
  assert.equal(r.status, 400);
  assert.equal(r.body.error.details.reason, 'confirmation_required');
  assert.equal(delivered('Hi').length, 0);
});

test('validation: missing recipient, invalid address, empty subject/body', async () => {
  let r = await ctx.request().post('/api/emails/send').set(auth(alice.token)).send({ subject: 'S', body: 'B', confirmed: true });
  assert.equal(r.status, 400);
  assert.ok(r.body.error.details.fields.to);
  r = await ctx.request().post('/api/emails/send').set(auth(alice.token)).send({ to: 'not-an-address', subject: 'S', body: 'B', confirmed: true });
  assert.equal(r.status, 400);
  assert.match(r.body.error.message, /Invalid email address/);
  r = await ctx.request().post('/api/emails/send').set(auth(alice.token)).send({ to: 'a@b.com', subject: '', body: '', confirmed: true });
  assert.equal(r.status, 400);
  assert.ok(r.body.error.details.fields.subject && r.body.error.details.fields.body);
});

let sentId;
test('send delivers a real message over SMTP with an attachment, CC and BCC', async () => {
  const r = await ctx
    .request()
    .post('/api/emails/send')
    .set(auth(alice.token))
    .field('to', JSON.stringify([{ name: 'Rahul Sharma', email: 'rahul@example.com' }]))
    .field('cc', 'priya@example.com')
    .field('bcc', 'audit@example.com')
    .field('subject', 'Project update')
    .field('body', 'Hi Rahul,\n\nThe project is complete.\n\nBest,\nAlice')
    .field('confirmed', 'true')
    .field('client_request_id', 'req-001')
    .attach('attachments', Buffer.from('quarterly numbers'), 'report.txt');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.delivery.status, 'sent');
  assert.equal(r.body.data.email.folder, 'sent');
  assert.equal(r.body.data.email.attachments.length, 1);
  sentId = r.body.data.email.id;

  const [msg] = delivered('Project update');
  assert.ok(msg, 'message reached SMTP server');
  const rcpts = msg.envelope.rcptTo.map((x) => x.address).sort();
  assert.deepEqual(rcpts, ['audit@example.com', 'priya@example.com', 'rahul@example.com']);
  assert.equal(msg.parsed.to.value[0].address, 'rahul@example.com');
  assert.equal(msg.parsed.cc.value[0].address, 'priya@example.com');
  assert.equal(msg.parsed.bcc, undefined, 'BCC must not appear in headers');
  assert.equal(msg.parsed.replyTo.value[0].address, 'alice@example.com');
  assert.equal(msg.parsed.attachments[0].filename, 'report.txt');
  assert.equal(msg.parsed.attachments[0].content.toString(), 'quarterly numbers');
});

test('duplicate submissions (same client_request_id) are rejected and not re-sent', async () => {
  const r = await ctx.request().post('/api/emails/send').set(auth(alice.token)).send({
    to: 'rahul@example.com', subject: 'Project update', body: 'again', confirmed: true, client_request_id: 'req-001',
  });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'DUPLICATE_SUBMISSION');
  assert.equal(delivered('Project update').length, 1);
});

test('parallel double-click sends exactly once', async () => {
  const send = () =>
    ctx.request().post('/api/emails/send').set(auth(alice.token)).send({ to: 'rahul@example.com', subject: 'Once only', body: 'x', confirmed: true, client_request_id: 'req-par' });
  const results = await Promise.all([send(), send(), send()]);
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409, 409]);
  assert.equal(delivered('Once only').length, 1);
});

test('blocked attachment types are refused', async () => {
  const r = await ctx.request().post('/api/emails/send').set(auth(alice.token))
    .field('to', 'rahul@example.com').field('subject', 'exe').field('body', 'x').field('confirmed', 'true')
    .attach('attachments', Buffer.from('MZ'), 'virus.exe');
  assert.equal(r.status, 400);
  assert.equal(delivered('exe').length, 0);
});

test('sent list, search, pagination and detail', async () => {
  const list = await ctx.request().get('/api/emails?folder=sent&limit=1').set(auth(alice.token));
  assert.equal(list.status, 200);
  assert.equal(list.body.data.length, 1);
  assert.equal(list.body.meta.pagination.total, 2);
  assert.equal(list.body.meta.pagination.pages, 2);
  const search = await ctx.request().get('/api/emails?folder=sent&q=complete').set(auth(alice.token));
  assert.equal(search.body.data.length, 1);
  assert.equal(search.body.data[0].subject, 'Project update');
  const detail = await ctx.request().get(`/api/emails/${sentId}`).set(auth(alice.token));
  assert.equal(detail.body.data.body_text.includes('The project is complete.'), true);
  assert.equal(detail.body.data.bcc[0].email, 'audit@example.com');
});

test('users cannot see or modify other users\' emails', async () => {
  assert.equal((await ctx.request().get(`/api/emails/${sentId}`).set(auth(bob.token))).status, 404);
  assert.equal((await ctx.request().delete(`/api/emails/${sentId}`).set(auth(bob.token))).status, 404);
  assert.equal((await ctx.request().put(`/api/emails/${sentId}`).set(auth(bob.token)).send({ is_read: false })).status, 404);
  const bobSent = await ctx.request().get('/api/emails?folder=sent').set(auth(bob.token));
  assert.equal(bobSent.body.data.length, 0);
  const att = (await ctx.request().get(`/api/emails/${sentId}`).set(auth(alice.token))).body.data.attachments[0];
  assert.equal((await ctx.request().get(`/api/emails/${sentId}/attachments/${att.id}`).set(auth(bob.token))).status, 404);
  const dl = await ctx.request().get(`/api/emails/${sentId}/attachments/${att.id}`).set(auth(alice.token));
  assert.equal(dl.status, 200);
  assert.equal(dl.text || dl.body.toString(), 'quarterly numbers');
});

let draftId;
test('drafts: save, edit, list and send', async () => {
  const created = await ctx.request().post('/api/emails/draft').set(auth(alice.token)).send({ to: 'rahul@example.com', subject: 'Draft subject', body: 'first version' });
  assert.equal(created.status, 201);
  draftId = created.body.data.id;
  const updated = await ctx.request().post('/api/emails/draft').set(auth(alice.token)).send({ id: draftId, to: 'rahul@example.com', subject: 'Draft subject v2', body: 'second version' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.subject, 'Draft subject v2');
  const viaPut = await ctx.request().put(`/api/emails/${draftId}`).set(auth(alice.token)).send({ body: 'third version' });
  assert.equal(viaPut.body.data.body_text, 'third version');
  const drafts = await ctx.request().get('/api/emails?folder=drafts').set(auth(alice.token));
  assert.equal(drafts.body.data.length, 1);
  const send = await ctx.request().post('/api/emails/send').set(auth(alice.token)).send({ draft_id: draftId, to: 'rahul@example.com', subject: 'Draft subject v2', body: 'third version', confirmed: true });
  assert.equal(send.status, 201);
  assert.equal(send.body.data.email.id, draftId);
  assert.equal((await ctx.request().get('/api/emails?folder=drafts').set(auth(alice.token))).body.data.length, 0);
  assert.equal(delivered('Draft subject v2').length, 1);
  const resend = await ctx.request().post('/api/emails/send').set(auth(alice.token)).send({ draft_id: draftId, to: 'rahul@example.com', subject: 'x', body: 'y', confirmed: true });
  assert.equal(resend.status, 400, 'a sent email can no longer be sent as a draft');
});

test('SMTP rejection is reported as failure and kept in Drafts (never reported as sent)', async () => {
  const r = await ctx.request().post('/api/emails/send').set(auth(alice.token)).send({ to: 'nobody@reject.test', subject: 'Will fail', body: 'x', confirmed: true });
  assert.equal(r.status, 502);
  assert.equal(r.body.error.code, 'SEND_FAILED');
  const failed = r.body.error.details.email;
  assert.equal(failed.folder, 'drafts');
  assert.equal(failed.status, 'failed');
  const sent = await ctx.request().get('/api/emails?folder=sent&q=Will fail').set(auth(alice.token));
  assert.equal(sent.body.data.length, 0);
  const notes = await ctx.request().get('/api/notifications').set(auth(alice.token));
  assert.ok(notes.body.data.some((n) => n.type === 'email_failed'));
});

test('SMTP connection failure (server down) is handled', async () => {
  const { createVerifiedUser: _c, ...rest } = require('./helpers');
  void _c;
  void rest;
  // Point a user account at a closed port.
  const acc = await ctx.request().post('/api/accounts').set(auth(bob.token)).send({
    email_address: 'bob@work.test', smtp_host: '127.0.0.1', smtp_port: 1, smtp_secure: false, smtp_user: 'bob', smtp_pass: 'x',
  });
  assert.equal(acc.status, 201);
  const test = await ctx.request().post(`/api/accounts/${acc.body.data.id}/test`).set(auth(bob.token));
  assert.equal(test.body.data.smtp.ok, false);
  const r = await ctx.request().post('/api/emails/send').set(auth(bob.token)).send({ to: 'x@example.com', subject: 'Down', body: 'x', confirmed: true });
  assert.equal(r.status, 502);
  assert.match(r.body.error.message, /refused|connect/i);
  await ctx.request().delete(`/api/accounts/${acc.body.data.id}`).set(auth(bob.token));
});

test('reply uses threading headers and quotes the original; reply template is server-built', async () => {
  const tpl = await ctx.request().get(`/api/emails/${sentId}/compose-template?mode=reply_all`).set(auth(alice.token));
  assert.equal(tpl.status, 200);
  assert.equal(tpl.body.data.subject, 'Re: Project update');
  assert.deepEqual(tpl.body.data.to.map((t) => t.email), ['rahul@example.com']);
  assert.deepEqual(tpl.body.data.cc.map((t) => t.email), ['priya@example.com']);
  const original = (await ctx.request().get(`/api/emails/${sentId}`).set(auth(alice.token))).body.data;
  const r = await ctx.request().post(`/api/emails/${sentId}/reply`).set(auth(alice.token)).send({ body: 'Following up.' + tpl.body.data.body, reply_all: true, confirmed: true });
  assert.equal(r.status, 201);
  const [msg] = delivered('Re: Project update');
  assert.equal(msg.parsed.inReplyTo, original.message_id);
  assert.match(msg.parsed.text, /> The project is complete\./);
  assert.equal(r.body.data.email.thread_parent_id, sentId);
});

test('forward includes the original attachments', async () => {
  const r = await ctx.request().post(`/api/emails/${sentId}/forward`).set(auth(alice.token)).send({ to: 'manager@example.com', body: 'FYI', confirmed: true });
  assert.equal(r.status, 201);
  const [msg] = delivered('Fwd: Project update');
  assert.equal(msg.parsed.attachments.length, 1);
  assert.equal(msg.parsed.attachments[0].content.toString(), 'quarterly numbers');
});

test('trash, restore and permanent delete', async () => {
  const del = await ctx.request().delete(`/api/emails/${sentId}`).set(auth(alice.token));
  assert.equal(del.body.data.deleted, 'trash');
  assert.equal((await ctx.request().get('/api/emails?folder=trash').set(auth(alice.token))).body.data.length, 1);
  const restored = await ctx.request().put(`/api/emails/${sentId}`).set(auth(alice.token)).send({ restore: true });
  assert.equal(restored.body.data.folder, 'sent');
  await ctx.request().delete(`/api/emails/${sentId}`).set(auth(alice.token));
  const noFlag = await ctx.request().delete(`/api/emails/${sentId}`).set(auth(alice.token));
  assert.equal(noFlag.status, 400, 'permanent delete needs explicit flag');
  const perm = await ctx.request().delete(`/api/emails/${sentId}?permanent=true`).set(auth(alice.token));
  assert.equal(perm.body.data.deleted, 'permanent');
  assert.equal((await ctx.request().get(`/api/emails/${sentId}`).set(auth(alice.token))).status, 404);
});

test('inbox sync without IMAP is reported clearly, not faked', async () => {
  const r = await ctx.request().post('/api/emails/sync').set(auth(alice.token));
  assert.equal(r.status, 400);
  assert.equal(r.body.error.details.reason, 'imap_not_configured');
  const inbox = await ctx.request().get('/api/emails?folder=inbox').set(auth(alice.token));
  assert.equal(inbox.body.data.length, 0);
  assert.equal(inbox.body.meta.inbox_sync.configured, false);
});

test('IMAP inbox sync fetches real messages, is idempotent, and supports read/unread', async () => {
  const acc = await ctx.request().post('/api/accounts').set(auth(alice.token)).send({
    email_address: 'tester@example.com', smtp_host: '127.0.0.1', smtp_port: ctx.ports.smtp, smtp_secure: false,
    smtp_user: 'mailer', smtp_pass: 'mailer-pass', imap_host: '127.0.0.1', imap_port: ctx.ports.imap, imap_secure: false,
    imap_user: 'imapuser', imap_pass: 'imap-pass',
  });
  assert.equal(acc.status, 201, JSON.stringify(acc.body));
  assert.equal(acc.body.data.has_smtp_password, true);
  assert.equal(acc.body.data.smtp_pass, undefined, 'password never returned');
  const t = await ctx.request().post(`/api/accounts/${acc.body.data.id}/test`).set(auth(alice.token));
  assert.equal(t.body.data.smtp.ok, true, JSON.stringify(t.body));
  assert.equal(t.body.data.imap.ok, true, JSON.stringify(t.body));

  const s1 = await ctx.request().post('/api/emails/sync').set(auth(alice.token));
  assert.equal(s1.status, 200, JSON.stringify(s1.body));
  assert.equal(s1.body.data.results[0].inserted, 2);
  const s2 = await ctx.request().post('/api/emails/sync').set(auth(alice.token));
  assert.equal(s2.body.data.results[0].inserted, 0, 'second sync inserts nothing new');

  const inbox = await ctx.request().get('/api/emails?folder=inbox').set(auth(alice.token));
  assert.equal(inbox.body.data.length, 2);
  assert.ok(inbox.body.data.every((e) => e.source === 'imap'));
  const report = inbox.body.data.find((e) => e.subject === 'Report status');
  assert.equal(report.is_read, false);
  assert.equal(inbox.body.data.find((e) => e.subject === 'Lunch on Friday').is_read, true);
  const unread = await ctx.request().get('/api/emails?folder=inbox&unread=true').set(auth(alice.token));
  assert.equal(unread.body.data.length, 1);
  const marked = await ctx.request().put(`/api/emails/${report.id}`).set(auth(alice.token)).send({ is_read: true });
  assert.equal(marked.body.data.is_read, true);
  const from = await ctx.request().get('/api/emails?folder=inbox&from=priya').set(auth(alice.token));
  assert.equal(from.body.data.length, 1);

  // With a personal account configured, mail is sent from that account (not the system sender).
  const r = await ctx.request().post('/api/emails/send').set(auth(alice.token)).send({ to: 'rahul@example.com', subject: 'From my account', body: 'x', confirmed: true });
  assert.equal(r.body.data.delivery.via, 'account');
  assert.equal(delivered('From my account')[0].parsed.from.value[0].address, 'tester@example.com');

  const stats = await ctx.request().get('/api/emails/stats').set(auth(alice.token));
  assert.equal(stats.body.data.folders.inbox.total, 2);
  assert.ok(stats.body.data.recent.length > 0);
});

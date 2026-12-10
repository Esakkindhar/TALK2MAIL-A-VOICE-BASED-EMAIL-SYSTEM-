// Integration: Node.js API → Python NLP engine (real process) → Node.js → SQLite → SMTP.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, createVerifiedUser, auth } = require('./helpers');

let ctx;
let user;
before(async () => {
  ctx = await bootstrap({ withNlp: true });
  user = await createVerifiedUser(ctx, { name: 'Ben Kumar', email: 'ben@example.com' });
  for (const c of [
    { name: 'Alex Johnson', email: 'alex@example.com' },
    { name: 'Rahul Sharma', email: 'rahul.sharma@example.com' },
    { name: 'Rahul Verma', email: 'rahul.verma@example.com' },
    { name: 'Priya Nair', email: 'priya@example.com' },
  ]) {
    const r = await ctx.request().post('/api/contacts').set(auth(user.token)).send(c);
    assert.equal(r.status, 201);
  }
});
after(async () => ctx && ctx.shutdown());

async function say(sessionId, transcript, extra = {}) {
  const r = await ctx.request().post('/api/nlp/process').set(auth(user.token)).send({ session_id: sessionId, transcript, ...extra });
  assert.equal(r.status, 200, `"${transcript}" → ${JSON.stringify(r.body)}`);
  return r.body.data;
}
const delivered = (subject) => ctx.smtp.received.filter((m) => m.parsed.subject === subject);

test('health reports the NLP engine as reachable', async () => {
  const r = await ctx.request().get('/api/health');
  assert.equal(r.body.data.status, 'ok');
  assert.equal(r.body.data.nlp.reachable, true);
});

test('spec walkthrough: compose → read → confirm → send exactly once', async () => {
  let res = await say(undefined, 'Send an email to Alex.');
  const sid = res.session.id;
  assert.equal(res.session.state, 'COMPOSING');
  assert.equal(res.reply, 'What would you like the email to say?');
  assert.deepEqual(res.session.draft.to, [{ name: 'Alex Johnson', email: 'alex@example.com' }]);

  res = await say(sid, 'Tell him the project is completed.');
  assert.equal(res.session.state, 'REVIEW');
  assert.match(res.reply, /Your email to Alex Johnson is ready\. Would you like me to read it\?/);
  assert.match(res.session.draft.body, /^Hi Alex,/);
  assert.match(res.session.draft.body, /the project is completed\./);
  assert.match(res.session.draft.body, /Ben Kumar$/);
  assert.equal(res.session.draft.subject, 'Project Completion');

  res = await say(sid, 'Yes.');
  assert.equal(res.session.state, 'AWAITING_CONFIRMATION');
  assert.equal(res.speak.length, 2);
  assert.match(res.speak[0], /^Email to Alex Johnson\. Subject: Project Completion\. Message: Hi Alex/);
  assert.equal(res.speak[1], 'Would you like to send this email?');
  assert.equal(delivered('Project Completion').length, 0, 'nothing sent before confirmation');

  // Unrelated speech is NOT a confirmation.
  res = await say(sid, 'yes I think the weather is nice today');
  assert.equal(res.session.state, 'AWAITING_CONFIRMATION');
  assert.equal(res.action, null);
  assert.match(res.reply, /clear yes or no/);

  res = await say(sid, 'Yes.');
  assert.equal(res.action.type, 'execute_send');
  assert.equal(delivered('Project Completion').length, 0, '/process itself never sends');

  const confirm = await ctx.request().post('/api/nlp/confirm').set(auth(user.token)).send({ session_id: sid, confirm: true, draft_version: res.action.draft_version });
  assert.equal(confirm.status, 201, JSON.stringify(confirm.body));
  assert.equal(confirm.body.data.session.state, 'SENT');
  assert.equal(confirm.body.data.reply, 'Your email was successfully sent to Alex Johnson.');
  assert.equal(confirm.body.data.result.delivery.status, 'sent');
  const msgs = delivered('Project Completion');
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].parsed.to.value[0].address, 'alex@example.com');

  const again = await ctx.request().post('/api/nlp/confirm').set(auth(user.token)).send({ session_id: sid, confirm: true });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'DUPLICATE_SUBMISSION');
  assert.equal(delivered('Project Completion').length, 1);

  const sent = await ctx.request().get('/api/emails?folder=sent').set(auth(user.token));
  const rec = sent.body.data.find((e) => e.subject === 'Project Completion');
  assert.equal(rec.created_via, 'voice');
});

test('confirm is refused unless the email is awaiting confirmation', async () => {
  const res = await say(undefined, 'Tell Alex that I will attend the meeting.');
  assert.equal(res.session.state, 'REVIEW');
  const r = await ctx.request().post('/api/nlp/confirm').set(auth(user.token)).send({ session_id: res.session.id, confirm: true });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'NOT_AWAITING_CONFIRMATION');
  const noFlag = await ctx.request().post('/api/nlp/confirm').set(auth(user.token)).send({ session_id: res.session.id });
  assert.equal(noFlag.status, 400);
  assert.equal(delivered(res.session.draft.subject).length, 0);
});

test('edits after review require re-confirmation (draft version check)', async () => {
  let res = await say(undefined, 'Tell Alex that the demo moved to Thursday.');
  const sid = res.session.id;
  res = await say(sid, 'no');
  assert.equal(res.session.state, 'AWAITING_CONFIRMATION');
  const reviewedVersion = res.session.draft_version;
  const synced = await ctx.request().put(`/api/nlp/sessions/${sid}/draft`).set(auth(user.token)).send({
    draft: { ...res.session.draft, subject: 'Edited subject' },
  });
  assert.equal(synced.body.data.state, 'REVIEW');
  const stale = await ctx.request().post('/api/nlp/confirm').set(auth(user.token)).send({ session_id: sid, confirm: true, draft_version: reviewedVersion });
  assert.equal(stale.status, 409);
  const reqConf = await ctx.request().post(`/api/nlp/sessions/${sid}/request-confirmation`).set(auth(user.token));
  assert.equal(reqConf.body.data.state, 'AWAITING_CONFIRMATION');
  const stale2 = await ctx.request().post('/api/nlp/confirm').set(auth(user.token)).send({ session_id: sid, confirm: true, draft_version: reviewedVersion });
  assert.equal(stale2.status, 409);
  assert.equal(stale2.body.error.code, 'DRAFT_CHANGED');
  const okConf = await ctx.request().post('/api/nlp/confirm').set(auth(user.token)).send({ session_id: sid, confirm: true, draft_version: reqConf.body.data.draft_version });
  assert.equal(okConf.status, 201);
  assert.equal(delivered('Edited subject').length, 1);
});

test('subject correction keeps the body; adding CC keeps the primary recipient', async () => {
  let res = await say(undefined, 'Send an email to Alex saying the budget is approved');
  const sid = res.session.id;
  const body = res.session.draft.body;
  res = await say(sid, 'Change the subject to Meeting Reminder.');
  assert.equal(res.session.draft.subject, 'Meeting Reminder');
  assert.equal(res.session.draft.body, body);
  res = await say(sid, 'Add Priya in CC.');
  assert.deepEqual(res.session.draft.to.map((r) => r.email), ['alex@example.com']);
  assert.deepEqual(res.session.draft.cc.map((r) => r.email), ['priya@example.com']);
  assert.equal(res.session.draft.subject, 'Meeting Reminder');
  res = await say(sid, 'Change the subject.');
  assert.equal(res.reply, 'What should the new subject be?');
  res = await say(sid, 'Budget approval');
  assert.equal(res.session.draft.subject, 'Budget approval');
  assert.equal(res.session.draft.body, body);
  res = await say(sid, 'Remove Priya from CC');
  assert.equal(res.session.draft.cc.length, 0);
  res = await say(sid, 'Make the email more professional.');
  assert.match(res.session.draft.body, /^Dear Alex,/);
  assert.match(res.session.draft.body, /Kind regards,\nBen Kumar$/);
  assert.match(res.session.draft.body, /budget is approved/);
  assert.equal(res.session.state, 'REVIEW');
});

test('ambiguous names ask the user to choose; unknown names ask for an address (never invented)', async () => {
  let res = await say(undefined, 'Send an email to Rahul saying the invoice is attached');
  const sid = res.session.id;
  assert.equal(res.session.pending.type, 'select_contact');
  assert.equal(res.session.pending.candidates.length, 2);
  assert.equal(res.session.draft.to.length, 0);
  res = await say(sid, 'the second one');
  assert.deepEqual(res.session.draft.to, [{ name: 'Rahul Verma', email: 'rahul.verma@example.com' }]);
  assert.equal(res.session.state, 'REVIEW');

  res = await say(undefined, 'Send an email to Rahul saying hi');
  const sid2 = res.session.id;
  const cand = res.session.pending.candidates[0];
  res = await ctx.request().post('/api/nlp/process').set(auth(user.token)).send({ session_id: sid2, selection: { contact_id: cand.id } });
  assert.equal(res.body.data.session.draft.to[0].email, cand.email);

  res = await say(undefined, 'Tell Zoya that the keys are at reception');
  const sid3 = res.session.id;
  assert.equal(res.session.pending.type, 'recipient_email');
  assert.match(res.reply, /couldn't find Zoya/);
  assert.equal(res.session.draft.to.length, 0);
  res = await say(sid3, 'zoya at example dot com');
  assert.deepEqual(res.session.draft.to, [{ name: 'Zoya', email: 'zoya@example.com' }]);
  assert.equal(res.action.type, 'offer_save_contact');
});

test('cancel stops the composition and nothing is sent', async () => {
  let res = await say(undefined, 'Tell Alex that the server is down');
  const sid = res.session.id;
  res = await say(sid, 'Send the email.');
  assert.equal(res.session.state, 'AWAITING_CONFIRMATION');
  res = await say(sid, 'Cancel sending.');
  assert.equal(res.session.state, 'CANCELLED');
  const r = await ctx.request().post('/api/nlp/confirm').set(auth(user.token)).send({ session_id: sid, confirm: true });
  assert.equal(r.status, 409);
  assert.equal(delivered(res.session.draft.subject).length, 0);
});

test('save draft from voice', async () => {
  let res = await say(undefined, 'Send an email to Priya saying the slides are ready');
  res = await say(res.session.id, 'save it as a draft');
  assert.equal(res.action.type, 'draft_saved');
  const d = await ctx.request().get(`/api/emails/${res.action.email_id}`).set(auth(user.token));
  assert.equal(d.body.data.folder, 'drafts');
  assert.equal(d.body.data.to[0].email, 'priya@example.com');
});

test('mailbox commands return navigation actions', async () => {
  const s = await say(undefined, 'Search for invoices');
  assert.deepEqual(s.action, { type: 'navigate', to: '/inbox?q=invoices' });
  const sent = await say(undefined, 'search sent emails about budget');
  assert.equal(sent.action.to, '/sent?q=budget');
  const help = await say(undefined, 'what can you do');
  assert.match(help.reply, /You can say/);
  const unknown = await say(undefined, 'what is the capital of France');
  assert.match(unknown.reply, /didn't understand/);
});

test('voice history is recorded per user', async () => {
  const r = await ctx.request().get('/api/nlp/history').set(auth(user.token));
  assert.ok(r.body.data.length > 10);
  assert.ok(r.body.data.every((h) => h.user_id === user.user.id));
});

test('sessions are private to their owner', async () => {
  const res = await say(undefined, 'Send an email to Alex');
  const other = await createVerifiedUser(ctx, { name: 'Eve', email: 'eve@example.com' });
  const r = await ctx.request().get(`/api/nlp/sessions/${res.session.id}`).set(auth(other.token));
  assert.equal(r.status, 404);
  const p = await ctx.request().post('/api/nlp/process').set(auth(other.token)).send({ session_id: res.session.id, transcript: 'Yes' });
  assert.notEqual(p.body.data.session.id, res.session.id, 'another user gets a fresh session, never the original');
});

test('NLP outage returns 503 and the backend keeps running', async () => {
  ctx.nlp.stop();
  await new Promise((r) => setTimeout(r, 400));
  const r = await ctx.request().post('/api/nlp/process').set(auth(user.token)).send({ transcript: 'Send an email to Alex' });
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, 'NLP_UNAVAILABLE');
  const h = await ctx.request().get('/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.body.data.status, 'degraded');
  assert.equal(h.body.data.nlp.reachable, false);
  const list = await ctx.request().get('/api/emails?folder=sent').set(auth(user.token));
  assert.equal(list.status, 200);
});

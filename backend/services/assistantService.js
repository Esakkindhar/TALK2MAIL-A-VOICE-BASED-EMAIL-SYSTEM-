// Voice assistant orchestration and the confirmation state machine.
//
//   IDLE → COMPOSING (missing info) → REVIEW (read offer) → AWAITING_CONFIRMATION
//        → SENDING → SENT | FAILED          (CANCELLED reachable from any active state)
//
// LISTENING / PROCESSING are client-side states (microphone open / request in flight).
// The server never sends mail from /process: a "yes" while AWAITING_CONFIRMATION only
// returns an `execute_send` action; the actual send happens in confirmSend(), which
// atomically moves AWAITING_CONFIRMATION → SENDING so one confirmation sends exactly once.
const ApiError = require('../utils/ApiError');
const { isEmail, cleanText, cleanHeader, parseAddressList } = require('../utils/validators');
const sessionModel = require('../models/sessionModel');
const contactModel = require('../models/contactModel');
const emailModel = require('../models/emailModel');
const voiceHistoryModel = require('../models/voiceHistoryModel');
const nlpService = require('./nlpService');
const emailService = require('./emailService');

const ACTIVE = ['COMPOSING', 'REVIEW', 'AWAITING_CONFIRMATION', 'FAILED'];
const isActive = (s) => ACTIVE.includes(s.state);
const FIELD_LABEL = { to: 'recipients', cc: 'CC', bcc: 'BCC' };

// ───────────────────────── helpers ─────────────────────────

function publicSession(s) {
  return {
    id: s.id,
    state: s.state,
    draft: {
      to: s.draft.to,
      cc: s.draft.cc,
      bcc: s.draft.bcc,
      subject: s.draft.subject,
      body: s.draft.body,
      tone: s.draft.tone,
      draft_email_id: s.draft.draft_email_id || null,
    },
    draft_version: s.draft_version,
    pending: s.pending
      ? {
          type: s.pending.type,
          field: s.pending.field,
          name: s.pending.name,
          candidates: s.pending.candidates,
        }
      : null,
    sent_email_id: s.sent_email_id || null,
    last_error: s.last_error || null,
  };
}

const firstName = (r) => (r?.name ? r.name.split(/\s+/)[0] : '');
const describeList = (list) =>
  list.map((r) => r.name || r.email).reduce((acc, n, i, arr) => (i === 0 ? n : i === arr.length - 1 ? `${acc} and ${n}` : `${acc}, ${n}`), '');

function readout(draft) {
  const parts = [];
  if (draft.to.length) parts.push(`Email to ${describeList(draft.to)}.`);
  if (draft.cc.length) parts.push(`CC: ${describeList(draft.cc)}.`);
  if (draft.bcc.length) parts.push(`BCC: ${describeList(draft.bcc)}.`);
  parts.push(`Subject: ${draft.subject || 'no subject'}.`);
  parts.push(`Message: ${draft.body || 'empty'}`);
  return parts.join(' ');
}

function sameAddress(a, b) {
  return a.email.toLowerCase() === b.email.toLowerCase();
}

function addRecipient(draft, field, r) {
  if (!draft[field].some((x) => sameAddress(x, r))) draft[field].push({ name: r.name || '', email: r.email });
}

function normaliseClientDraft(d) {
  return {
    to: parseAddressList(d.to, 'to'),
    cc: parseAddressList(d.cc, 'cc'),
    bcc: parseAddressList(d.bcc, 'bcc'),
    subject: cleanHeader(d.subject || '', 255),
    body: cleanText(d.body || '', 50000),
  };
}

/**
 * Resolves spoken recipients against the user's contacts.
 * Returns { added, ambiguous, unresolved }. Addresses are NEVER invented from names.
 */
function resolveRecipients(userId, draft, field, recipients) {
  const out = { added: [], ambiguous: null, unresolved: null };
  for (const r of recipients || []) {
    if (r.email && isEmail(r.email)) {
      const contact = contactModel.findByEmail(userId, r.email);
      const entry = { name: r.name || contact?.name || '', email: r.email };
      addRecipient(draft, field, entry);
      out.added.push(entry);
      continue;
    }
    if (!r.name) continue;
    const matches = contactModel.resolveName(userId, r.name);
    if (matches.length === 1) {
      const entry = { name: matches[0].name, email: matches[0].email };
      addRecipient(draft, field, entry);
      out.added.push(entry);
    } else if (matches.length > 1 && !out.ambiguous) {
      out.ambiguous = {
        field,
        name: r.name,
        candidates: matches.slice(0, 6).map((c) => ({ id: c.id, name: c.name, email: c.email })),
      };
    } else if (matches.length === 0 && !out.unresolved) {
      out.unresolved = { field, name: r.name };
    }
  }
  return out;
}

async function generateBody(session, user) {
  const d = session.draft;
  if (!d.content) return;
  const res = await nlpService.generate({
    mode: 'compose',
    message: d.content,
    topic: d.topic || '',
    tone: d.tone || 'neutral',
    sender_name: user.full_name,
    recipient_name: d.to.length === 1 ? firstName(d.to[0]) : '',
  });
  d.body = res.body;
  d.generated_body = res.body;
  if (!d.subject && res.subject) d.subject = res.subject;
}

/** Regenerates the greeting when recipients change, unless the user edited the body. */
async function refreshGreeting(session, user) {
  const d = session.draft;
  if (d.content && d.body && d.body === d.generated_body) await generateBody(session, user);
}

/** Moves the session to the next step and returns the question to ask. */
function advance(session, prefix = '') {
  const d = session.draft;
  const say = (text) => (prefix ? `${prefix} ${text}` : text);
  if (session.pending?.type === 'select_contact') {
    const p = session.pending;
    session.state = 'COMPOSING';
    const names = p.candidates.map((c, i) => `${i + 1}. ${c.name} (${c.email})`).join(', ');
    return say(`I found several contacts matching "${p.name}": ${names}. Which one should I use?`);
  }
  if (session.pending?.type === 'recipient_email') {
    session.state = 'COMPOSING';
    return say(`I couldn't find ${session.pending.name} in your contacts. What is ${session.pending.name}'s email address?`);
  }
  if (!d.to.length) {
    session.state = 'COMPOSING';
    session.pending = { type: 'recipient' };
    return say('Who should I send this email to?');
  }
  if (!d.body) {
    session.state = 'COMPOSING';
    session.pending = { type: 'message' };
    return say(d.topic ? `What would you like to say about ${d.topic}?` : 'What would you like the email to say?');
  }
  if (!d.subject) {
    session.state = 'COMPOSING';
    session.pending = { type: 'subject' };
    return say('What should the subject be?');
  }
  session.state = 'REVIEW';
  session.pending = { type: 'read_offer' };
  return say(`Your email to ${describeList(d.to)} is ready. Would you like me to read it?`);
}

function applyResolution(session, res) {
  if (res.ambiguous) session.pending = { type: 'select_contact', ...res.ambiguous };
  else if (res.unresolved) session.pending = { type: 'recipient_email', ...res.unresolved };
  else if (session.pending && ['recipient', 'recipient_email', 'select_contact'].includes(session.pending.type)) {
    session.pending = null;
  }
}

function resetDraft(session) {
  session.draft = sessionModel.EMPTY_DRAFT();
  session.pending = null;
  session.sent_email_id = null;
  session.last_error = null;
  session.state = 'IDLE';
}

function removeRecipients(draft, field, entities) {
  const targets = [...(entities.recipients || []), ...(entities.cc || []), ...(entities.bcc || [])];
  const before = draft[field].length;
  draft[field] = draft[field].filter(
    (r) =>
      !targets.some(
        (t) =>
          (t.email && t.email.toLowerCase() === r.email.toLowerCase()) ||
          (t.name && r.name && r.name.toLowerCase().split(/\s+/).includes(t.name.toLowerCase().split(/\s+/)[0]))
      )
  );
  return before - draft[field].length;
}

function findMailboxTarget(userId, entities, contextEmailId) {
  if (contextEmailId) {
    const row = emailModel.getRow(userId, contextEmailId);
    if (row) return row;
  }
  const sender = entities.sender || entities.recipients?.[0]?.name || entities.recipients?.[0]?.email;
  return emailModel.latestInbox(userId, { fromQuery: sender || undefined });
}

// ───────────────────────── intent handlers ─────────────────────────

async function handleCompose(session, user, nlp) {
  const e = nlp.entities || {};
  const hasContent =
    (e.recipients?.length || 0) + (e.cc?.length || 0) + (e.bcc?.length || 0) > 0 || e.message || e.subject || e.topic;

  if (nlp.intent === 'send_email' && !hasContent) {
    if (isActive(session)) {
      const d = session.draft;
      if (d.to.length && d.body && d.subject) {
        session.state = 'AWAITING_CONFIRMATION';
        session.pending = { type: 'send_confirm' };
        return { reply: `Would you like to send this email to ${describeList(d.to)} now? Please say yes to send or no to keep editing.` };
      }
      return { reply: advance(session) };
    }
    return { reply: "There's no email ready to send. Tell me who you'd like to email and what to say." };
  }

  const startFresh =
    !isActive(session) ||
    ((e.recipients?.length || 0) > 0 && session.draft.to.length > 0 && session.state !== 'COMPOSING');
  if (startFresh) resetDraft(session);

  const d = session.draft;
  const res = resolveRecipients(user.id, d, 'to', e.recipients);
  const resCc = resolveRecipients(user.id, d, 'cc', e.cc);
  const resBcc = resolveRecipients(user.id, d, 'bcc', e.bcc);
  if (e.tone) d.tone = e.tone;
  if (e.subject) d.subject = cleanHeader(e.subject, 255);
  if (e.topic) {
    d.topic = e.topic;
    if (!d.subject && e.subject_suggestion) d.subject = e.subject_suggestion;
  }
  if (e.message) {
    d.content = e.message;
    await generateBody(session, user);
  } else if (res.added.length) {
    await refreshGreeting(session, user);
  }
  session.pending = null;
  applyResolution(session, [res, resCc, resBcc].find((r) => r.ambiguous || r.unresolved) || res);
  return { reply: advance(session), draftChanged: true };
}

async function handleProvide(session, user, nlp) {
  const e = nlp.entities || {};
  const p = session.pending;
  const d = session.draft;
  const raw = cleanText(e.value || nlp.text || '', 5000);

  if (!p || !isActive(session)) return handleUnknown(session, user, nlp);

  switch (p.type) {
    case 'recipient': {
      const recips = e.recipients?.length ? e.recipients : raw ? [{ name: raw }] : [];
      const res = resolveRecipients(user.id, d, 'to', recips);
      session.pending = null;
      applyResolution(session, res);
      if (res.added.length) await refreshGreeting(session, user);
      return { reply: advance(session), draftChanged: true };
    }
    case 'recipient_email': {
      const email = e.recipients?.find((r) => r.email)?.email || (isEmail(raw) ? raw : null);
      if (!email || !isEmail(email)) {
        return { reply: `That doesn't sound like a valid email address. Please say or type ${p.name}'s email address, for example "rahul at example dot com".` };
      }
      addRecipient(d, p.field || 'to', { name: p.name, email });
      session.pending = null;
      await refreshGreeting(session, user);
      return { reply: advance(session, `Got it, ${email}.`), draftChanged: true, action: { type: 'offer_save_contact', name: p.name, email } };
    }
    case 'message': {
      d.content = cleanText(e.message || raw, 5000);
      if (!d.content) return { reply: 'What would you like the email to say?' };
      await generateBody(session, user);
      session.pending = null;
      return { reply: advance(session), draftChanged: true };
    }
    case 'subject': {
      const subj = cleanHeader(e.subject || raw, 255);
      if (!subj) return { reply: 'What should the subject be?' };
      d.subject = subj;
      session.pending = null;
      return { reply: advance(session, `Subject set to "${subj}".`), draftChanged: true };
    }
    case 'select_contact':
      return handleSelect(session, user, nlp);
    case 'read_offer':
      return { reply: 'Would you like me to read the email before sending? Please say yes or no.' };
    case 'send_confirm':
      return { reply: 'I need a clear yes or no. Would you like to send this email?' };
    default:
      return handleUnknown(session, user, nlp);
  }
}

async function handleSelect(session, user, nlp, selection) {
  const p = session.pending;
  if (!p || p.type !== 'select_contact') return { reply: "There's no contact choice waiting right now." };
  let chosen = null;
  if (selection?.contact_id) chosen = p.candidates.find((c) => c.id === Number(selection.contact_id));
  const e = nlp?.entities || {};
  if (!chosen && Number.isInteger(e.ordinal) && e.ordinal >= 1) chosen = p.candidates[e.ordinal - 1];
  if (!chosen && e.ordinal === -1) chosen = p.candidates[p.candidates.length - 1];
  if (!chosen) {
    const spoken = (e.value || nlp?.text || '').toLowerCase();
    const hits = p.candidates.filter(
      (c) => spoken.includes(c.email.toLowerCase()) || (c.name && spoken.includes(c.name.toLowerCase()))
    );
    if (hits.length === 1) chosen = hits[0];
  }
  if (!chosen) {
    return { reply: `Please choose one of: ${p.candidates.map((c, i) => `${i + 1}. ${c.name}`).join(', ')}.` };
  }
  addRecipient(session.draft, p.field || 'to', { name: chosen.name, email: chosen.email });
  session.pending = null;
  await refreshGreeting(session, user);
  return { reply: advance(session, `Okay, ${chosen.name}.`), draftChanged: true };
}

function handleConfirm(session) {
  if (session.pending?.type === 'read_offer') {
    session.state = 'AWAITING_CONFIRMATION';
    session.pending = { type: 'send_confirm' };
    const question = 'Would you like to send this email?';
    return { reply: question, speak: [readout(session.draft), question], action: { type: 'read_draft' } };
  }
  if (session.state === 'AWAITING_CONFIRMATION') {
    session.pending = { type: 'send_confirm', confirmed: true };
    return {
      reply: 'Sending your email now.',
      action: { type: 'execute_send', session_id: session.id, draft_version: session.draft_version },
    };
  }
  if (session.pending?.type === 'select_contact') return { reply: 'Please tell me which contact to use.' };
  if (session.state === 'FAILED') {
    return { reply: 'The last attempt failed. Say "send the email" to try again, or "cancel" to stop.' };
  }
  return { reply: "There's nothing waiting for confirmation right now." };
}

function handleReject(session) {
  if (session.pending?.type === 'read_offer') {
    session.state = 'AWAITING_CONFIRMATION';
    session.pending = { type: 'send_confirm' };
    return { reply: 'Okay. Would you like to send this email?' };
  }
  if (session.state === 'AWAITING_CONFIRMATION') {
    session.state = 'REVIEW';
    session.pending = null;
    return { reply: "Okay, I haven't sent it. You can edit the email, tell me what to change, or say send when you're ready." };
  }
  if (session.pending?.type === 'select_contact') {
    const name = session.pending.name;
    session.pending = { type: 'recipient_email', field: session.pending.field, name };
    return { reply: `Okay. What is ${name}'s email address?` };
  }
  return { reply: 'Okay.' };
}

function handleCancel(session) {
  if (isActive(session) || session.pending) {
    session.state = 'CANCELLED';
    session.pending = null;
    return { reply: 'Cancelled. The email was not sent.', action: { type: 'cancelled' }, draftChanged: true };
  }
  return { reply: "There's nothing to cancel right now." };
}

function handleRead(session, user, nlp, ctx) {
  const e = nlp.entities || {};
  const wantsDraft = e.target === 'draft' || (e.target !== 'inbox' && isActive(session) && (session.draft.body || session.draft.to.length));
  if (wantsDraft) {
    const text = readout(session.draft);
    if (session.state === 'REVIEW' || session.pending?.type === 'read_offer') {
      session.state = 'AWAITING_CONFIRMATION';
      session.pending = { type: 'send_confirm' };
      const q = 'Would you like to send this email?';
      return { reply: q, speak: [text, q], action: { type: 'read_draft' } };
    }
    if (session.state === 'AWAITING_CONFIRMATION') {
      const q = 'Would you like to send this email?';
      return { reply: q, speak: [text, q], action: { type: 'read_draft' } };
    }
    const next = advance(session);
    return { reply: next, speak: [text, next], action: { type: 'read_draft' } };
  }
  const row = ctx.contextEmailId
    ? emailModel.getRow(user.id, ctx.contextEmailId)
    : emailModel.latestInbox(user.id, { fromQuery: e.sender || undefined, unreadOnly: e.unread_only || false });
  if (!row) {
    return {
      reply: e.sender
        ? `I couldn't find any email from ${e.sender} in your inbox.`
        : 'There are no messages in your inbox to read. Connect an IMAP account in Settings to sync your inbox.',
    };
  }
  emailModel.setFlags(user.id, row.id, { is_read: true });
  const email = emailModel.toPublic(row, { full: true });
  const from = email.from.name || email.from.email || 'an unknown sender';
  const text = `Email from ${from}. Subject: ${email.subject || 'no subject'}. ${email.body_text || ''}`;
  return { reply: `Reading the email from ${from}.`, speak: [text], action: { type: 'read_email', email } };
}

async function handleModify(session, user, nlp) {
  if (!isActive(session)) {
    return { reply: "There's no email being composed right now. Say something like 'Send an email to Rahul'." };
  }
  const e = nlp.entities || {};
  const d = session.draft;
  const field = e.field;
  const op = e.operation || 'set';
  let prefix = '';

  if (field === 'subject') {
    if (!e.value) {
      session.pending = { type: 'subject' };
      session.state = 'COMPOSING';
      return { reply: 'What should the new subject be?' };
    }
    d.subject = cleanHeader(e.value, 255);
    prefix = `I changed the subject to "${d.subject}".`;
  } else if (field === 'body') {
    if (!e.value) {
      session.pending = { type: 'message' };
      session.state = 'COMPOSING';
      return { reply: 'What should the message say instead?' };
    }
    d.content = op === 'add' && d.content ? `${d.content}. ${e.value}` : e.value;
    await generateBody(session, user);
    prefix = op === 'add' ? 'I added that to the message.' : 'I updated the message.';
  } else if (['to', 'cc', 'bcc'].includes(field)) {
    if (op === 'remove') {
      const n = removeRecipients(d, field, e);
      prefix = n ? `Removed from ${FIELD_LABEL[field]}.` : `I couldn't find that person in ${FIELD_LABEL[field]}.`;
    } else {
      const people = [...(e.recipients || []), ...(e.cc || []), ...(e.bcc || [])];
      if (!people.length) return { reply: `Who should I add to ${FIELD_LABEL[field]}?` };
      if (op === 'set') d[field] = [];
      const res = resolveRecipients(user.id, d, field, people);
      applyResolution(session, res);
      if (res.added.length) prefix = `Added ${describeList(res.added)} to ${FIELD_LABEL[field]}.`;
      if (field === 'to' && res.added.length) await refreshGreeting(session, user);
    }
  } else {
    return { reply: 'What would you like to change — the recipients, CC, subject, or message?' };
  }
  if (session.state === 'AWAITING_CONFIRMATION' || session.state === 'FAILED') session.state = 'REVIEW';
  return { reply: advance(session, prefix), draftChanged: true };
}

async function handleTone(session, user, nlp) {
  if (!isActive(session) || !session.draft.body) {
    return { reply: "There's no email body to rewrite yet. Tell me what the email should say first." };
  }
  const tone = nlp.entities?.tone || 'professional';
  const res = await nlpService.generate({
    mode: 'rewrite',
    body: session.draft.body,
    tone,
    sender_name: user.full_name,
    recipient_name: session.draft.to.length === 1 ? firstName(session.draft.to[0]) : '',
  });
  session.draft.tone = tone;
  session.draft.body = res.body;
  session.draft.generated_body = res.body;
  if (session.state === 'AWAITING_CONFIRMATION' || session.state === 'FAILED') session.state = 'REVIEW';
  session.pending = null;
  return { reply: advance(session, `I rewrote the email in a more ${tone} tone.`), draftChanged: true };
}

function saveSessionDraft(session, user) {
  const d = session.draft;
  const data = { to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, body_text: d.body };
  let row = d.draft_email_id ? emailModel.getRow(user.id, d.draft_email_id) : null;
  if (row && row.folder === 'drafts' && row.status !== 'sending') {
    row = emailModel.updateDraft(user.id, row.id, data);
  } else {
    row = emailModel.insertEmail(user.id, { ...data, folder: 'drafts', status: 'draft', created_via: 'voice' });
  }
  d.draft_email_id = row.id;
  return row;
}

function handleSaveDraft(session, user) {
  const d = session.draft;
  if (!d.to.length && !d.subject && !d.body) return { reply: 'There is nothing to save yet.' };
  const row = saveSessionDraft(session, user);
  return { reply: 'Saved to your drafts.', action: { type: 'draft_saved', email_id: row.id }, draftChanged: true };
}

function handleMailboxAction(session, user, nlp, ctx) {
  const e = nlp.entities || {};
  if (nlp.intent === 'search_email') {
    const q = e.query || '';
    const folder = ['inbox', 'sent', 'drafts', 'trash'].includes(e.folder) ? e.folder : 'inbox';
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (e.sender) params.set('from', e.sender);
    const what = [q && `"${q}"`, e.sender && `from ${e.sender}`].filter(Boolean).join(' ');
    return {
      reply: what ? `Searching ${folder} for emails ${what}.` : `Opening ${folder}.`,
      action: { type: 'navigate', to: `/${folder}${params.toString() ? `?${params}` : ''}` },
    };
  }
  const row = findMailboxTarget(user.id, e, ctx.contextEmailId);
  if (!row) {
    return { reply: e.sender ? `I couldn't find an email from ${e.sender}.` : "I couldn't find an email to work with." };
  }
  const email = emailModel.toPublic(row);
  const label = `"${email.subject || 'no subject'}" from ${email.from.name || email.from.email || 'you'}`;
  if (nlp.intent === 'delete_email') {
    return {
      reply: `Do you want to move ${label} to trash? Please confirm on screen.`,
      action: { type: 'confirm_delete', email },
    };
  }
  const mode = nlp.intent === 'forward_email' ? 'forward' : e.reply_all ? 'reply_all' : 'reply';
  let toParam = '';
  let note = '';
  if (mode === 'forward' && e.recipients?.length) {
    // Only unambiguous contacts (or literal addresses) are pre-filled; nothing is invented.
    const resolved = [];
    const unresolved = [];
    for (const r of e.recipients) {
      if (r.email && isEmail(r.email)) resolved.push(r.email);
      else {
        const m = contactModel.resolveName(user.id, r.name);
        if (m.length === 1) resolved.push(m[0].email);
        else unresolved.push(r.name);
      }
    }
    if (resolved.length) toParam = `&to=${encodeURIComponent(resolved.join(','))}`;
    if (unresolved.length) note = ` Please add ${unresolved.join(' and ')} manually — I couldn't match them to a single contact.`;
  }
  return {
    reply: (mode === 'forward' ? `Opening a forward of ${label}.` : `Opening a reply to ${label}.`) + note,
    action: { type: 'navigate', to: `/compose?mode=${mode}&id=${email.id}${toParam}` },
  };
}

function handleUnknown(session, user, nlp) {
  const p = session.pending;
  if (p && isActive(session) && ['message', 'subject', 'recipient'].includes(p.type)) {
    return handleProvide(session, user, { ...nlp, intent: 'provide_information', entities: { ...(nlp.entities || {}), value: nlp.text } });
  }
  if (session.state === 'AWAITING_CONFIRMATION') {
    return { reply: 'I need a clear yes or no. Would you like to send this email?' };
  }
  if (p?.type === 'read_offer') return { reply: 'Would you like me to read the email? Please say yes or no.' };
  return {
    reply:
      "Sorry, I didn't understand that. You can say things like \"Send an email to Rahul saying the report is ready\", \"Read my latest email\", or \"Search for invoices\".",
  };
}

const HELP =
  'You can say: "Send an email to Rahul saying the report is ready", "Add Priya in CC", "Change the subject to Meeting Reminder", "Make it more professional", "Read the email", "Send the email", "Cancel", "Read my latest email", "Reply to the last email from Alex", or "Search for invoices".';

// ───────────────────────── public API ─────────────────────────

function getOrCreate(userId, sessionId) {
  if (sessionId) {
    const s = sessionModel.get(userId, sessionId);
    if (s) return s;
  }
  return sessionModel.create(userId);
}

/**
 * Processes one utterance. `clientDraft` (optional) is the on-screen draft so manual
 * edits made on the Compose page are respected before the command is applied.
 */
async function processUtterance(user, { sessionId, transcript, clientDraft, selection, contextEmailId }) {
  const session = getOrCreate(user.id, sessionId);
  let draftChanged = false;

  if (clientDraft) {
    const incoming = normaliseClientDraft(clientDraft);
    const d = session.draft;
    const differs =
      JSON.stringify([incoming.to, incoming.cc, incoming.bcc, incoming.subject, incoming.body]) !==
      JSON.stringify([d.to, d.cc, d.bcc, d.subject, d.body]);
    // An existing draft being edited on the Compose page joins the session so a voice
    // confirmation sends that draft (with its stored attachments) instead of a copy.
    const draftEmailId = Number(clientDraft.draft_email_id) || null;
    if (draftEmailId && draftEmailId !== d.draft_email_id) {
      const row = emailModel.getRow(user.id, draftEmailId);
      if (row && row.folder === 'drafts') {
        d.draft_email_id = row.id;
        draftChanged = true;
      }
    }
    if (differs) {
      Object.assign(d, incoming);
      draftChanged = true;
      if (!isActive(session) && (d.to.length || d.subject || d.body)) session.state = 'COMPOSING';
      if (session.state === 'AWAITING_CONFIRMATION') {
        session.state = 'REVIEW';
        session.pending = null;
      }
    }
  }

  if (session.state === 'SENDING') {
    return { session: publicSession(session), reply: 'Your email is being sent. Please wait a moment.' };
  }

  // Structured contact selection from the UI (no NLP round-trip needed).
  if (selection && session.pending?.type === 'select_contact') {
    const out = await handleSelect(session, user, null, selection);
    sessionModel.save(session, { draftChanged: draftChanged || out.draftChanged });
    return { session: publicSession(session), ...out };
  }

  const text = cleanText(transcript, 2000);
  if (!text) throw ApiError.badRequest('transcript is required', { field: 'transcript' });

  if (draftChanged) sessionModel.save(session, { draftChanged: true });
  const nlp = await nlpService.processText(text, {
    state: session.state,
    pending: session.pending?.type || null,
    has_draft: isActive(session),
    draft: { subject: session.draft.subject, body: session.draft.body, to: session.draft.to, cc: session.draft.cc },
  });
  nlp.text = text;

  const ctx = { contextEmailId };
  let out;
  switch (nlp.intent) {
    case 'compose_email':
    case 'send_email':
      out = await handleCompose(session, user, nlp);
      break;
    case 'provide_information':
      out = await handleProvide(session, user, nlp);
      break;
    case 'select_option':
      out = session.pending?.type === 'select_contact' ? await handleSelect(session, user, nlp) : handleUnknown(session, user, nlp);
      break;
    case 'confirm':
      out = handleConfirm(session);
      break;
    case 'reject':
      out = handleReject(session);
      break;
    case 'cancel':
      out = handleCancel(session);
      break;
    case 'read_email':
      out = handleRead(session, user, nlp, ctx);
      break;
    case 'modify_email':
      out = await handleModify(session, user, nlp);
      break;
    case 'change_tone':
      out = await handleTone(session, user, nlp);
      break;
    case 'save_draft':
      out = handleSaveDraft(session, user);
      break;
    case 'search_email':
    case 'reply_email':
    case 'forward_email':
    case 'delete_email':
      out = handleMailboxAction(session, user, nlp, ctx);
      break;
    case 'help':
      out = { reply: HELP };
      break;
    default:
      out = await handleUnknown(session, user, nlp);
  }

  sessionModel.save(session, { draftChanged: draftChanged || Boolean(out.draftChanged) });
  if (out.action?.type === 'execute_send') out.action.draft_version = session.draft_version;

  voiceHistoryModel.record(user.id, {
    sessionId: session.id,
    transcript: text,
    intent: nlp.intent,
    confidence: nlp.confidence,
    responseText: out.reply,
  });

  return {
    session: publicSession(session),
    reply: out.reply,
    speak: out.speak || [out.reply],
    action: out.action || null,
    nlp: { intent: nlp.intent, confidence: nlp.confidence, entities: nlp.entities },
  };
}

/**
 * Sends the session draft after explicit user confirmation.
 * Only succeeds from AWAITING_CONFIRMATION, and only once (compare-and-swap to SENDING).
 */
async function confirmSend(user, { sessionId, draftVersion, uploads }) {
  const session = sessionModel.get(user.id, sessionId);
  if (!session) throw ApiError.notFound('Assistant session not found');
  if (session.state === 'SENT') {
    throw ApiError.conflict('This email has already been sent.', 'DUPLICATE_SUBMISSION', { email_id: session.sent_email_id });
  }
  if (session.state !== 'AWAITING_CONFIRMATION') {
    throw ApiError.conflict('The email is not awaiting confirmation. Review it and confirm again.', 'NOT_AWAITING_CONFIRMATION');
  }
  if (draftVersion !== undefined && draftVersion !== null && Number(draftVersion) !== session.draft_version) {
    throw ApiError.conflict('The email changed after you reviewed it. Please review and confirm again.', 'DRAFT_CHANGED');
  }
  const d = session.draft;
  if (!d.to.length) throw ApiError.badRequest('The email has no recipient', { field: 'to' });
  if (!d.subject) throw ApiError.badRequest('The email has no subject', { field: 'subject' });
  if (!d.body) throw ApiError.badRequest('The email has no message', { field: 'body' });

  if (!sessionModel.transition(user.id, session.id, 'AWAITING_CONFIRMATION', 'SENDING')) {
    throw ApiError.conflict('This email is already being sent.', 'DUPLICATE_SUBMISSION');
  }

  let draftId = null;
  if (d.draft_email_id) {
    const row = emailModel.getRow(user.id, d.draft_email_id);
    if (row && row.folder === 'drafts' && ['draft', 'failed'].includes(row.status)) draftId = row.id;
  }

  try {
    const result = await emailService.sendAndRecord({
      userId: user.id,
      message: { to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, body_text: d.body },
      uploads,
      draftId,
      clientRequestId: draftId ? null : `assistant:${session.id}:${session.draft_version}`,
      createdVia: 'voice',
    });
    session.state = 'SENT';
    session.pending = null;
    session.sent_email_id = result.email.id;
    session.last_error = null;
    sessionModel.save(session);
    const reply = `Your email was successfully sent to ${describeList(d.to)}.`;
    voiceHistoryModel.record(user.id, { sessionId: session.id, transcript: '[confirmed send]', intent: 'send_result', responseText: reply });
    return { session: publicSession(session), reply, speak: [reply], result };
  } catch (err) {
    const failedEmail = err.details?.email;
    if (failedEmail?.id) d.draft_email_id = failedEmail.id;
    const isSendFailure = err.code === 'SEND_FAILED';
    // Configuration / validation problems: return to review so the user can fix and retry.
    session.state = isSendFailure ? 'FAILED' : 'AWAITING_CONFIRMATION';
    session.pending = isSendFailure ? null : { type: 'send_confirm' };
    session.last_error = err.message;
    sessionModel.save(session);
    err.details = { ...(err.details || {}), session: publicSession(session) };
    throw err;
  }
}

function getSession(userId, id) {
  const s = sessionModel.get(userId, id);
  if (!s) throw ApiError.notFound('Assistant session not found');
  return publicSession(s);
}

function newSession(userId) {
  return publicSession(sessionModel.create(userId));
}

function cancelSession(userId, id) {
  const s = sessionModel.get(userId, id);
  if (!s) throw ApiError.notFound('Assistant session not found');
  if (s.state === 'SENDING') throw ApiError.conflict('The email is already being sent and cannot be cancelled.', 'ALREADY_SENDING');
  if (s.state !== 'SENT') {
    s.state = 'CANCELLED';
    s.pending = null;
    sessionModel.save(s);
  }
  return publicSession(s);
}

/** Replaces the draft with on-screen edits; a reviewed email must be re-confirmed. */
function syncDraft(userId, id, clientDraft) {
  const s = sessionModel.get(userId, id);
  if (!s) throw ApiError.notFound('Assistant session not found');
  if (['SENDING', 'SENT'].includes(s.state)) throw ApiError.conflict('This email has already been sent.', 'ALREADY_SENT');
  Object.assign(s.draft, normaliseClientDraft(clientDraft));
  const draftEmailId = Number(clientDraft.draft_email_id) || null;
  if (draftEmailId) {
    const row = emailModel.getRow(userId, draftEmailId);
    if (row && row.folder === 'drafts') s.draft.draft_email_id = row.id;
  }
  if (s.state === 'AWAITING_CONFIRMATION' || s.state === 'FAILED') s.state = 'REVIEW';
  if (!isActive(s)) s.state = 'COMPOSING';
  s.pending = null;
  sessionModel.save(s, { draftChanged: true });
  return publicSession(s);
}

/** Moves a reviewed draft straight to AWAITING_CONFIRMATION (the on-screen "Send" button). */
function requestConfirmation(userId, id) {
  const s = sessionModel.get(userId, id);
  if (!s) throw ApiError.notFound('Assistant session not found');
  const d = s.draft;
  if (!d.to.length || !d.subject || !d.body) {
    throw ApiError.badRequest('Recipient, subject and message are required before sending');
  }
  if (!['COMPOSING', 'REVIEW', 'FAILED', 'AWAITING_CONFIRMATION'].includes(s.state)) {
    throw ApiError.conflict(`Cannot request confirmation from state ${s.state}`, 'INVALID_STATE');
  }
  s.state = 'AWAITING_CONFIRMATION';
  s.pending = { type: 'send_confirm' };
  sessionModel.save(s);
  return publicSession(s);
}

module.exports = {
  processUtterance,
  confirmSend,
  getSession,
  newSession,
  cancelSession,
  syncDraft,
  requestConfirmation,
  readout,
};

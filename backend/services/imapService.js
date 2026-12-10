// Real inbox synchronisation over IMAP (ImapFlow + mailparser).
// Only messages actually fetched from the provider are stored with source = 'imap'.
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { config } = require('../config/env');
const logger = require('../utils/logger');
const accountModel = require('../models/accountModel');
const emailModel = require('../models/emailModel');
const notificationService = require('./notificationService');

const running = new Set();

function clientFor(account) {
  return new ImapFlow({
    host: account.imap_host,
    port: account.imap_port || 993,
    secure: Boolean(account.imap_secure),
    auth: { user: account.imap_user, pass: account.imap_pass },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 60000,
    tls: config.imap.allowSelfSigned ? { rejectUnauthorized: false } : undefined,
  });
}

function describeImapError(err) {
  if (err.authenticationFailed || /auth/i.test(err.responseText || '')) {
    return 'The IMAP server rejected the username or password.';
  }
  if (['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET'].includes(err.code)) {
    return `Could not connect to the IMAP server (${err.code}).`;
  }
  return `IMAP error: ${String(err.responseText || err.message || 'unknown').slice(0, 200)}`;
}

async function testImap(account) {
  const client = clientFor(account);
  try {
    await client.connect();
    const status = await client.status('INBOX', { messages: true });
    return { ok: true, message: `IMAP connection verified (${status.messages} messages in INBOX)` };
  } catch (err) {
    return { ok: false, message: describeImapError(err) };
  } finally {
    await client.logout().catch(() => client.close());
  }
}

const addrList = (a) => (a?.value || []).map((v) => ({ name: v.name || '', email: v.address || '' })).filter((v) => v.email);

/**
 * Fetches the newest `maxMessages` messages from INBOX and stores unseen UIDs.
 * Returns { fetched, inserted }.
 */
async function syncAccount(rawAccount) {
  const account = accountModel.withSecrets(rawAccount);
  if (!account.imap_host || !account.imap_user || !account.imap_pass) {
    return { fetched: 0, inserted: 0, skipped: 'IMAP not configured' };
  }
  if (running.has(account.id)) return { fetched: 0, inserted: 0, skipped: 'Sync already running' };
  running.add(account.id);
  const client = clientFor(account);
  let fetched = 0;
  let inserted = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const total = client.mailbox.exists || 0;
      if (total > 0) {
        const start = Math.max(1, total - config.imap.maxMessages + 1);
        const known = emailModel.knownUids(account.id, 'INBOX');
        const wanted = [];
        for await (const m of client.fetch(`${start}:*`, { uid: true, flags: true })) {
          if (!known.has(m.uid)) wanted.push({ uid: m.uid, seen: m.flags?.has('\\Seen') });
        }
        for (const w of wanted) {
          const msg = await client.fetchOne(String(w.uid), { source: true }, { uid: true });
          if (!msg?.source) continue;
          fetched += 1;
          const parsed = await simpleParser(msg.source);
          const from = parsed.from?.value?.[0] || {};
          const id = emailModel.insertSynced(account.user_id, account.id, {
            mailbox: 'INBOX',
            uid: w.uid,
            seen: w.seen,
            messageId: parsed.messageId,
            inReplyTo: parsed.inReplyTo,
            references: Array.isArray(parsed.references) ? parsed.references.join(' ') : parsed.references,
            fromName: from.name,
            fromAddress: from.address,
            to: addrList(parsed.to),
            cc: addrList(parsed.cc),
            subject: parsed.subject || '',
            text: parsed.text || (parsed.html ? String(parsed.html).replace(/<[^>]+>/g, ' ') : ''),
            html: typeof parsed.html === 'string' ? parsed.html : null,
            date: (parsed.date || new Date()).toISOString(),
          });
          if (id) inserted += 1;
        }
      }
    } finally {
      lock.release();
    }
    accountModel.recordSync(account.id, 'ok');
    if (inserted > 0) {
      notificationService.notify(account.user_id, {
        type: 'inbox_sync',
        title: 'New email',
        message: `${inserted} new message${inserted === 1 ? '' : 's'} synced from ${account.email_address}.`,
        link: '/inbox',
      });
      notificationService.emitToUser(account.user_id, 'inbox:updated', { inserted });
    }
    return { fetched, inserted };
  } catch (err) {
    const message = describeImapError(err);
    accountModel.recordSync(account.id, 'error', message);
    logger.warn('IMAP sync failed', { accountId: account.id, code: err.code });
    const e = new Error(message);
    e.status = 502;
    e.code = 'IMAP_SYNC_FAILED';
    throw e;
  } finally {
    running.delete(account.id);
    await client.logout().catch(() => client.close());
  }
}

let timer = null;
function startScheduler() {
  const minutes = config.imap.syncIntervalMinutes;
  if (!minutes || minutes <= 0) return;
  timer = setInterval(async () => {
    for (const acc of accountModel.listSyncable()) {
      await syncAccount(acc).catch(() => {});
    }
  }, minutes * 60 * 1000);
  timer.unref();
}
function stopScheduler() {
  if (timer) clearInterval(timer);
}

module.exports = { syncAccount, testImap, startScheduler, stopScheduler };

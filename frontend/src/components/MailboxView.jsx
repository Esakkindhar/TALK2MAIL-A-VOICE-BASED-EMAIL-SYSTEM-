// Shared list + reader used by Inbox, Sent, Drafts and Trash (one implementation, no duplication).
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useToast } from '../context/ToastContext';
import ConfirmDialog from './ConfirmDialog';
import EmailCard from './EmailCard';
import EmailReader from './EmailReader';
import EmptyState from './EmptyState';
import Icon from './Icon';
import LoadingSpinner from './LoadingSpinner';

const COPY = {
  inbox: { icon: 'inbox', empty: 'Your inbox is empty', hint: 'Messages appear here after they are synced from your email provider over IMAP.' },
  sent: { icon: 'send', empty: 'No sent emails yet', hint: 'Emails you send — by voice or by typing — will appear here.' },
  drafts: { icon: 'draft', empty: 'No drafts', hint: 'Say “save it as a draft” or press Save draft while composing.' },
  trash: { icon: 'trash', empty: 'Trash is empty', hint: 'Deleted emails stay here until you restore or permanently delete them.' },
};
const PAGE_SIZE = 20;

export default function MailboxView({ folder }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const from = params.get('from') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const filter = params.get('filter') || 'all';
  const selectedId = Number(params.get('id')) || null;

  const [search, setSearch] = useState(q);
  const [items, setItems] = useState([]);
  const [meta, setMeta] = useState({ pagination: { page: 1, pages: 1, total: 0 } });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [readerLoading, setReaderLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);

  const setParam = useCallback(
    (patch) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === '' || (k === 'page' && v === 1) || (k === 'filter' && v === 'all')) next.delete(k);
        else next.set(k, String(v));
      }
      setParams(next, { replace: false });
    },
    [params, setParams]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.emails.list({
        folder,
        q: q || undefined,
        from: from || undefined,
        page,
        limit: PAGE_SIZE,
        unread: filter === 'unread' || undefined,
        starred: filter === 'starred' || undefined,
      });
      setItems(res.data);
      setMeta(res.meta);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [folder, q, from, page, filter]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => setSearch(q), [q]);
  useEffect(() => {
    const h = () => load();
    window.addEventListener('vm:inbox-updated', h);
    return () => window.removeEventListener('vm:inbox-updated', h);
  }, [load]);

  // Load the selected email (deep-linkable via ?id=).
  useEffect(() => {
    let cancelled = false;
    if (!selectedId) {
      setSelected(null);
      return undefined;
    }
    setReaderLoading(true);
    api.emails
      .get(selectedId)
      .then(async (email) => {
        if (cancelled) return;
        if (email.folder !== folder) {
          setSelected(null);
          return;
        }
        setSelected(email);
        if (email.folder === 'inbox' && !email.is_read) {
          const updated = await api.emails.update(email.id, { is_read: true });
          if (!cancelled) {
            setSelected(updated);
            setItems((list) => list.map((e) => (e.id === email.id ? { ...e, is_read: true } : e)));
            window.dispatchEvent(new CustomEvent('vm:mail-changed'));
          }
        }
      })
      .catch((err) => !cancelled && toast.error(err.message))
      .finally(() => !cancelled && setReaderLoading(false));
    return () => {
      cancelled = true;
    };
  }, [selectedId, folder, toast]);

  const open = (email) => {
    if (folder === 'drafts') navigate(`/compose?draft=${email.id}`);
    else setParam({ id: email.id });
  };

  const changed = () => {
    window.dispatchEvent(new CustomEvent('vm:mail-changed'));
    load();
  };

  const sync = async () => {
    setSyncing(true);
    try {
      const r = await api.emails.sync();
      const inserted = r.results.reduce((n, x) => n + (x.inserted || 0), 0);
      const failed = r.results.filter((x) => !x.ok);
      if (failed.length) toast.error(failed.map((f) => `${f.email_address}: ${f.error}`).join(' '));
      toast.success(inserted ? `${inserted} new message${inserted === 1 ? '' : 's'} synced` : 'Inbox is up to date');
      changed();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSyncing(false);
    }
  };

  const toggleStar = async (email) => {
    try {
      const u = await api.emails.update(email.id, { is_starred: !email.is_starred });
      setItems((list) => list.map((e) => (e.id === email.id ? { ...e, is_starred: u.is_starred } : e)));
      if (selected?.id === email.id) setSelected(u);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const toggleRead = async (email) => {
    try {
      const u = await api.emails.update(email.id, { is_read: !email.is_read });
      setSelected(u);
      setItems((list) => list.map((e) => (e.id === email.id ? { ...e, is_read: u.is_read } : e)));
      window.dispatchEvent(new CustomEvent('vm:mail-changed'));
    } catch (err) {
      toast.error(err.message);
    }
  };

  const runConfirmed = async () => {
    setBusy(true);
    try {
      if (confirm.kind === 'trash') {
        await api.emails.remove(confirm.email.id);
        toast.success('Moved to Trash');
      } else if (confirm.kind === 'forever') {
        await api.emails.remove(confirm.email.id, true);
        toast.success('Email permanently deleted');
      } else if (confirm.kind === 'empty') {
        const r = await api.emails.emptyTrash();
        toast.success(`${r.deleted} email${r.deleted === 1 ? '' : 's'} permanently deleted`);
      }
      setParam({ id: null });
      changed();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const restore = async (email) => {
    try {
      const r = await api.emails.update(email.id, { restore: true });
      toast.success(`Restored to ${r.folder}`);
      setParam({ id: null });
      changed();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const copy = COPY[folder];
  const sync_ = meta.inbox_sync;
  const { pagination } = meta;

  return (
    <div className={`mailbox ${selectedId ? 'has-selection' : ''}`}>
      <section className="mailbox-list card">
        <div className="mailbox-toolbar">
          <form
            className="search-box"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              setParam({ q: search.trim(), page: 1, id: null });
            }}
          >
            <Icon name="search" size={16} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${folder}`} aria-label={`Search ${folder}`} />
            {(q || from) && (
              <button type="button" className="icon-button" aria-label="Clear search" onClick={() => setParam({ q: null, from: null, page: 1 })}>
                <Icon name="x" size={14} />
              </button>
            )}
          </form>
          <div className="mailbox-tools">
            {folder === 'inbox' && (
              <button type="button" className="btn btn-soft btn-sm" onClick={sync} disabled={syncing || !sync_?.configured} title={sync_?.configured ? 'Fetch new mail from your provider' : 'Add an IMAP account in Profile to sync'}>
                <Icon name="refresh" size={15} className={syncing ? 'spin' : ''} /> {syncing ? 'Syncing…' : 'Sync'}
              </button>
            )}
            {folder === 'trash' && items.length > 0 && (
              <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => setConfirm({ kind: 'empty' })}>
                Empty trash
              </button>
            )}
          </div>
        </div>

        {folder === 'inbox' && (
          <div className="filter-chips" role="tablist" aria-label="Filter">
            {['all', 'unread', 'starred'].map((f) => (
              <button key={f} type="button" role="tab" aria-selected={filter === f} className={`chip-tab ${filter === f ? 'active' : ''}`} onClick={() => setParam({ filter: f, page: 1 })}>
                {f[0].toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
        )}

        {folder === 'inbox' && sync_ && !sync_.configured && (
          <div className="notice notice-info">
            <Icon name="inbox" size={16} />
            <span>
              Inbox sync isn’t set up. VoiceMail only shows messages actually fetched from your provider over IMAP.{' '}
              <Link to="/profile#accounts">Connect an email account</Link>.
            </span>
          </div>
        )}
        {folder === 'inbox' && sync_?.accounts?.some((a) => a.last_sync_status === 'error') && (
          <div className="notice notice-danger">
            <Icon name="alert" size={16} /> {sync_.accounts.find((a) => a.last_sync_status === 'error').last_sync_error}
          </div>
        )}
        {(q || from) && (
          <p className="hint search-summary">
            {pagination.total} result{pagination.total === 1 ? '' : 's'} {q && <>for “{q}”</>} {from && <>from “{from}”</>}
          </p>
        )}

        {loading ? (
          <LoadingSpinner label={`Loading ${folder}…`} />
        ) : error ? (
          <div className="notice notice-danger">
            <Icon name="alert" size={16} /> {error}
            <button type="button" className="btn btn-soft btn-sm" onClick={load}>
              Retry
            </button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={copy.icon} title={q || from ? 'No matching emails' : copy.empty}>
            {q || from ? 'Try a different search.' : copy.hint}
          </EmptyState>
        ) : (
          <div className="email-list">
            {items.map((e) => (
              <EmailCard key={e.id} email={e} active={e.id === selectedId} onOpen={open} onToggleStar={folder !== 'trash' ? toggleStar : undefined} />
            ))}
          </div>
        )}

        {pagination.pages > 1 && (
          <nav className="pagination" aria-label="Pagination">
            <button type="button" className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => setParam({ page: page - 1 })}>
              <Icon name="chevronLeft" size={14} /> Prev
            </button>
            <span>
              Page {pagination.page} of {pagination.pages}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={page >= pagination.pages} onClick={() => setParam({ page: page + 1 })}>
              Next <Icon name="chevronRight" size={14} />
            </button>
          </nav>
        )}
      </section>

      <section className="mailbox-reader card" aria-live="polite">
        {readerLoading ? (
          <LoadingSpinner label="Opening email…" />
        ) : selected ? (
          <EmailReader
            email={selected}
            onBack={() => setParam({ id: null })}
            onTrash={(email) => setConfirm({ kind: 'trash', email })}
            onRestore={restore}
            onDeleteForever={(email) => setConfirm({ kind: 'forever', email })}
            onToggleRead={toggleRead}
            onToggleStar={toggleStar}
          />
        ) : (
          <EmptyState icon="mail" title="Select an email">
            Choose a message to read it, hear it aloud, reply or forward.
          </EmptyState>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(confirm)}
        danger
        busy={busy}
        title={confirm?.kind === 'trash' ? 'Move to Trash?' : confirm?.kind === 'empty' ? 'Empty Trash?' : 'Delete forever?'}
        confirmLabel={confirm?.kind === 'trash' ? 'Move to Trash' : 'Delete permanently'}
        onConfirm={runConfirmed}
        onCancel={() => setConfirm(null)}
      >
        {confirm?.kind === 'trash' && <p>“{confirm.email.subject || 'no subject'}” will be moved to Trash. You can restore it later.</p>}
        {confirm?.kind === 'forever' && <p>“{confirm.email.subject || 'no subject'}” will be permanently deleted. This cannot be undone.</p>}
        {confirm?.kind === 'empty' && <p>All emails in Trash will be permanently deleted. This cannot be undone.</p>}
      </ConfirmDialog>
    </div>
  );
}

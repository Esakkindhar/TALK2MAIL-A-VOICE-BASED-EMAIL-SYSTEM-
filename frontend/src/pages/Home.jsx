import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import EmailCard from '../components/EmailCard';
import EmptyState from '../components/EmptyState';
import Icon from '../components/Icon';
import LoadingSpinner from '../components/LoadingSpinner';
import NotificationPanel from '../components/NotificationPanel';
import { useAuth } from '../context/AuthContext';
import { api, assetUrl } from '../services/api';
import { initials, timeAgo } from '../utils/format';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function Home() {
  const { user, settings } = useAuth();
  const navigate = useNavigate();
  const [stats, setStats] = useState(null);
  const [setup, setSetup] = useState(null);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const [s, profile, contacts, h] = await Promise.all([api.emails.stats(), api.profile.get(), api.contacts.list(), api.nlp.history(5)]);
      setStats(s);
      setHistory(h);
      setSetup({
        verified: profile.user.email_verified,
        account: profile.email_accounts.length > 0 || profile.system_smtp_configured,
        imap: profile.email_accounts.some((a) => a.imap_configured),
        contacts: contacts.length > 0,
        voice: Boolean(settings?.voice_enabled),
      });
    } catch (err) {
      setError(err.message);
    }
  }, [settings?.voice_enabled]);

  useEffect(() => {
    load();
    const h = () => load();
    window.addEventListener('vm:inbox-updated', h);
    window.addEventListener('vm:mail-changed', h);
    return () => {
      window.removeEventListener('vm:inbox-updated', h);
      window.removeEventListener('vm:mail-changed', h);
    };
  }, [load]);

  if (error) return <div className="notice notice-danger"><Icon name="alert" size={16} /> {error}</div>;
  if (!stats || !setup) return <LoadingSpinner label="Loading your dashboard…" />;

  const f = stats.folders;
  const cards = [
    { label: 'Inbox', value: f.inbox.total, sub: `${f.inbox.unread} unread`, icon: 'inbox', to: '/inbox', tone: 'violet' },
    { label: 'Sent', value: f.sent.total, sub: `${stats.sent_last_7_days} in the last 7 days`, icon: 'send', to: '/sent', tone: 'cyan' },
    { label: 'Drafts', value: f.drafts.total, sub: 'Waiting for you', icon: 'draft', to: '/drafts', tone: 'amber' },
    { label: 'Sent by voice', value: stats.sent_by_voice, sub: 'Composed with VoiceMail AI', icon: 'mic', to: '/sent', tone: 'green' },
  ];
  const checklist = [
    { done: setup.verified, label: 'Verify your email address', to: '/home' },
    { done: setup.account, label: 'Connect an email account (SMTP)', to: '/profile#accounts' },
    { done: setup.imap, label: 'Enable inbox sync (IMAP)', to: '/profile#accounts' },
    { done: setup.contacts, label: 'Add contacts so voice can find recipients', to: '/contacts' },
    { done: setup.voice, label: 'Turn on voice responses', to: '/settings' },
  ];
  const remaining = checklist.filter((c) => !c.done).length;

  return (
    <div className="dashboard">
      <section className="hero-card">
        <div className="hero-card-text">
          <span className="eyebrow eyebrow-light">{greeting()}</span>
          <h2>{user.full_name.split(' ')[0]}, what would you like to send today?</h2>
          <p>Say it the way you’d tell a colleague. VoiceMail drafts it, reads it back and waits for your go-ahead.</p>
          <div className="hero-card-actions">
            <button type="button" className="btn btn-light btn-lg" onClick={() => window.dispatchEvent(new CustomEvent('vm:open-assistant'))}>
              <Icon name="mic" size={18} /> Talk to VoiceMail
            </button>
            <button type="button" className="btn btn-ghost-light btn-lg" onClick={() => navigate('/compose')}>
              <Icon name="compose" size={18} /> Quick compose
            </button>
          </div>
        </div>
        <div className="hero-card-orb" aria-hidden="true">
          <span className="orb-core"><Icon name="mic" size={40} /></span>
          <span className="orb-ring r1" />
          <span className="orb-ring r2" />
          <span className="orb-ring r3" />
        </div>
      </section>

      <section className="stat-grid" aria-label="Statistics">
        {cards.map((c) => (
          <Link key={c.label} to={c.to} className={`stat-card tone-${c.tone}`}>
            <span className="stat-icon"><Icon name={c.icon} size={20} /></span>
            <span className="stat-value">{c.value}</span>
            <span className="stat-label">{c.label}</span>
            <span className="stat-sub">{c.sub}</span>
          </Link>
        ))}
      </section>

      <div className="dashboard-grid">
        <section className="card">
          <div className="card-head">
            <h3>Recent activity</h3>
            <Link to="/sent" className="link-button">View all</Link>
          </div>
          {stats.recent.length === 0 ? (
            <EmptyState icon="mail" title="No email activity yet" action={<Link to="/compose" className="btn btn-primary btn-sm">Write your first email</Link>}>
              Sent emails, drafts and synced messages will show up here.
            </EmptyState>
          ) : (
            <div className="email-list">
              {stats.recent.map((e) => (
                <EmailCard key={e.id} email={e} compact onOpen={(em) => navigate(em.folder === 'drafts' ? `/compose?draft=${em.id}` : `/${em.folder}?id=${em.id}`)} />
              ))}
            </div>
          )}
        </section>

        <div className="dashboard-side">
          <section className="card profile-mini">
            {user.profile_image ? <img src={assetUrl(user.profile_image)} alt="" className="avatar avatar-lg" /> : <span className="avatar avatar-lg">{initials(user.full_name)}</span>}
            <div>
              <strong>{user.full_name}</strong>
              <span className="muted">{user.email}</span>
              <span className={`tag ${user.email_verified ? 'tag-green' : 'tag-amber'}`}>{user.email_verified ? 'Verified' : 'Not verified'}</span>
            </div>
            <Link to="/profile" className="icon-button" aria-label="Edit profile"><Icon name="chevronRight" /></Link>
          </section>

          {remaining > 0 && (
            <section className="card">
              <div className="card-head">
                <h3>Get set up</h3>
                <span className="muted">{checklist.length - remaining}/{checklist.length}</span>
              </div>
              <div className="progress"><span style={{ width: `${((checklist.length - remaining) / checklist.length) * 100}%` }} /></div>
              <ul className="checklist">
                {checklist.map((c) => (
                  <li key={c.label} className={c.done ? 'done' : ''}>
                    <span className="check-dot">{c.done && <Icon name="check" size={12} />}</span>
                    {c.done ? c.label : <Link to={c.to}>{c.label}</Link>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card">
            <NotificationPanel embedded limit={5} />
          </section>

          <section className="card">
            <div className="card-head"><h3>Recent voice commands</h3></div>
            {history.length === 0 ? (
              <p className="muted">Your spoken commands will appear here.</p>
            ) : (
              <ul className="voice-history">
                {history.map((h) => (
                  <li key={h.id}>
                    <span className="vh-text">“{h.transcript}”</span>
                    <span className="vh-meta">{(h.intent || '').replace(/_/g, ' ')} · {timeAgo(h.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

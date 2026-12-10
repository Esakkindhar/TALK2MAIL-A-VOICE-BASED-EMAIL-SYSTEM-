import { useCallback, useEffect, useState } from 'react';
import ConfirmDialog from '../components/ConfirmDialog';
import Icon from '../components/Icon';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api, assetUrl } from '../services/api';
import { initials, isEmail, timeAgo } from '../utils/format';

const PRESETS = {
  gmail: { label: 'Gmail', smtp_host: 'smtp.gmail.com', smtp_port: 465, smtp_secure: true, imap_host: 'imap.gmail.com', imap_port: 993, imap_secure: true },
  outlook: { label: 'Outlook / Microsoft 365', smtp_host: 'smtp.office365.com', smtp_port: 587, smtp_secure: false, imap_host: 'outlook.office365.com', imap_port: 993, imap_secure: true },
  yahoo: { label: 'Yahoo Mail', smtp_host: 'smtp.mail.yahoo.com', smtp_port: 465, smtp_secure: true, imap_host: 'imap.mail.yahoo.com', imap_port: 993, imap_secure: true },
  zoho: { label: 'Zoho Mail', smtp_host: 'smtp.zoho.com', smtp_port: 465, smtp_secure: true, imap_host: 'imap.zoho.com', imap_port: 993, imap_secure: true },
  custom: { label: 'Other (custom)', smtp_host: '', smtp_port: 587, smtp_secure: false, imap_host: '', imap_port: 993, imap_secure: true },
};
const BLANK = { label: 'Primary', email_address: '', display_name: '', smtp_host: '', smtp_port: 587, smtp_secure: false, smtp_user: '', smtp_pass: '', imap_host: '', imap_port: 993, imap_secure: true, imap_user: '', imap_pass: '', is_default: false };

function AccountForm({ initial, onSaved, onCancel }) {
  const toast = useToast();
  const [form, setForm] = useState(initial ? { ...BLANK, ...initial, smtp_pass: '', imap_pass: '', imap_host: initial.imap_host || '' } : BLANK);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const applyPreset = (key) => {
    const p = PRESETS[key];
    setForm((f) => ({ ...f, label: key === 'custom' ? f.label : p.label, smtp_host: p.smtp_host, smtp_port: p.smtp_port, smtp_secure: p.smtp_secure, imap_host: p.imap_host, imap_port: p.imap_port, imap_secure: p.imap_secure }));
  };

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!isEmail(form.email_address)) errs.email_address = 'Enter a valid email address';
    if (!form.smtp_host) errs.smtp_host = 'SMTP host is required';
    if (!form.smtp_user) errs.smtp_user = 'SMTP username is required';
    if (!initial && !form.smtp_pass) errs.smtp_pass = 'Password / app password is required';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const body = { ...form, imap_user: form.imap_host ? form.imap_user || form.smtp_user : '', imap_pass: form.imap_host ? form.imap_pass || (initial ? '' : form.smtp_pass) : '' };
    try {
      const saved = initial ? await api.accounts.update(initial.id, body) : await api.accounts.create(body);
      toast.success('Email account saved. Use “Test connection” to verify it.');
      onSaved(saved);
    } catch (err) {
      setErrors(err.fields || {});
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const field = (k, label, props = {}) => (
    <div className={`field ${errors[k] ? 'has-error' : ''}`}>
      <label className="field-label" htmlFor={`acc-${k}`}>{label}</label>
      <input id={`acc-${k}`} value={form[k] ?? ''} onChange={(e) => set(k, props.type === 'number' ? Number(e.target.value) : e.target.value)} {...props} />
      {errors[k] && <p className="field-error">{errors[k]}</p>}
    </div>
  );

  return (
    <form className="form account-form" onSubmit={submit} noValidate>
      <div className="preset-row" role="group" aria-label="Provider presets">
        {Object.entries(PRESETS).map(([k, p]) => (
          <button key={k} type="button" className="chip-tab" onClick={() => applyPreset(k)}>{p.label}</button>
        ))}
      </div>
      <div className="grid-2">
        {field('email_address', 'Email address', { type: 'email', placeholder: 'you@gmail.com' })}
        {field('display_name', 'Display name (optional)')}
      </div>
      <fieldset className="fieldset">
        <legend>Sending (SMTP)</legend>
        <div className="grid-3">
          {field('smtp_host', 'SMTP host', { placeholder: 'smtp.gmail.com' })}
          {field('smtp_port', 'Port', { type: 'number', min: 1, max: 65535 })}
          <label className="toggle-inline toggle-field">
            <input type="checkbox" checked={form.smtp_secure} onChange={(e) => set('smtp_secure', e.target.checked)} />
            <span className="toggle-track" aria-hidden="true" /> SSL/TLS (port 465)
          </label>
        </div>
        <div className="grid-2">
          {field('smtp_user', 'Username', { autoComplete: 'off' })}
          {field('smtp_pass', initial?.has_smtp_password ? 'Password (leave blank to keep)' : 'Password / app password', { type: 'password', autoComplete: 'new-password' })}
        </div>
      </fieldset>
      <fieldset className="fieldset">
        <legend>Inbox sync (IMAP) — optional</legend>
        <div className="grid-3">
          {field('imap_host', 'IMAP host', { placeholder: 'imap.gmail.com' })}
          {field('imap_port', 'Port', { type: 'number', min: 1, max: 65535 })}
          <label className="toggle-inline toggle-field">
            <input type="checkbox" checked={form.imap_secure} onChange={(e) => set('imap_secure', e.target.checked)} />
            <span className="toggle-track" aria-hidden="true" /> SSL/TLS
          </label>
        </div>
        <div className="grid-2">
          {field('imap_user', 'IMAP username (defaults to SMTP username)', { autoComplete: 'off' })}
          {field('imap_pass', initial?.has_imap_password ? 'IMAP password (leave blank to keep)' : 'IMAP password (defaults to SMTP password)', { type: 'password', autoComplete: 'new-password' })}
        </div>
      </fieldset>
      <p className="hint">
        Gmail, Outlook and Yahoo require an <strong>app password</strong> (with 2-step verification enabled) instead of your normal password. Passwords are encrypted with AES-256-GCM before they are stored.
      </p>
      <label className="toggle-inline">
        <input type="checkbox" checked={form.is_default} onChange={(e) => set('is_default', e.target.checked)} />
        <span className="toggle-track" aria-hidden="true" /> Use as default sending account
      </label>
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save account'}</button>
      </div>
    </form>
  );
}

export default function Profile() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [name, setName] = useState(user?.full_name || '');
  const [savingName, setSavingName] = useState(false);
  const [pw, setPw] = useState({ current_password: '', new_password: '' });
  const [pwBusy, setPwBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [testing, setTesting] = useState({});
  const [removing, setRemoving] = useState(null);

  const load = useCallback(async () => {
    try {
      const p = await api.profile.get();
      setData(p);
      setName(p.user.full_name);
    } catch (err) {
      toast.error(err.message);
    }
  }, [toast]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (data && window.location.hash === '#accounts') document.getElementById('accounts')?.scrollIntoView({ behavior: 'smooth' });
  }, [data]);

  if (!data) return <LoadingSpinner label="Loading profile…" />;

  const saveName = async (e) => {
    e.preventDefault();
    setSavingName(true);
    try {
      const p = await api.profile.update({ full_name: name });
      setData(p);
      setUser(p.user);
      toast.success('Profile updated');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingName(false);
    }
  };

  const uploadAvatar = async (file) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return toast.error('Image must be 2 MB or smaller.');
    try {
      const p = await api.profile.uploadAvatar(file);
      setData(p);
      setUser(p.user);
      toast.success('Profile photo updated');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const removeAvatar = async () => {
    const p = await api.profile.update({ remove_profile_image: true });
    setData(p);
    setUser(p.user);
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setPwBusy(true);
    try {
      await api.auth.changePassword(pw);
      setPw({ current_password: '', new_password: '' });
      toast.success('Password changed');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPwBusy(false);
    }
  };

  const test = async (acc) => {
    setTesting((t) => ({ ...t, [acc.id]: { busy: true } }));
    try {
      const r = await api.accounts.test(acc.id);
      setTesting((t) => ({ ...t, [acc.id]: r }));
    } catch (err) {
      setTesting((t) => ({ ...t, [acc.id]: { error: err.message } }));
    }
  };

  const sync = async (acc) => {
    setTesting((t) => ({ ...t, [acc.id]: { ...t[acc.id], syncing: true } }));
    try {
      const r = await api.accounts.sync(acc.id);
      toast.success(`${r.inserted} new message${r.inserted === 1 ? '' : 's'} synced`);
      window.dispatchEvent(new CustomEvent('vm:inbox-updated'));
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setTesting((t) => ({ ...t, [acc.id]: { ...t[acc.id], syncing: false } }));
    }
  };

  const remove = async () => {
    try {
      await api.accounts.remove(removing.id);
      toast.success('Account removed');
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRemoving(null);
    }
  };

  const u = data.user;
  return (
    <div className="stack">
      <section className="card profile-header">
        <div className="avatar-edit">
          {u.profile_image ? <img src={assetUrl(u.profile_image)} alt="Profile" className="avatar avatar-xl" /> : <span className="avatar avatar-xl">{initials(u.full_name)}</span>}
          <label className="btn btn-soft btn-sm file-label">
            Change photo
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => uploadAvatar(e.target.files?.[0])} />
          </label>
          {u.profile_image && <button type="button" className="link-button" onClick={removeAvatar}>Remove</button>}
        </div>
        <form className="form profile-form" onSubmit={saveName}>
          <div className="field">
            <label className="field-label" htmlFor="p-name">Full name</label>
            <input id="p-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="p-email">Email address</label>
            <input id="p-email" value={u.email} disabled />
            <p className="hint">
              <span className={`tag ${u.email_verified ? 'tag-green' : 'tag-amber'}`}>{u.email_verified ? 'Verified' : 'Not verified'}</span> Member since {new Date(u.created_at).toLocaleDateString()}
            </p>
          </div>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={savingName || name.trim() === u.full_name}>{savingName ? 'Saving…' : 'Save profile'}</button>
          </div>
        </form>
      </section>

      <section className="card" id="accounts">
        <div className="card-head">
          <div>
            <span className="eyebrow">Email provider settings</span>
            <h2>Email accounts</h2>
          </div>
          {!editing && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing('new')}>
              <Icon name="plus" size={15} /> Add account
            </button>
          )}
        </div>
        <p className="hint">
          {data.system_smtp_configured
            ? 'A system SMTP sender is configured on the server, so you can send without adding an account (replies come back to your own address). Add your own account to send from your address and to sync your inbox.'
            : 'No system SMTP sender is configured on the server. Add your own email account to send email and sync your inbox.'}
        </p>
        {editing && <AccountForm initial={editing === 'new' ? null : editing} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
        {!editing && data.email_accounts.length === 0 && <p className="muted">No accounts connected yet.</p>}
        {!editing && (
          <ul className="account-list">
            {data.email_accounts.map((a) => {
              const t = testing[a.id] || {};
              return (
                <li key={a.id} className="account-row">
                  <span className="account-icon"><Icon name="mail" size={18} /></span>
                  <div className="account-info">
                    <strong>{a.email_address} {a.is_default && <span className="tag tag-violet">Default</span>}</strong>
                    <span className="muted">SMTP {a.smtp_host}:{a.smtp_port} · {a.imap_configured ? `IMAP ${a.imap_host}:${a.imap_port}` : 'Inbox sync off'}</span>
                    {a.last_sync_at && <span className="muted">Last sync {timeAgo(a.last_sync_at)} — {a.last_sync_status === 'ok' ? 'OK' : a.last_sync_error}</span>}
                    {t.smtp && <span className={t.smtp.ok ? 'ok-text' : 'danger-text'}>SMTP: {t.smtp.message}</span>}
                    {t.imap && t.imap.ok !== null && <span className={t.imap.ok ? 'ok-text' : 'danger-text'}>IMAP: {t.imap.message}</span>}
                    {t.error && <span className="danger-text">{t.error}</span>}
                  </div>
                  <div className="row-actions">
                    <button type="button" className="btn btn-soft btn-sm" onClick={() => test(a)} disabled={t.busy}>{t.busy ? 'Testing…' : 'Test connection'}</button>
                    {a.imap_configured && <button type="button" className="btn btn-soft btn-sm" onClick={() => sync(a)} disabled={t.syncing}>{t.syncing ? 'Syncing…' : 'Sync inbox'}</button>}
                    <button type="button" className="icon-button" onClick={() => setEditing(a)} aria-label="Edit account"><Icon name="compose" size={16} /></button>
                    <button type="button" className="icon-button danger-text" onClick={() => setRemoving(a)} aria-label="Remove account"><Icon name="trash" size={16} /></button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card">
        <div className="card-head"><h3>Change password</h3></div>
        <form className="form grid-2" onSubmit={changePassword}>
          <div className="field">
            <label className="field-label" htmlFor="pw-cur">Current password</label>
            <input id="pw-cur" type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="pw-new">New password</label>
            <input id="pw-new" type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />
            <p className="hint">8+ characters with upper- and lowercase letters and a number.</p>
          </div>
          <div className="form-actions grid-span">
            <button type="submit" className="btn btn-primary" disabled={pwBusy || !pw.current_password || !pw.new_password}>{pwBusy ? 'Updating…' : 'Update password'}</button>
          </div>
        </form>
      </section>

      <ConfirmDialog open={Boolean(removing)} title="Remove email account?" danger confirmLabel="Remove" onConfirm={remove} onCancel={() => setRemoving(null)}>
        <p>{removing?.email_address} will be disconnected. Synced messages stay in VoiceMail.</p>
      </ConfirmDialog>
    </div>
  );
}

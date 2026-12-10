import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ConfirmDialog from '../components/ConfirmDialog';
import EmptyState from '../components/EmptyState';
import Icon from '../components/Icon';
import LoadingSpinner from '../components/LoadingSpinner';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { initials, isEmail } from '../utils/format';

const BLANK = { name: '', email: '', nickname: '' };

export default function Contacts() {
  const toast = useToast();
  const navigate = useNavigate();
  const [list, setList] = useState(null);
  const [q, setQ] = useState('');
  const [form, setForm] = useState(BLANK);
  const [editing, setEditing] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);

  const load = useCallback(async () => {
    try {
      setList(await api.contacts.list(q || undefined));
    } catch (err) {
      toast.error(err.message);
      setList([]);
    }
  }, [q, toast]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!form.name.trim()) errs.name = 'Name is required';
    if (!isEmail(form.email)) errs.email = 'Enter a valid email';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      if (editing) {
        await api.contacts.update(editing.id, form);
        toast.success('Contact updated');
      } else {
        await api.contacts.create(form);
        toast.success(`${form.name} added — you can now say “Email ${form.name.split(' ')[0]}…”`);
      }
      setForm(BLANK);
      setEditing(null);
      load();
    } catch (err) {
      setErrors(err.fields || {});
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    try {
      await api.contacts.remove(removing.id);
      toast.success('Contact deleted');
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div className="two-col">
      <section className="card">
        <div className="card-head">
          <div>
            <span className="eyebrow">Smart contacts</span>
            <h2>Your contacts</h2>
          </div>
          <div className="search-box search-box-sm">
            <Icon name="search" size={15} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search contacts" aria-label="Search contacts" />
          </div>
        </div>
        <p className="hint">The voice assistant matches spoken names against this list. It never guesses an address from a name.</p>
        {list === null ? (
          <LoadingSpinner />
        ) : list.length === 0 ? (
          <EmptyState icon="users" title={q ? 'No matching contacts' : 'No contacts yet'}>Add people you email often so you can address them by name.</EmptyState>
        ) : (
          <ul className="contact-list">
            {list.map((c) => (
              <li key={c.id} className="contact-row">
                <span className="avatar avatar-sm">{initials(c.name)}</span>
                <div className="contact-info">
                  <strong>{c.name}{c.nickname && <span className="muted"> · “{c.nickname}”</span>}</strong>
                  <span className="muted">{c.email}</span>
                </div>
                <div className="row-actions">
                  <button type="button" className="icon-button" onClick={() => navigate(`/compose?to=${encodeURIComponent(c.email)}`)} aria-label={`Email ${c.name}`}><Icon name="send" size={16} /></button>
                  <button type="button" className="icon-button" onClick={() => { setEditing(c); setForm({ name: c.name, email: c.email, nickname: c.nickname || '' }); setErrors({}); }} aria-label={`Edit ${c.name}`}><Icon name="compose" size={16} /></button>
                  <button type="button" className="icon-button danger-text" onClick={() => setRemoving(c)} aria-label={`Delete ${c.name}`}><Icon name="trash" size={16} /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <div className="card-head"><h3>{editing ? `Edit ${editing.name}` : 'Add a contact'}</h3></div>
        <form className="form" onSubmit={submit} noValidate>
          <div className={`field ${errors.name ? 'has-error' : ''}`}>
            <label className="field-label" htmlFor="c-name">Full name</label>
            <input id="c-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Rahul Sharma" />
            {errors.name && <p className="field-error">{errors.name}</p>}
          </div>
          <div className={`field ${errors.email ? 'has-error' : ''}`}>
            <label className="field-label" htmlFor="c-email">Email</label>
            <input id="c-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="rahul@company.com" />
            {errors.email && <p className="field-error">{errors.email}</p>}
          </div>
          <div className="field">
            <label className="field-label" htmlFor="c-nick">Nickname <span className="muted">(optional)</span></label>
            <input id="c-nick" value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} placeholder="What you call them out loud" />
          </div>
          <div className="form-actions">
            {editing && <button type="button" className="btn btn-ghost" onClick={() => { setEditing(null); setForm(BLANK); setErrors({}); }}>Cancel</button>}
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add contact'}</button>
          </div>
        </form>
      </section>

      <ConfirmDialog open={Boolean(removing)} title="Delete contact?" danger confirmLabel="Delete" onConfirm={remove} onCancel={() => setRemoving(null)}>
        <p>{removing?.name} ({removing?.email}) will be removed from your contacts.</p>
      </ConfirmDialog>
    </div>
  );
}

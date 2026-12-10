import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { isEmail } from '../utils/format';
import AuthShell from './AuthShell';

const RULES = [
  [(p) => p.length >= 8, 'At least 8 characters'],
  [(p) => /[a-z]/.test(p), 'A lowercase letter'],
  [(p) => /[A-Z]/.test(p), 'An uppercase letter'],
  [(p) => /\d/.test(p), 'A number'],
];

export default function Register() {
  const { register, refresh } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ full_name: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (form.full_name.trim().length < 2) errs.full_name = 'Enter your full name';
    if (!isEmail(form.email)) errs.email = 'Enter a valid email address';
    if (!RULES.every(([fn]) => fn(form.password))) errs.password = 'Password does not meet the requirements';
    if (form.password !== form.confirm) errs.confirm = 'Passwords do not match';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setError('');
    try {
      const res = await register({ full_name: form.full_name.trim(), email: form.email.trim(), password: form.password });
      setDone(res.verification);
    } catch (err) {
      setError(err.message);
      setErrors(err.fields || {});
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <AuthShell title="Check your email" subtitle={`We created your account for ${form.email}.`}>
        {done.email_sent ? (
          <p>We sent a verification link to your inbox. Open it to activate sending.</p>
        ) : (
          <div className="notice notice-info">
            <span>
              The verification email could not be sent ({done.reason || 'SMTP not configured'}).
              {done.dev_verification_url && (
                <> Development mode: <a href={done.dev_verification_url}>verify your account now</a>.</>
              )}
            </span>
          </div>
        )}
        <button type="button" className="btn btn-primary btn-block btn-lg" onClick={async () => { await refresh().catch(() => {}); navigate('/home'); }}>
          Continue to dashboard
        </button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Create your account" subtitle="Start writing email with your voice in under a minute." footer={<>Already have an account? <Link to="/login">Log in</Link></>}>
      <form className="form" onSubmit={submit} noValidate>
        {error && <div className="notice notice-danger" role="alert">{error}</div>}
        <div className={`field ${errors.full_name ? 'has-error' : ''}`}>
          <label className="field-label" htmlFor="full_name">Full name</label>
          <input id="full_name" autoComplete="name" value={form.full_name} onChange={set('full_name')} autoFocus />
          {errors.full_name && <p className="field-error">{errors.full_name}</p>}
        </div>
        <div className={`field ${errors.email ? 'has-error' : ''}`}>
          <label className="field-label" htmlFor="reg-email">Email</label>
          <input id="reg-email" type="email" autoComplete="email" value={form.email} onChange={set('email')} />
          {errors.email && <p className="field-error">{errors.email}</p>}
        </div>
        <div className={`field ${errors.password ? 'has-error' : ''}`}>
          <label className="field-label" htmlFor="reg-password">Password</label>
          <input id="reg-password" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} />
          <ul className="password-rules">
            {RULES.map(([fn, label]) => (
              <li key={label} className={fn(form.password) ? 'ok' : ''}>{label}</li>
            ))}
          </ul>
          {errors.password && <p className="field-error">{errors.password}</p>}
        </div>
        <div className={`field ${errors.confirm ? 'has-error' : ''}`}>
          <label className="field-label" htmlFor="reg-confirm">Confirm password</label>
          <input id="reg-confirm" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} />
          {errors.confirm && <p className="field-error">{errors.confirm}</p>}
        </div>
        <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy}>
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthShell>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import AuthShell from './AuthShell';

export default function VerifyEmail() {
  const [params] = useSearchParams();
  const { isAuthenticated, refresh } = useAuth();
  const [state, setState] = useState({ status: 'loading', message: '' });
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const token = params.get('token');
    if (!token) {
      setState({ status: 'error', message: 'This verification link is missing its token.' });
      return;
    }
    api.auth
      .verifyEmail(token)
      .then(() => {
        setState({ status: 'ok', message: 'Your email address is verified. You can now send email.' });
        if (isAuthenticated) refresh().catch(() => {});
      })
      .catch((err) => setState({ status: 'error', message: err.message }));
  }, [params, isAuthenticated, refresh]);

  return (
    <AuthShell title="Email verification">
      {state.status === 'loading' && <LoadingSpinner label="Verifying your email…" />}
      {state.status === 'ok' && <div className="notice notice-success">{state.message}</div>}
      {state.status === 'error' && <div className="notice notice-danger">{state.message}</div>}
      {state.status !== 'loading' && (
        <Link to={isAuthenticated ? '/home' : '/login'} className="btn btn-primary btn-block btn-lg">
          {isAuthenticated ? 'Go to dashboard' : 'Log in'}
        </Link>
      )}
    </AuthShell>
  );
}

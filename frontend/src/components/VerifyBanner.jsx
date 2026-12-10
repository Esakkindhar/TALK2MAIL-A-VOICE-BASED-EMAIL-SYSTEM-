import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import { useToast } from '../context/ToastContext';
import Icon from './Icon';

export default function VerifyBanner() {
  const { user, requireVerification } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [devLink, setDevLink] = useState(null);
  if (!user || user.email_verified || !requireVerification) return null;
  const resend = async () => {
    setBusy(true);
    try {
      const r = await api.auth.resendVerification();
      if (r.email_sent) toast.success(`Verification email sent to ${user.email}`);
      else if (r.dev_verification_url) {
        setDevLink(r.dev_verification_url);
        toast.info('SMTP is not configured, so the link is shown here (development only).');
      } else toast.error(r.reason || 'Could not send the verification email.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="verify-banner" role="status">
      <Icon name="shield" size={18} />
      <span>
        Verify <strong>{user.email}</strong> to start sending email.
        {devLink && (
          <>
            {' '}
            <a href={devLink}>Open verification link</a>
          </>
        )}
      </span>
      <button type="button" className="btn btn-soft btn-sm" onClick={resend} disabled={busy}>
        {busy ? 'Sending…' : 'Resend link'}
      </button>
    </div>
  );
}

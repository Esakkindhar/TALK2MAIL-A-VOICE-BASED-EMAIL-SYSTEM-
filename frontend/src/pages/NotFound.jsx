import { Link } from 'react-router-dom';
import Logo from '../components/Logo';

export default function NotFound() {
  return (
    <div className="auth-page">
      <div className="auth-card card">
        <Logo />
        <h1 className="auth-title">Page not found</h1>
        <p className="muted">The page you’re looking for doesn’t exist or has moved.</p>
        <Link to="/" className="btn btn-primary btn-block">
          Back to VoiceMail
        </Link>
      </div>
    </div>
  );
}

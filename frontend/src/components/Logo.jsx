import { Link } from 'react-router-dom';

export default function Logo({ to = '/', light = false, compact = false }) {
  return (
    <Link to={to} className={`logo ${light ? 'logo-light' : ''}`} aria-label="VoiceMail home">
      <span className="logo-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="32" height="32">
          <defs>
            <linearGradient id="lg-mark" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#7c6cff" />
              <stop offset="1" stopColor="#22d3ee" />
            </linearGradient>
          </defs>
          <rect width="32" height="32" rx="9" fill="url(#lg-mark)" />
          <path d="M7 11h18v11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M7 12l9 6 9-6" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      {!compact && (
        <span className="logo-text">
          Voice<span className="logo-accent">Mail</span>
        </span>
      )}
    </Link>
  );
}

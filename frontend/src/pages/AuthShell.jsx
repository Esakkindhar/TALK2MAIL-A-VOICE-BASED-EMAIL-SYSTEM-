import Logo from '../components/Logo';
import Icon from '../components/Icon';

/** Shared two-column layout for login / register / verification pages. */
export default function AuthShell({ title, subtitle, children, footer }) {
  return (
    <div className="auth-page">
      <aside className="auth-aside" aria-hidden="true">
        <div className="aurora" />
        <Logo light />
        <div className="auth-aside-copy">
          <h2>Email should feel as natural as speaking.</h2>
          <ul>
            <li><Icon name="mic" size={16} /> Speak your intention in plain language</li>
            <li><Icon name="sparkles" size={16} /> AI drafts recipients, subject and message</li>
            <li><Icon name="shield" size={16} /> Nothing is sent until you confirm</li>
          </ul>
        </div>
        <div className="mini-wave">
          {Array.from({ length: 28 }).map((_, i) => <i key={i} style={{ animationDelay: `${(i % 7) * 0.12}s` }} />)}
        </div>
      </aside>
      <main className="auth-main">
        <div className="auth-card">
          <div className="auth-logo-mobile"><Logo /></div>
          <h1 className="auth-title">{title}</h1>
          {subtitle && <p className="muted auth-subtitle">{subtitle}</p>}
          {children}
          {footer && <div className="auth-footer">{footer}</div>}
        </div>
      </main>
    </div>
  );
}

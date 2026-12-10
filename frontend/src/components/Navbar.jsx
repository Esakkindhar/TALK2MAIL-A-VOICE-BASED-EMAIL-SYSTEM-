// Top navigation. variant="landing" renders the marketing nav; variant="app" the dashboard top bar.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { assetUrl } from '../services/api';
import { initials } from '../utils/format';
import Icon from './Icon';
import Logo from './Logo';
import NotificationPanel from './NotificationPanel';

function LandingNav() {
  const { isAuthenticated } = useAuth();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const links = [
    ['#features', 'Features'],
    ['#how-it-works', 'How It Works'],
    ['#voice-ai', 'Voice AI'],
    ['#security', 'Security'],
  ];
  return (
    <header className={`landing-nav ${scrolled ? 'is-scrolled' : ''} ${open ? 'is-open' : ''}`}>
      <div className="container landing-nav-inner">
        <Logo light />
        <nav className="landing-links" aria-label="Main">
          {links.map(([href, label]) => (
            <a key={href} href={href} onClick={() => setOpen(false)}>
              {label}
            </a>
          ))}
        </nav>
        <div className="landing-cta">
          {isAuthenticated ? (
            <Link to="/home" className="btn btn-primary">
              Open dashboard
            </Link>
          ) : (
            <>
              <Link to="/login" className="btn btn-ghost-light">
                Log in
              </Link>
              <Link to="/register" className="btn btn-primary">
                Get Started
              </Link>
            </>
          )}
        </div>
        <button type="button" className="icon-button menu-toggle" onClick={() => setOpen((o) => !o)} aria-label="Toggle menu" aria-expanded={open}>
          <Icon name={open ? 'x' : 'menu'} />
        </button>
      </div>
    </header>
  );
}

function AppTopbar({ title, onMenu, onAssistant, wakeSlot }) {
  const { user, unread, logout } = useAuth();
  const navigate = useNavigate();
  const [panel, setPanel] = useState(null);
  const ref = useRef(null);
  useEffect(() => {
    const onDoc = (e) => ref.current && !ref.current.contains(e.target) && setPanel(null);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  return (
    <header className="topbar">
      <button type="button" className="icon-button topbar-menu" onClick={onMenu} aria-label="Open navigation">
        <Icon name="menu" />
      </button>
      <h1 className="topbar-title">{title}</h1>
      <div className="topbar-actions" ref={ref}>
        {wakeSlot}
        <button type="button" className="btn btn-soft btn-sm assistant-shortcut" onClick={onAssistant}>
          <Icon name="mic" size={16} /> <span>Assistant</span>
        </button>
        <div className="topbar-pop">
          <button type="button" className="icon-button" onClick={() => setPanel(panel === 'n' ? null : 'n')} aria-label={`Notifications (${unread} unread)`} aria-expanded={panel === 'n'}>
            <Icon name="bell" />
            {unread > 0 && <span className="badge-dot">{unread > 9 ? '9+' : unread}</span>}
          </button>
          {panel === 'n' && (
            <div className="popover">
              <NotificationPanel onNavigate={() => setPanel(null)} />
            </div>
          )}
        </div>
        <div className="topbar-pop">
          <button type="button" className="avatar-button" onClick={() => setPanel(panel === 'u' ? null : 'u')} aria-label="Account menu" aria-expanded={panel === 'u'}>
            {user?.profile_image ? <img src={assetUrl(user.profile_image)} alt="" className="avatar avatar-sm" /> : <span className="avatar avatar-sm">{initials(user?.full_name)}</span>}
          </button>
          {panel === 'u' && (
            <div className="popover popover-menu">
              <div className="menu-user">
                <strong>{user?.full_name}</strong>
                <span>{user?.email}</span>
              </div>
              <button type="button" onClick={() => { setPanel(null); navigate('/profile'); }}>
                <Icon name="user" size={16} /> Profile
              </button>
              <button type="button" onClick={() => { setPanel(null); navigate('/settings'); }}>
                <Icon name="settings" size={16} /> Settings
              </button>
              <button type="button" onClick={async () => { await logout(); navigate('/'); }}>
                <Icon name="logout" size={16} /> Log out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export default function Navbar({ variant = 'app', ...props }) {
  return variant === 'landing' ? <LandingNav /> : <AppTopbar {...props} />;
}

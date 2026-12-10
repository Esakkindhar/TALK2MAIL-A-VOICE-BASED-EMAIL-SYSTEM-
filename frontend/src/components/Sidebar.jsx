import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Icon from './Icon';
import Logo from './Logo';

const NAV = [
  { to: '/home', icon: 'home', label: 'Dashboard' },
  { to: '/inbox', icon: 'inbox', label: 'Inbox', count: 'inbox' },
  { to: '/sent', icon: 'send', label: 'Sent' },
  { to: '/drafts', icon: 'draft', label: 'Drafts', count: 'drafts' },
  { to: '/trash', icon: 'trash', label: 'Trash' },
  { to: '/contacts', icon: 'users', label: 'Contacts' },
];
const SECONDARY = [
  { to: '/profile', icon: 'user', label: 'Profile' },
  { to: '/settings', icon: 'settings', label: 'Settings' },
];

export default function Sidebar({ open, onClose, counts = {} }) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const link = ({ to, icon, label, count }) => (
    <NavLink key={to} to={to} className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`} onClick={onClose}>
      <Icon name={icon} size={18} />
      <span>{label}</span>
      {count && counts[count] > 0 && <span className="side-count">{counts[count]}</span>}
    </NavLink>
  );
  return (
    <>
      <div className={`sidebar-backdrop ${open ? 'open' : ''}`} onClick={onClose} aria-hidden="true" />
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Primary navigation">
        <div className="sidebar-top">
          <Logo to="/home" light />
        </div>
        <button type="button" className="btn btn-primary btn-block compose-cta" onClick={() => { onClose?.(); navigate('/compose'); }}>
          <Icon name="compose" size={18} /> Compose
        </button>
        <nav className="side-nav">{NAV.map(link)}</nav>
        <div className="side-sep" />
        <nav className="side-nav">{SECONDARY.map(link)}</nav>
        <button type="button" className="side-link side-logout" onClick={async () => { await logout(); navigate('/'); }}>
          <Icon name="logout" size={18} />
          <span>Log out</span>
        </button>
      </aside>
    </>
  );
}

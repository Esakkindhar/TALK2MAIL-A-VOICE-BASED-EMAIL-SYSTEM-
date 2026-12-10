import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { timeAgo } from '../utils/format';
import Icon from './Icon';

const ICONS = { email_sent: 'send', email_failed: 'alert', inbox_sync: 'inbox', welcome: 'sparkles', verified: 'shield' };

export default function NotificationPanel({ onNavigate, limit = 8, embedded = false }) {
  const { notifications, unread, markNotificationRead, markAllNotificationsRead } = useAuth();
  const navigate = useNavigate();
  const items = notifications.slice(0, limit);

  const open = async (n) => {
    if (!n.is_read) await markNotificationRead(n.id).catch(() => {});
    if (n.link) {
      navigate(n.link);
      onNavigate?.();
    }
  };

  return (
    <div className={`notification-panel ${embedded ? 'is-embedded' : ''}`}>
      <div className="notification-head">
        <strong>Notifications</strong>
        {unread > 0 && (
          <button type="button" className="link-button" onClick={() => markAllNotificationsRead().catch(() => {})}>
            Mark all read
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="muted notification-empty">You’re all caught up.</p>
      ) : (
        <ul className="notification-list">
          {items.map((n) => (
            <li key={n.id}>
              <button type="button" className={`notification-item ${n.is_read ? '' : 'is-unread'} type-${n.type}`} onClick={() => open(n)}>
                <span className="notification-icon">
                  <Icon name={ICONS[n.type] || 'bell'} size={16} />
                </span>
                <span className="notification-text">
                  <strong>{n.title}</strong>
                  <span>{n.message}</span>
                  <time dateTime={n.created_at}>{timeAgo(n.created_at)}</time>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

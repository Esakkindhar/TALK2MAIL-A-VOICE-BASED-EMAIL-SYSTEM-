import { formatDate, initials, listLabel, personLabel } from '../utils/format';
import Icon from './Icon';

/** One row in a mailbox list. */
export default function EmailCard({ email, active = false, onOpen, onToggleStar, compact = false }) {
  const outgoing = ['sent', 'drafts'].includes(email.folder) || (email.folder === 'trash' && email.status !== 'received');
  const who = outgoing ? (email.to?.length ? `To: ${listLabel(email.to)}` : '(no recipient)') : personLabel(email.from) || 'Unknown sender';
  const unread = !email.is_read && email.folder === 'inbox';
  return (
    <article
      className={`email-card ${active ? 'is-active' : ''} ${unread ? 'is-unread' : ''} ${compact ? 'is-compact' : ''}`}
      onClick={() => onOpen?.(email)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen?.(email))}
      tabIndex={0}
      role="button"
      aria-label={`${who}, ${email.subject || 'no subject'}`}
    >
      <span className="avatar avatar-sm" aria-hidden="true">
        {initials(outgoing ? email.to?.[0]?.name || email.to?.[0]?.email : email.from?.name || email.from?.email)}
      </span>
      <div className="email-card-main">
        <div className="email-card-top">
          <span className="email-card-who">{who}</span>
          <span className="email-card-date">{formatDate(email.date)}</span>
        </div>
        <div className="email-card-subject">
          {unread && <span className="unread-dot" aria-label="Unread" />}
          {email.subject || '(no subject)'}
        </div>
        {!compact && <div className="email-card-preview">{email.preview || 'No content'}</div>}
        <div className="email-card-tags">
          {email.status === 'failed' && <span className="tag tag-danger">Send failed</span>}
          {email.created_via === 'voice' && <span className="tag tag-violet">Voice</span>}
          {email.source === 'imap' && <span className="tag tag-cyan">Synced</span>}
          {email.attachment_count > 0 && (
            <span className="tag">
              <Icon name="paperclip" size={12} /> {email.attachment_count}
            </span>
          )}
        </div>
      </div>
      {onToggleStar && (
        <button
          type="button"
          className={`icon-button star-button ${email.is_starred ? 'is-starred' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleStar(email);
          }}
          aria-label={email.is_starred ? 'Unstar' : 'Star'}
        >
          <Icon name={email.is_starred ? 'star-filled' : 'star'} size={16} />
        </button>
      )}
    </article>
  );
}

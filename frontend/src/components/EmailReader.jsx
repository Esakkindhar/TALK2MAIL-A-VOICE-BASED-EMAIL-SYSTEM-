import { useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useToast } from '../context/ToastContext';
import { emailSpeech, formatBytes, formatDate, initials, listLabel, personLabel } from '../utils/format';
import Icon from './Icon';
import SpeechControls from './SpeechControls';

/** Full view of one email with folder-specific actions. */
export default function EmailReader({ email, onBack, onTrash, onRestore, onDeleteForever, onToggleRead, onToggleStar }) {
  const navigate = useNavigate();
  const toast = useToast();
  const outgoing = email.folder === 'sent' || email.folder === 'drafts' || (email.folder === 'trash' && email.status !== 'received');
  const download = (att) => api.emails.downloadAttachment(email.id, att).catch((err) => toast.error(err.message));

  return (
    <article className="reader" aria-label="Email">
      <div className="reader-toolbar">
        <button type="button" className="btn btn-ghost btn-sm reader-back" onClick={onBack}>
          <Icon name="chevronLeft" size={16} /> Back
        </button>
        <div className="reader-actions">
          {email.folder === 'drafts' && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate(`/compose?draft=${email.id}`)}>
              <Icon name="compose" size={15} /> Edit &amp; send
            </button>
          )}
          {['inbox', 'sent'].includes(email.folder) && (
            <>
              <button type="button" className="btn btn-soft btn-sm" onClick={() => navigate(`/compose?mode=reply&id=${email.id}`)}>
                <Icon name="reply" size={15} /> Reply
              </button>
              <button type="button" className="btn btn-soft btn-sm" onClick={() => navigate(`/compose?mode=reply_all&id=${email.id}`)}>
                <Icon name="replyAll" size={15} /> Reply all
              </button>
              <button type="button" className="btn btn-soft btn-sm" onClick={() => navigate(`/compose?mode=forward&id=${email.id}`)}>
                <Icon name="forward" size={15} /> Forward
              </button>
            </>
          )}
          {email.folder === 'inbox' && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onToggleRead(email)}>
              <Icon name="eye" size={15} /> Mark {email.is_read ? 'unread' : 'read'}
            </button>
          )}
          {email.folder !== 'trash' && onToggleStar && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onToggleStar(email)} aria-pressed={email.is_starred}>
              <Icon name={email.is_starred ? 'star-filled' : 'star'} size={15} /> {email.is_starred ? 'Starred' : 'Star'}
            </button>
          )}
          {email.folder === 'trash' ? (
            <>
              <button type="button" className="btn btn-soft btn-sm" onClick={() => onRestore(email)}>
                <Icon name="restore" size={15} /> Restore
              </button>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => onDeleteForever(email)}>
                <Icon name="trash" size={15} /> Delete forever
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => onTrash(email)}>
              <Icon name="trash" size={15} /> Delete
            </button>
          )}
        </div>
      </div>

      <h2 className="reader-subject">{email.subject || '(no subject)'}</h2>
      <div className="reader-tags">
        {email.source === 'imap' ? <span className="tag tag-cyan">Synced from provider</span> : <span className="tag">Stored in VoiceMail</span>}
        {email.created_via === 'voice' && <span className="tag tag-violet">Composed by voice</span>}
        {email.status === 'failed' && <span className="tag tag-danger">Send failed: {email.error_message}</span>}
      </div>

      <div className="reader-meta">
        <span className="avatar">{initials(outgoing ? email.to?.[0]?.name || email.to?.[0]?.email : email.from?.name || email.from?.email)}</span>
        <div className="reader-people">
          <div>
            <strong>{outgoing ? personLabel(email.from) || 'You' : personLabel(email.from)}</strong>
            {email.from?.email && <span className="muted"> &lt;{email.from.email}&gt;</span>}
          </div>
          <div className="muted">To: {listLabel(email.to) || '—'}</div>
          {email.cc?.length > 0 && <div className="muted">CC: {listLabel(email.cc)}</div>}
          {email.bcc?.length > 0 && <div className="muted">BCC: {listLabel(email.bcc)}</div>}
        </div>
        <time className="reader-date muted" dateTime={email.date}>
          {formatDate(email.date, { long: true })}
        </time>
      </div>

      <SpeechControls text={() => emailSpeech(email)} label="Read aloud" />

      <div className="reader-body">{email.body_text || <span className="muted">This email has no text content.</span>}</div>

      {email.attachments?.length > 0 && (
        <div className="attachments">
          <h4>Attachments</h4>
          <ul>
            {email.attachments.map((a) => (
              <li key={a.id}>
                <button type="button" className="attachment" onClick={() => download(a)}>
                  <Icon name="paperclip" size={15} />
                  <span>{a.original_name}</span>
                  <span className="muted">{formatBytes(a.size_bytes)}</span>
                  <Icon name="download" size={15} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

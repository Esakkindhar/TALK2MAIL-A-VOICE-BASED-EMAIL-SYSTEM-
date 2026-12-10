// Review card for a generated / composed email before it is sent.
import { listLabel } from '../utils/format';
import SpeechControls from './SpeechControls';

export function draftSpeech(draft) {
  const parts = [];
  if (draft.to?.length) parts.push(`Email to ${listLabel(draft.to)}.`);
  if (draft.cc?.length) parts.push(`CC: ${listLabel(draft.cc)}.`);
  if (draft.bcc?.length) parts.push(`BCC: ${listLabel(draft.bcc)}.`);
  parts.push(`Subject: ${draft.subject || 'no subject'}.`);
  parts.push(draft.body || 'The message is empty.');
  return parts;
}

export default function EmailPreview({ draft, title = 'Email preview', footer, attachments = [] }) {
  if (!draft) return null;
  const empty = !draft.to?.length && !draft.subject && !draft.body;
  return (
    <section className="email-preview" aria-label={title}>
      <header className="email-preview-head">
        <span className="eyebrow">{title}</span>
        {!empty && <SpeechControls text={() => draftSpeech(draft)} label="Hear it" compact />}
      </header>
      {empty ? (
        <p className="muted email-preview-empty">Nothing to preview yet. Say who you want to email and what to say.</p>
      ) : (
        <>
          <dl className="email-preview-fields">
            <div>
              <dt>To</dt>
              <dd>{draft.to?.length ? listLabel(draft.to) : <span className="missing">Missing recipient</span>}</dd>
            </div>
            {draft.cc?.length > 0 && (
              <div>
                <dt>CC</dt>
                <dd>{listLabel(draft.cc)}</dd>
              </div>
            )}
            {draft.bcc?.length > 0 && (
              <div>
                <dt>BCC</dt>
                <dd>{listLabel(draft.bcc)}</dd>
              </div>
            )}
            <div>
              <dt>Subject</dt>
              <dd>{draft.subject || <span className="missing">Missing subject</span>}</dd>
            </div>
          </dl>
          <div className="email-preview-body">{draft.body || <span className="missing">Missing message</span>}</div>
          {attachments.length > 0 && (
            <p className="hint">
              {attachments.length} attachment{attachments.length === 1 ? '' : 's'}: {attachments.map((f) => f.name || f.original_name).join(', ')}
            </p>
          )}
        </>
      )}
      {footer}
    </section>
  );
}

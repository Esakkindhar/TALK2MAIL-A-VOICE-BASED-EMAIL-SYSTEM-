import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AssistantConsole from '../components/AssistantConsole';
import ConfirmDialog from '../components/ConfirmDialog';
import EmailPreview, { draftSpeech } from '../components/EmailPreview';
import Icon from '../components/Icon';
import LoadingSpinner from '../components/LoadingSpinner';
import RecipientInput from '../components/RecipientInput';
import SpeechControls from '../components/SpeechControls';
import { useAuth } from '../context/AuthContext';
import { useSpeech } from '../context/SpeechContext';
import { useToast } from '../context/ToastContext';
import { useAssistant } from '../hooks/useAssistant';
import { api } from '../services/api';
import { formatBytes, isEmail, newRequestId } from '../utils/format';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 5;
const BLOCKED = /\.(exe|bat|cmd|com|msi|msp|scr|pif|vbs|vbe|js|jse|ws|wsf|ps1|psm1|reg|hta|cpl|jar|lnk|dll|sh|apk)$/i;
const EMPTY = { to: [], cc: [], bcc: [], subject: '', body: '' };
const ACTIVE = ['COMPOSING', 'REVIEW', 'AWAITING_CONFIRMATION', 'FAILED'];
const snapshot = (d) => JSON.stringify([d.to, d.cc, d.bcc, d.subject, d.body]);

export default function Compose() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { speak } = useSpeech();

  const mode = ['reply', 'reply_all', 'forward'].includes(params.get('mode')) ? params.get('mode') : params.get('draft') ? 'draft' : 'new';
  const sourceId = Number(params.get('id')) || null;

  const [form, setForm] = useState(EMPTY);
  const [showCc, setShowCc] = useState(false);
  const [files, setFiles] = useState([]);
  const [existing, setExisting] = useState([]);
  const [draftId, setDraftId] = useState(Number(params.get('draft')) || null);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(mode !== 'new' || Boolean(params.get('session')));
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [sentEmail, setSentEmail] = useState(null);
  const [requestId, setRequestId] = useState(newRequestId);

  const formRef = useRef(form);
  formRef.current = form;
  const filesRef = useRef(files);
  filesRef.current = files;
  const serverSnap = useRef(snapshot(EMPTY));
  const dirtyRef = useRef(false);

  const threaded = mode === 'reply' || mode === 'reply_all' || mode === 'forward';

  /** The single send routine for the Send dialog and for voice confirmation in reply/forward mode. */
  const performSend = useCallback(async () => {
    const f = formRef.current;
    const fields = { to: f.to, cc: f.cc, bcc: f.bcc, subject: f.subject, body: f.body, client_request_id: requestId };
    setSending(true);
    try {
      let res;
      if (mode === 'reply' || mode === 'reply_all') res = await api.emails.reply(sourceId, { ...fields, reply_all: mode === 'reply_all' }, filesRef.current);
      else if (mode === 'forward') res = await api.emails.forward(sourceId, { ...fields, include_attachments: true }, filesRef.current);
      else res = await api.emails.send({ ...fields, draft_id: draftId || undefined }, filesRef.current);
      setSentEmail(res.email);
      setConfirmOpen(false);
      const msg = `Your email was successfully sent to ${f.to.map((t) => t.name || t.email).join(', ')}.`;
      toast.success(msg, { title: 'Email sent' });
      speak(msg);
      window.dispatchEvent(new CustomEvent('vm:mail-changed'));
      return true;
    } catch (err) {
      if (err.code === 'SEND_FAILED' && err.details?.email?.id) {
        setDraftId(err.details.email.id);
        setRequestId(newRequestId());
      }
      const msg = err.code === 'SEND_FAILED' ? `Not sent: ${err.message} The email was kept in Drafts.` : err.message;
      toast.error(msg, { title: 'Email not sent' });
      speak(msg);
      setErrors(err.fields || {});
      return false;
    } finally {
      setSending(false);
    }
  }, [mode, sourceId, draftId, requestId, toast, speak]);

  const applySession = useCallback((s) => {
    if (!s?.draft) return;
    if (s.state === 'SENT') {
      setSentEmail({ id: s.sent_email_id });
      window.dispatchEvent(new CustomEvent('vm:mail-changed'));
    }
    const d = s.draft;
    const next = { to: d.to || [], cc: d.cc || [], bcc: d.bcc || [], subject: d.subject || '', body: d.body || '' };
    serverSnap.current = snapshot(next);
    if (next.cc.length || next.bcc.length) setShowCc(true);
    if (d.draft_email_id) setDraftId(d.draft_email_id);
    setForm(next);
  }, []);

  const assistant = useAssistant({
    getDraft: () => ({ ...formRef.current, draft_email_id: draftId || undefined }),
    getAttachments: () => filesRef.current,
    onExecuteSend: threaded ? () => performSend() : undefined,
    onSession: applySession,
  });

  // Initial load: existing draft, reply/forward template, assistant session or prefilled recipients.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const sessionId = params.get('session');
        if (sessionId) {
          const s = await assistant.load(sessionId);
          if (!s) toast.error('That assistant session could not be found.');
        } else if (mode === 'draft' && draftId) {
          const e = await api.emails.get(draftId);
          if (cancelled) return;
          if (e.folder !== 'drafts') {
            toast.error('That email is no longer a draft.');
            navigate('/drafts', { replace: true });
            return;
          }
          setForm({ to: e.to, cc: e.cc, bcc: e.bcc, subject: e.subject, body: e.body_text });
          setExisting(e.attachments || []);
          if (e.cc.length || e.bcc.length) setShowCc(true);
        } else if (threaded && sourceId) {
          const t = await api.emails.template(sourceId, mode);
          if (cancelled) return;
          const prefill = (params.get('to') || '').split(',').filter(isEmail).map((email) => ({ name: '', email }));
          setForm({ to: prefill.length ? prefill : t.to, cc: t.cc, bcc: [], subject: t.subject, body: `\n${t.body}` });
          setExisting(t.attachments || []);
          if (t.cc.length) setShowCc(true);
        } else {
          const prefill = (params.get('to') || '').split(',').filter(isEmail).map((email) => ({ name: '', email }));
          if (prefill.length) setForm((f) => ({ ...f, to: prefill }));
        }
      } catch (err) {
        toast.error(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the server-side session in sync with manual edits. If the email was awaiting
  // confirmation, the server moves it back to review so the change must be re-confirmed.
  useEffect(() => {
    const s = assistant.session;
    if (!s || !ACTIVE.includes(s.state) || assistant.busy) return undefined;
    if (snapshot(form) === serverSnap.current) return undefined;
    const t = setTimeout(async () => {
      try {
        const next = await api.nlp.syncDraft(s.id, { ...formRef.current, draft_email_id: draftId || undefined });
        serverSnap.current = snapshot(formRef.current);
        assistant.setSession(next);
      } catch {
        /* the next voice command also carries the draft */
      }
    }, 700);
    return () => clearTimeout(t);
  }, [form, assistant.session, assistant.busy, draftId]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch) => {
    dirtyRef.current = true;
    setForm((f) => ({ ...f, ...patch }));
    setErrors((e) => {
      const n = { ...e };
      Object.keys(patch).forEach((k) => delete n[k]);
      return n;
    });
  };

  const addFiles = (list) => {
    const incoming = Array.from(list || []);
    const next = [...files];
    for (const f of incoming) {
      if (BLOCKED.test(f.name)) toast.error(`${f.name}: this file type can’t be attached for security reasons.`);
      else if (f.size > MAX_FILE_BYTES) toast.error(`${f.name} is larger than 10 MB.`);
      else if (next.length + existing.length >= MAX_FILES) toast.error(`You can attach up to ${MAX_FILES} files.`);
      else next.push(f);
    }
    setFiles(next);
    dirtyRef.current = true;
  };

  const removeExisting = async (att) => {
    if (mode === 'draft' && draftId) {
      try {
        await api.emails.removeAttachment(draftId, att.id);
        setExisting((x) => x.filter((a) => a.id !== att.id));
      } catch (err) {
        toast.error(err.message);
      }
    }
  };

  const validate = () => {
    const e = {};
    if (!form.to.length) e.to = 'Add at least one recipient';
    if (!form.subject.trim()) e.subject = 'Add a subject';
    if (!form.body.trim()) e.body = 'Write a message';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const openConfirm = () => {
    if (validate()) setConfirmOpen(true);
    else toast.error('Please complete the highlighted fields before sending.');
  };

  const saveDraft = async () => {
    if (!form.to.length && !form.subject && !form.body.trim() && !files.length) {
      toast.info('Nothing to save yet.');
      return;
    }
    setSaving(true);
    try {
      const d = await api.emails.saveDraft(
        { id: draftId || undefined, to: form.to, cc: form.cc, bcc: form.bcc, subject: form.subject, body: form.body },
        files
      );
      setDraftId(d.id);
      setExisting(d.attachments || []);
      setFiles([]);
      dirtyRef.current = false;
      toast.success('Draft saved');
      window.dispatchEvent(new CustomEvent('vm:mail-changed'));
    } catch (err) {
      toast.error(err.message);
      setErrors(err.fields || {});
    } finally {
      setSaving(false);
    }
  };

  const leave = async () => {
    const s = assistant.session;
    if (s && ACTIVE.includes(s.state)) await api.nlp.cancel(s.id).catch(() => {});
    navigate(-1);
  };
  const cancelCompose = () => {
    if (dirtyRef.current || assistant.session) setLeaveOpen(true);
    else navigate(-1);
  };

  const startOver = () => {
    assistant.reset();
    setForm(EMPTY);
    setFiles([]);
    setExisting([]);
    setDraftId(null);
    setSentEmail(null);
    setErrors({});
    setRequestId(newRequestId());
    serverSnap.current = snapshot(EMPTY);
    navigate('/compose', { replace: true });
  };

  const heading = useMemo(
    () => ({ new: 'New email', draft: 'Edit draft', reply: 'Reply', reply_all: 'Reply all', forward: 'Forward' })[mode],
    [mode]
  );

  if (loading) return <LoadingSpinner label="Preparing composer…" />;

  if (sentEmail) {
    return (
      <div className="sent-state card">
        <span className="sent-check">
          <Icon name="check" size={34} />
        </span>
        <h2>Email sent</h2>
        <p className="muted">Your message was accepted by the mail server. You can find it in Sent.</p>
        <div className="sent-actions">
          <Link to={sentEmail.id ? `/sent?id=${sentEmail.id}` : '/sent'} className="btn btn-soft">
            View in Sent
          </Link>
          <button type="button" className="btn btn-primary" onClick={startOver}>
            <Icon name="compose" size={16} /> Compose another
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="compose-layout">
      <section className="card compose-card" aria-label="Email form">
        <div className="card-head">
          <div>
            <span className="eyebrow">{threaded ? 'Conversation' : 'Compose'}</span>
            <h2>{heading}</h2>
          </div>
          <SpeechControls text={() => draftSpeech(form)} label="Read email" compact />
        </div>

        <RecipientInput id="to" label="To" value={form.to} onChange={(to) => update({ to })} error={errors.to} autoFocus={mode === 'new' || mode === 'forward'} />
        {!showCc ? (
          <button type="button" className="link-button add-cc" onClick={() => setShowCc(true)}>
            + Add CC / BCC
          </button>
        ) : (
          <div className="cc-row">
            <RecipientInput id="cc" label="CC" value={form.cc} onChange={(cc) => update({ cc })} error={errors.cc} />
            <RecipientInput id="bcc" label="BCC" value={form.bcc} onChange={(bcc) => update({ bcc })} error={errors.bcc} />
          </div>
        )}

        <div className={`field ${errors.subject ? 'has-error' : ''}`}>
          <label className="field-label" htmlFor="subject">Subject</label>
          <input id="subject" value={form.subject} maxLength={255} onChange={(e) => update({ subject: e.target.value })} placeholder="What is this email about?" />
          {errors.subject && <p className="field-error">{errors.subject}</p>}
        </div>

        <div className={`field ${errors.body ? 'has-error' : ''}`}>
          <label className="field-label" htmlFor="body">Message</label>
          <textarea id="body" rows={12} value={form.body} onChange={(e) => update({ body: e.target.value })} placeholder="Write your message, or use the voice assistant →" autoFocus={mode === 'reply' || mode === 'reply_all'} />
          {errors.body && <p className="field-error">{errors.body}</p>}
        </div>

        <div className="attach-zone">
          <label className="btn btn-ghost btn-sm file-label">
            <Icon name="paperclip" size={15} /> Attach files
            <input type="file" multiple onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <span className="hint">Up to {MAX_FILES} files, 10 MB each.</span>
          {(existing.length > 0 || files.length > 0) && (
            <ul className="attach-list">
              {existing.map((a) => (
                <li key={`e${a.id}`} className="attach-chip">
                  <Icon name="paperclip" size={13} /> {a.original_name} <span className="muted">{formatBytes(a.size_bytes)}</span>
                  {mode === 'draft' ? (
                    <button type="button" onClick={() => removeExisting(a)} aria-label={`Remove ${a.original_name}`}>×</button>
                  ) : (
                    <span className="tag">{mode === 'forward' ? 'from original' : 'saved'}</span>
                  )}
                </li>
              ))}
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="attach-chip">
                  <Icon name="paperclip" size={13} /> {f.name} <span className="muted">{formatBytes(f.size)}</span>
                  <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>×</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="compose-actions">
          <button type="button" className="btn btn-ghost" onClick={cancelCompose}>
            Cancel
          </button>
          <div className="compose-actions-right">
            <button type="button" className="btn btn-soft" onClick={saveDraft} disabled={saving || sending || threaded}>
              <Icon name="draft" size={16} /> {saving ? 'Saving…' : 'Save draft'}
            </button>
            <button type="button" className="btn btn-primary" onClick={openConfirm} disabled={sending || assistant.busy}>
              <Icon name="send" size={16} /> Review &amp; send
            </button>
          </div>
        </div>
      </section>

      <section className="card assistant-card" aria-label="Voice assistant">
        <div className="card-head">
          <div>
            <span className="eyebrow">VoiceMail AI</span>
            <h2>Compose by voice</h2>
          </div>
          {assistant.session && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={startOver}>
              <Icon name="refresh" size={14} /> Start over
            </button>
          )}
        </div>
        <AssistantConsole assistant={assistant} />
      </section>

      <ConfirmDialog
        open={confirmOpen}
        title="Send this email?"
        confirmLabel="Send email"
        busy={sending}
        onConfirm={performSend}
        onCancel={() => setConfirmOpen(false)}
      >
        <EmailPreview draft={form} title={`From ${user?.full_name || 'you'}`} attachments={[...existing, ...files]} />
        <p className="hint">The email is sent only when you press “Send email”.</p>
      </ConfirmDialog>

      <ConfirmDialog open={leaveOpen} title="Discard this email?" confirmLabel="Discard" danger onConfirm={leave} onCancel={() => setLeaveOpen(false)}>
        <p>Your changes will be lost. Save a draft first if you want to keep them.</p>
      </ConfirmDialog>
    </div>
  );
}

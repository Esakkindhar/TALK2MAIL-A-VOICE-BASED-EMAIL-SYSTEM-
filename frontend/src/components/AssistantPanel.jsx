// Global voice assistant drawer (dashboard shortcut, top bar, wake word).
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAssistant } from '../hooks/useAssistant';
import { api } from '../services/api';
import { useToast } from '../context/ToastContext';
import AssistantConsole from './AssistantConsole';
import ConfirmDialog from './ConfirmDialog';
import EmailPreview from './EmailPreview';
import Icon from './Icon';

export default function AssistantPanel({ open, onClose, startSignal = 0, initialCommand = '' }) {
  const assistant = useAssistant();
  const navigate = useNavigate();
  const toast = useToast();
  const [deleting, setDeleting] = useState(false);
  const draft = assistant.session?.draft;
  const hasDraft = draft && (draft.to?.length || draft.subject || draft.body);
  const activeDraft = hasDraft && !['SENT', 'CANCELLED'].includes(assistant.session.state);

  useEffect(() => {
    if (open && initialCommand) assistant.process(initialCommand);
  }, [open, initialCommand]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const doDelete = async () => {
    setDeleting(true);
    try {
      await api.emails.remove(assistant.pendingDelete.id);
      toast.success('Moved to Trash');
      assistant.addMessage('assistant', 'Moved to Trash.');
      window.dispatchEvent(new CustomEvent('vm:inbox-updated'));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDeleting(false);
      assistant.setPendingDelete(null);
    }
  };

  return (
    <>
      <div className={`drawer-backdrop ${open ? 'open' : ''}`} onClick={onClose} aria-hidden="true" />
      <aside className={`assistant-drawer ${open ? 'open' : ''}`} aria-label="Voice assistant" aria-hidden={!open} inert={!open}>
        <header className="drawer-head">
          <div>
            <span className="eyebrow">VoiceMail AI</span>
            <h2>Voice assistant</h2>
          </div>
          <div className="drawer-head-actions">
            {assistant.session && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={assistant.reset} title="Start a new conversation">
                <Icon name="refresh" size={14} /> New
              </button>
            )}
            <button type="button" className="icon-button" onClick={onClose} aria-label="Close assistant">
              <Icon name="x" />
            </button>
          </div>
        </header>
        <div className="drawer-body">
          {open && <AssistantConsole assistant={assistant} startSignal={startSignal} />}
          {activeDraft && (
            <EmailPreview
              draft={draft}
              title="Generated email"
              footer={
                <div className="preview-actions">
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    onClick={() => {
                      onClose();
                      navigate(`/compose?session=${assistant.session.id}`);
                    }}
                  >
                    <Icon name="compose" size={14} /> Edit in Compose
                  </button>
                  {['REVIEW', 'COMPOSING'].includes(assistant.session.state) && draft.to?.length > 0 && draft.subject && draft.body && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={assistant.requestConfirmation}>
                      <Icon name="send" size={14} /> Review &amp; send
                    </button>
                  )}
                </div>
              }
            />
          )}
        </div>
      </aside>
      <ConfirmDialog
        open={Boolean(assistant.pendingDelete)}
        title="Move this email to Trash?"
        confirmLabel="Move to Trash"
        danger
        busy={deleting}
        onConfirm={doDelete}
        onCancel={() => assistant.setPendingDelete(null)}
      >
        {assistant.pendingDelete && (
          <p>
            “{assistant.pendingDelete.subject || 'no subject'}” from {assistant.pendingDelete.from?.name || assistant.pendingDelete.from?.email || 'unknown'}
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}

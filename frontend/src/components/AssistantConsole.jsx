// Voice assistant UI shared by the Compose page and the global assistant drawer:
// state tracker, conversation, contextual quick replies, voice + text input.
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import { useToast } from '../context/ToastContext';
import { STATE_LABELS } from '../utils/languages';
import Icon from './Icon';
import VoiceButton from './VoiceButton';

const STEPS = ['LISTENING', 'PROCESSING', 'COMPOSING', 'REVIEW', 'AWAITING_CONFIRMATION', 'SENT'];

export function displayState(assistant, listening) {
  if (assistant.phase === 'SENDING') return 'SENDING';
  if (assistant.phase === 'PROCESSING') return 'PROCESSING';
  if (listening) return 'LISTENING';
  return assistant.session?.state || 'IDLE';
}

function StateTracker({ state }) {
  const idx = STEPS.indexOf(state === 'SENDING' ? 'AWAITING_CONFIRMATION' : state);
  const terminal = ['FAILED', 'CANCELLED'].includes(state);
  return (
    <div className="state-tracker">
      <span className={`state-pill state-${state.toLowerCase()}`} aria-live="polite">
        <span className="state-dot" aria-hidden="true" />
        {STATE_LABELS[state] || state}
      </span>
      <ol className="state-steps" aria-label="Assistant progress">
        {STEPS.map((s, i) => (
          <li key={s} className={`${i < idx ? 'done' : ''} ${i === idx && !terminal ? 'current' : ''}`} title={STATE_LABELS[s]}>
            <span className="sr-only">{STATE_LABELS[s]}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function AssistantConsole({ assistant, placeholder = 'Type a command, e.g. “Email Rahul that the report is ready”', startSignal = 0, intro }) {
  const { settings, updateSettings } = useAuth();
  const toast = useToast();
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [lang, setLang] = useState(settings?.voice_language || 'en-IN');
  const [continuous, setContinuous] = useState(Boolean(settings?.continuous_listening));
  const logRef = useRef(null);
  const s = assistant.session;
  const pending = s?.pending;
  const state = displayState(assistant, listening);

  useEffect(() => {
    if (settings?.voice_language) setLang(settings.voice_language);
  }, [settings?.voice_language]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' });
  }, [assistant.messages.length]);

  const submit = (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    assistant.process(text);
    setText('');
  };

  const changeLang = (code) => {
    setLang(code);
    updateSettings({ voice_language: code }).catch(() => {});
  };

  const saveContact = async () => {
    const offer = assistant.contactOffer;
    try {
      await api.contacts.create({ name: offer.name, email: offer.email });
      toast.success(`${offer.name} saved to contacts`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      assistant.setContactOffer(null);
    }
  };

  const voiceOff = settings && settings.voice_enabled === false;

  return (
    <div className="assistant-console">
      <StateTracker state={state} />

      <div className="conversation" ref={logRef} aria-live="polite">
        {assistant.messages.length === 0 && (
          <div className="conversation-intro">
            {intro || (
              <>
                <p>
                  <strong>Try saying:</strong>
                </p>
                <ul>
                  <li>“Send an email to Rahul explaining that I completed the project.”</li>
                  <li>“Add Priya in CC” · “Change the subject to Meeting Reminder”</li>
                  <li>“Make it more professional” · “Read the email” · “Send it”</li>
                </ul>
              </>
            )}
          </div>
        )}
        {assistant.messages.map((m) => (
          <div key={m.id} className={`bubble bubble-${m.role} ${m.tone ? `bubble-${m.tone}` : ''}`}>
            {m.text}
          </div>
        ))}
        {assistant.phase === 'PROCESSING' && <div className="bubble bubble-assistant bubble-typing" aria-label="Thinking"><i /><i /><i /></div>}
        {assistant.phase === 'SENDING' && <div className="bubble bubble-assistant">Sending…</div>}
      </div>

      {pending?.type === 'select_contact' && (
        <div className="quick-replies" role="group" aria-label="Choose a contact">
          {pending.candidates.map((c, i) => (
            <button key={c.id} type="button" className="btn btn-soft btn-sm" onClick={() => assistant.select(c.id)} disabled={assistant.busy}>
              {i + 1}. {c.name} <span className="muted">{c.email}</span>
            </button>
          ))}
        </div>
      )}
      {pending?.type === 'read_offer' && (
        <div className="quick-replies">
          <button type="button" className="btn btn-soft btn-sm" onClick={() => assistant.process('yes')} disabled={assistant.busy}>
            <Icon name="volume" size={14} /> Yes, read it
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => assistant.process('no')} disabled={assistant.busy}>
            Skip reading
          </button>
        </div>
      )}
      {s?.state === 'AWAITING_CONFIRMATION' && !assistant.busy && (
        <div className="confirm-bar" role="group" aria-label="Confirm sending">
          <span>Send this email?</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={assistant.confirmSend}>
            <Icon name="send" size={14} /> Yes, send now
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => assistant.process('no')}>
            Not yet
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={assistant.cancel}>
            Cancel
          </button>
        </div>
      )}
      {s?.state === 'FAILED' && (
        <div className="notice notice-danger">
          <Icon name="alert" size={16} /> {s.last_error || 'Sending failed.'} Say “send the email” to retry.
        </div>
      )}
      {assistant.contactOffer && (
        <div className="notice notice-info">
          Save {assistant.contactOffer.name} ({assistant.contactOffer.email}) to your contacts?
          <button type="button" className="btn btn-soft btn-sm" onClick={saveContact}>
            Save contact
          </button>
          <button type="button" className="link-button" onClick={() => assistant.setContactOffer(null)}>
            No thanks
          </button>
        </div>
      )}

      <div className="assistant-input">
        {voiceOff ? (
          <p className="hint">Voice is turned off in Settings. You can still type commands.</p>
        ) : (
          <VoiceButton
            onTranscript={(t) => assistant.process(t)}
            lang={lang}
            onLanguageChange={changeLang}
            continuous={continuous}
            onContinuousChange={setContinuous}
            disabled={assistant.busy}
            label="Tap and speak"
            startSignal={startSignal}
            onListeningChange={setListening}
          />
        )}
        <form className="command-form" onSubmit={submit}>
          <Icon name="keyboard" size={18} />
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label="Type a command" disabled={assistant.busy} />
          <button type="submit" className="btn btn-primary btn-sm" disabled={assistant.busy || !text.trim()}>
            Go
          </button>
        </form>
      </div>
    </div>
  );
}

// Client side of the voice assistant. The confirmation state machine itself lives on the
// server; this hook sends utterances, renders replies, speaks them and performs actions.
import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useSpeech } from '../context/SpeechContext';
import { useToast } from '../context/ToastContext';

let msgId = 1;

/**
 * @param {object} opts
 * @param {() => object|null} [opts.getDraft]        current on-screen draft (Compose page)
 * @param {() => File[]}      [opts.getAttachments]  files to attach on confirmed send
 * @param {number}            [opts.contextEmailId]  email currently open (for "reply to this")
 * @param {(session) => Promise<boolean>} [opts.onExecuteSend] custom confirmed-send handler (reply/forward mode)
 * @param {(session) => void} [opts.onSession]       called whenever the server session changes
 */
export function useAssistant({ getDraft, getAttachments, contextEmailId, onExecuteSend, onSession } = {}) {
  const navigate = useNavigate();
  const { speak, stop: stopSpeaking } = useSpeech();
  const toast = useToast();
  const [session, setSessionState] = useState(null);
  const [messages, setMessages] = useState([]);
  const [phase, setPhase] = useState(null); // 'PROCESSING' | 'SENDING' | null
  const [error, setError] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [contactOffer, setContactOffer] = useState(null);
  const sessionRef = useRef(null);
  const sendingRef = useRef(false);

  const setSession = useCallback(
    (s) => {
      sessionRef.current = s;
      setSessionState(s);
      if (s) onSession?.(s);
    },
    [onSession]
  );

  const addMessage = useCallback((role, text, extra = {}) => {
    if (!text) return;
    setMessages((m) => [...m.slice(-40), { id: msgId++, role, text, at: new Date().toISOString(), ...extra }]);
  }, []);

  const confirmSend = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || sendingRef.current) return false;
    sendingRef.current = true;
    setPhase('SENDING');
    setError(null);
    try {
      if (onExecuteSend) {
        const ok = await onExecuteSend(s);
        return ok;
      }
      const files = getAttachments?.() || [];
      const res = await api.nlp.confirm({ session_id: s.id, draft_version: s.draft_version }, files);
      setSession(res.session);
      addMessage('assistant', res.reply, { tone: 'success' });
      toast.success(res.reply, { title: 'Email sent' });
      speak(res.speak || res.reply);
      return true;
    } catch (err) {
      const failedSession = err.details?.session;
      if (failedSession) setSession(failedSession);
      const msg =
        err.code === 'SEND_FAILED'
          ? `The email was not sent: ${err.message} It has been kept in your drafts.`
          : err.message;
      addMessage('assistant', msg, { tone: 'error' });
      setError(msg);
      toast.error(msg, { title: 'Not sent' });
      speak(msg);
      return false;
    } finally {
      sendingRef.current = false;
      setPhase(null);
    }
  }, [onExecuteSend, getAttachments, setSession, addMessage, toast, speak]);

  const handleResult = useCallback(
    async (res) => {
      setSession(res.session);
      addMessage('assistant', res.reply);
      const action = res.action;
      // Read-outs the user asked for are always spoken; ordinary replies follow the
      // "Speak assistant replies" setting.
      const isReadout = action && ['read_draft', 'read_email'].includes(action.type);
      const speech = speak(res.speak && res.speak.length ? res.speak : res.reply, isReadout ? {} : { kind: 'reply' });
      if (!action) return;
      switch (action.type) {
        case 'navigate':
          navigate(action.to);
          break;
        case 'execute_send':
          // Let "Sending your email now" finish, but never block on browsers whose
          // speech engine doesn't report completion.
          await Promise.race([speech, new Promise((r) => setTimeout(r, 3000))]);
          await confirmSend();
          break;
        case 'confirm_delete':
          setPendingDelete(action.email);
          break;
        case 'offer_save_contact':
          setContactOffer({ name: action.name, email: action.email });
          break;
        case 'draft_saved':
          toast.success('Saved to drafts');
          break;
        default:
          break;
      }
    },
    [setSession, addMessage, speak, navigate, confirmSend, toast]
  );

  const process = useCallback(
    async (transcript, { selection } = {}) => {
      const text = (transcript || '').trim();
      if (!text && !selection) return null;
      if (phase) return null;
      stopSpeaking();
      if (text) addMessage('user', text);
      setPhase('PROCESSING');
      setError(null);
      try {
        const res = await api.nlp.process({
          session_id: sessionRef.current?.id,
          transcript: text || undefined,
          selection,
          draft: getDraft?.() || undefined,
          context_email_id: contextEmailId || undefined,
        });
        setPhase(null);
        await handleResult(res);
        return res;
      } catch (err) {
        setPhase(null);
        const msg =
          err.code === 'NLP_UNAVAILABLE'
            ? 'The language engine is offline. Start the NLP service (python app.py) and try again.'
            : err.message;
        setError(msg);
        addMessage('assistant', msg, { tone: 'error' });
        return null;
      }
    },
    [phase, stopSpeaking, addMessage, getDraft, contextEmailId, handleResult]
  );

  const select = useCallback((contactId) => process('', { selection: { contact_id: contactId } }), [process]);

  const cancel = useCallback(async () => {
    const s = sessionRef.current;
    stopSpeaking();
    if (!s) return;
    try {
      const next = await api.nlp.cancel(s.id);
      setSession(next);
      addMessage('assistant', 'Cancelled. The email was not sent.');
    } catch (err) {
      toast.error(err.message);
    }
  }, [stopSpeaking, setSession, addMessage, toast]);

  /** On-screen "Send" in the assistant: move to AWAITING_CONFIRMATION (the user then confirms). */
  const requestConfirmation = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    try {
      const next = await api.nlp.requestConfirmation(s.id);
      setSession(next);
      const q = 'Would you like to send this email?';
      addMessage('assistant', q);
      speak(q);
    } catch (err) {
      toast.error(err.message);
    }
  }, [setSession, addMessage, speak, toast]);

  const load = useCallback(
    async (id) => {
      try {
        const s = await api.nlp.getSession(id);
        setSession(s);
        return s;
      } catch {
        return null;
      }
    },
    [setSession]
  );

  const reset = useCallback(() => {
    stopSpeaking();
    sessionRef.current = null;
    setSessionState(null);
    setMessages([]);
    setError(null);
    setPendingDelete(null);
    setContactOffer(null);
  }, [stopSpeaking]);

  return {
    session,
    setSession,
    messages,
    addMessage,
    phase,
    busy: Boolean(phase),
    error,
    process,
    select,
    confirmSend,
    requestConfirmation,
    cancel,
    reset,
    load,
    pendingDelete,
    setPendingDelete,
    contactOffer,
    setContactOffer,
  };
}

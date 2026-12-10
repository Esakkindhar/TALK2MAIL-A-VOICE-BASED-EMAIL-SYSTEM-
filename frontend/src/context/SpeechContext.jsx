// Global text-to-speech (SpeechSynthesis API) with pause / resume / stop, rate, pitch,
// voice selection and the user's preferred language. Long texts are split into
// sentence chunks because some browsers cut off very long utterances.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';

const SpeechContext = createContext(null);
const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;

function chunk(text) {
  const sentences = String(text || '')
    .replace(/\s+/g, ' ')
    .match(/[^.!?]+[.!?]*\s*/g) || [];
  const out = [];
  let buf = '';
  for (const s of sentences) {
    if ((buf + s).length > 200 && buf) {
      out.push(buf.trim());
      buf = '';
    }
    buf += s;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

export function SpeechProvider({ children }) {
  const { settings } = useAuth();
  const [voices, setVoices] = useState([]);
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [current, setCurrent] = useState('');
  const queueRef = useRef([]);
  const tokenRef = useRef(0);

  useEffect(() => {
    if (!synth) return undefined;
    const load = () => setVoices(synth.getVoices());
    load();
    synth.addEventListener?.('voiceschanged', load);
    return () => synth.removeEventListener?.('voiceschanged', load);
  }, []);

  const pickVoice = useCallback(
    (lang) => {
      if (!voices.length) return null;
      if (settings?.voice_name) {
        const named = voices.find((v) => v.name === settings.voice_name);
        if (named) return named;
      }
      return (
        voices.find((v) => v.lang === lang) ||
        voices.find((v) => v.lang?.split('-')[0] === lang.split('-')[0]) ||
        null
      );
    },
    [voices, settings?.voice_name]
  );

  const stop = useCallback(() => {
    tokenRef.current += 1;
    queueRef.current = [];
    synth?.cancel();
    setSpeaking(false);
    setPaused(false);
    setCurrent('');
  }, []);

  /** Speaks one string or an array of strings in order. Resolves when finished or stopped. */
  const speak = useCallback(
    (input, opts = {}) =>
      new Promise((resolve) => {
        if (!synth) return resolve(false);
        if (settings && settings.voice_enabled === false && !opts.force) return resolve(false);
        if (opts.kind === 'reply' && settings && settings.auto_read_replies === false) return resolve(false);
        stop();
        const token = tokenRef.current;
        const parts = (Array.isArray(input) ? input : [input]).flatMap(chunk);
        if (!parts.length) return resolve(true);
        queueRef.current = parts;
        const lang = opts.lang || settings?.voice_language || settings?.preferred_language || 'en-IN';
        const voice = pickVoice(lang);
        const next = () => {
          if (token !== tokenRef.current) return resolve(false);
          const text = queueRef.current.shift();
          if (!text) {
            setSpeaking(false);
            setPaused(false);
            setCurrent('');
            return resolve(true);
          }
          const u = new SpeechSynthesisUtterance(text);
          u.lang = voice?.lang || lang;
          if (voice) u.voice = voice;
          u.rate = Number(settings?.speech_rate ?? 1);
          u.pitch = Number(settings?.speech_pitch ?? 1);
          u.onend = next;
          u.onerror = (e) => {
            if (e.error === 'interrupted' || e.error === 'canceled') return resolve(false);
            next();
          };
          setCurrent(text);
          synth.speak(u);
        };
        setSpeaking(true);
        setPaused(false);
        next();
      }),
    [settings, pickVoice, stop]
  );

  const pause = useCallback(() => {
    if (synth?.speaking) {
      synth.pause();
      setPaused(true);
    }
  }, []);
  const resume = useCallback(() => {
    synth?.resume();
    setPaused(false);
  }, []);

  useEffect(() => () => synth?.cancel(), []);

  const value = useMemo(
    () => ({ supported: Boolean(synth), voices, speaking, paused, current, speak, pause, resume, stop }),
    [voices, speaking, paused, current, speak, pause, resume, stop]
  );
  return <SpeechContext.Provider value={value}>{children}</SpeechContext.Provider>;
}

export function useSpeech() {
  const ctx = useContext(SpeechContext);
  if (!ctx) throw new Error('useSpeech must be used inside SpeechProvider');
  return ctx;
}

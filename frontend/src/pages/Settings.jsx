import { useEffect, useMemo, useState } from 'react';
import Icon from '../components/Icon';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuth } from '../context/AuthContext';
import { useSpeech } from '../context/SpeechContext';
import { useToast } from '../context/ToastContext';
import { speechRecognitionSupported } from '../hooks/useSpeechRecognition';
import { api } from '../services/api';
import { LANGUAGES } from '../utils/languages';

export default function Settings() {
  const { settings, updateSettings } = useAuth();
  const { voices, supported: ttsSupported, speak, stop } = useSpeech();
  const toast = useToast();
  const [form, setForm] = useState(settings);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => setForm(settings), [settings]);

  const voiceOptions = useMemo(() => {
    if (!form) return [];
    const base = form.voice_language?.split('-')[0];
    const matching = voices.filter((v) => v.lang?.split('-')[0] === base);
    return matching.length ? matching : voices;
  }, [voices, form]);

  if (!form) return <LoadingSpinner />;
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const dirty = JSON.stringify(form) !== JSON.stringify(settings);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const { preferred_language, voice_enabled, voice_language, speech_rate, speech_pitch, voice_name, continuous_listening, wake_word_enabled, wake_word, auto_read_replies } = form;
      await updateSettings({ preferred_language, voice_enabled, voice_language, speech_rate: Number(speech_rate), speech_pitch: Number(speech_pitch), voice_name: voice_name || null, continuous_listening, wake_word_enabled, wake_word, auto_read_replies });
      toast.success('Settings saved');
    } catch (err) {
      setErrors(err.fields || {});
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const preview = () => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    stop();
    const u = new SpeechSynthesisUtterance('Hi! This is how VoiceMail will read your emails.');
    const v = voices.find((x) => x.name === form.voice_name);
    if (v) u.voice = v;
    u.lang = v?.lang || form.voice_language;
    u.rate = Number(form.speech_rate);
    u.pitch = Number(form.speech_pitch);
    synth.speak(u);
  };

  const clearHistory = async () => {
    try {
      const r = await api.nlp.clearHistory();
      toast.success(`${r.deleted} voice commands deleted`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const toggle = (k, label, hint) => (
    <label className="setting-row">
      <span>
        <strong>{label}</strong>
        {hint && <span className="muted">{hint}</span>}
      </span>
      <span className="toggle-inline">
        <input type="checkbox" checked={Boolean(form[k])} onChange={(e) => set(k, e.target.checked)} />
        <span className="toggle-track" aria-hidden="true" />
      </span>
    </label>
  );

  return (
    <form className="stack settings" onSubmit={save}>
      {!speechRecognitionSupported && (
        <div className="notice notice-info"><Icon name="alert" size={16} /> This browser does not support speech recognition. Use Google Chrome or Microsoft Edge for voice input. Typed commands still work everywhere.</div>
      )}
      <section className="card">
        <div className="card-head"><div><span className="eyebrow">Voice input</span><h2>Speech recognition</h2></div></div>
        {toggle('voice_enabled', 'Voice features', 'Turn voice input and spoken responses on or off.')}
        <div className="grid-2">
          <div className={`field ${errors.voice_language ? 'has-error' : ''}`}>
            <label className="field-label" htmlFor="s-vlang">Recognition language</label>
            <select id="s-vlang" value={form.voice_language} onChange={(e) => set('voice_language', e.target.value)}>
              {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
            </select>
            {errors.voice_language && <p className="field-error">{errors.voice_language}</p>}
          </div>
          <div className="field">
            <label className="field-label" htmlFor="s-plang">Preferred language</label>
            <select id="s-plang" value={form.preferred_language} onChange={(e) => set('preferred_language', e.target.value)}>
              {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
            </select>
            <p className="hint">Used for read-aloud when no specific voice is selected.</p>
          </div>
        </div>
        {toggle('continuous_listening', 'Continuous listening', 'Keep the microphone open between phrases until you stop it.')}
      </section>

      <section className="card">
        <div className="card-head"><div><span className="eyebrow">Voice output</span><h2>Text-to-speech</h2></div></div>
        {!ttsSupported && <p className="muted">Text-to-speech is not supported in this browser.</p>}
        {toggle('auto_read_replies', 'Speak assistant replies', 'The assistant answers out loud after each command.')}
        <div className="grid-2">
          <div className={`field ${errors.speech_rate ? 'has-error' : ''}`}>
            <label className="field-label" htmlFor="s-rate">Speech rate <span className="muted">{Number(form.speech_rate).toFixed(2)}×</span></label>
            <input id="s-rate" type="range" min="0.5" max="2" step="0.05" value={form.speech_rate} onChange={(e) => set('speech_rate', e.target.value)} />
          </div>
          <div className={`field ${errors.speech_pitch ? 'has-error' : ''}`}>
            <label className="field-label" htmlFor="s-pitch">Speech pitch <span className="muted">{Number(form.speech_pitch).toFixed(2)}</span></label>
            <input id="s-pitch" type="range" min="0" max="2" step="0.05" value={form.speech_pitch} onChange={(e) => set('speech_pitch', e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="s-voice">Voice</label>
          <div className="input-with-action">
            <select id="s-voice" value={form.voice_name || ''} onChange={(e) => set('voice_name', e.target.value)}>
              <option value="">Automatic (best match for language)</option>
              {voiceOptions.map((v) => <option key={v.name} value={v.name}>{v.name} — {v.lang}</option>)}
            </select>
            <button type="button" className="btn btn-soft btn-sm" onClick={preview} disabled={!ttsSupported}><Icon name="volume" size={15} /> Preview</button>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-head"><div><span className="eyebrow">Hands-free</span><h2>Wake word</h2></div></div>
        {toggle('wake_word_enabled', 'Listen for a wake word', 'Opens the assistant when you say the phrase.')}
        <div className={`field ${errors.wake_word ? 'has-error' : ''}`}>
          <label className="field-label" htmlFor="s-wake">Activation phrase</label>
          <input id="s-wake" value={form.wake_word} onChange={(e) => set('wake_word', e.target.value)} />
          {errors.wake_word && <p className="field-error">{errors.wake_word}</p>}
        </div>
        <p className="hint">
          Browsers only allow listening while the VoiceMail tab is open, visible and has microphone permission. The wake word does <strong>not</strong> work in the background or with the tab minimised, and pauses while you use another microphone feature.
        </p>
      </section>

      <section className="card">
        <div className="card-head"><div><span className="eyebrow">Privacy</span><h2>Voice history</h2></div></div>
        <p className="muted">VoiceMail keeps a history of your recognised commands (text only, never audio) to show recent activity.</p>
        <button type="button" className="btn btn-ghost danger-text" onClick={clearHistory}><Icon name="trash" size={15} /> Clear voice history</button>
      </section>

      <div className="sticky-actions">
        <button type="button" className="btn btn-ghost" onClick={() => setForm(settings)} disabled={!dirty || busy}>Discard changes</button>
        <button type="submit" className="btn btn-primary" disabled={!dirty || busy}>{busy ? 'Saving…' : 'Save settings'}</button>
      </div>
    </form>
  );
}

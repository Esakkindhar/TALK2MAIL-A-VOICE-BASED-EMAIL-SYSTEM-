// Reusable voice input. All speech-recognition logic lives in useSpeechRecognition.
import { useEffect, useState } from 'react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { LANGUAGES } from '../utils/languages';
import Icon from './Icon';

/**
 * Props:
 *  onTranscript(text)   – called with each final phrase
 *  lang                 – recognition language (default en-IN)
 *  onLanguageChange     – if provided, a language selector is shown
 *  continuous           – keep listening between phrases (user can toggle if onContinuousChange given)
 *  size                 – 'md' | 'lg'
 *  disabled, label
 *  showTranscript       – show interim / final transcript under the button
 *  startSignal          – increment to start listening programmatically (e.g. wake word)
 *  onListeningChange    – notified when the microphone opens / closes
 */
export default function VoiceButton({
  onTranscript,
  lang = 'en-IN',
  onLanguageChange,
  continuous = false,
  onContinuousChange,
  size = 'md',
  disabled = false,
  label = 'Tap to speak',
  showTranscript = true,
  startSignal = 0,
  onListeningChange,
}) {
  const [lastFinal, setLastFinal] = useState('');
  const { supported, listening, interim, error, setError, start, stop } = useSpeechRecognition({
    lang,
    continuous,
    owner: 'voice-button',
    onFinal: (text) => {
      setLastFinal(text);
      onTranscript?.(text);
    },
  });

  useEffect(() => {
    if (startSignal > 0 && supported && !disabled) start();
  }, [startSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (disabled && listening) stop();
  }, [disabled, listening, stop]);

  useEffect(() => {
    onListeningChange?.(listening);
  }, [listening, onListeningChange]);

  const toggle = () => {
    if (listening) stop();
    else {
      setLastFinal('');
      start();
    }
  };

  return (
    <div className={`voice-button-wrap voice-${size}`}>
      <button
        type="button"
        className={`voice-button ${listening ? 'is-listening' : ''} ${!supported ? 'is-unsupported' : ''}`}
        onClick={toggle}
        disabled={disabled || !supported}
        aria-pressed={listening}
        aria-label={listening ? 'Stop listening' : label}
        title={supported ? (listening ? 'Stop listening' : label) : 'Speech recognition is not supported in this browser'}
      >
        <span className="voice-ring voice-ring-1" aria-hidden="true" />
        <span className="voice-ring voice-ring-2" aria-hidden="true" />
        <Icon name={supported ? 'mic' : 'micOff'} size={size === 'lg' ? 34 : 22} />
      </button>
      <div className="voice-meta">
        <span className={`listening-indicator ${listening ? 'on' : ''}`} aria-live="polite">
          {listening ? (
            <>
              <span className="eq" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
              Listening…
            </>
          ) : supported ? (
            label
          ) : (
            'Voice input unavailable'
          )}
        </span>
        {(onLanguageChange || onContinuousChange) && (
          <div className="voice-options">
            {onLanguageChange && (
              <label className="select-inline">
                <Icon name="globe" size={14} />
                <span className="sr-only">Recognition language</span>
                <select value={lang} onChange={(e) => onLanguageChange(e.target.value)} disabled={listening}>
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {onContinuousChange && (
              <label className="toggle-inline">
                <input type="checkbox" checked={continuous} onChange={(e) => onContinuousChange(e.target.checked)} disabled={listening} />
                <span className="toggle-track" aria-hidden="true" />
                Continuous
              </label>
            )}
          </div>
        )}
      </div>
      {showTranscript && (interim || lastFinal) && (
        <div className="transcript" aria-live="polite">
          {lastFinal && <span className="transcript-final">{lastFinal}</span>}
          {interim && <span className="transcript-interim"> {interim}</span>}
        </div>
      )}
      {!supported && (
        <p className="voice-error" role="alert">
          Speech recognition isn’t available in this browser. Use Google Chrome or Microsoft Edge on http://localhost, or type your command below.
        </p>
      )}
      {error && supported && (
        <p className="voice-error" role="alert">
          {error}{' '}
          <button type="button" className="link-button" onClick={() => setError(null)}>
            Dismiss
          </button>
        </p>
      )}
    </div>
  );
}

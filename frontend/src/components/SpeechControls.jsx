import { useSpeech } from '../context/SpeechContext';
import Icon from './Icon';

/** Read-aloud controls: play the given text, pause, resume and stop. */
export default function SpeechControls({ text, label = 'Read aloud', compact = false }) {
  const { supported, speaking, paused, speak, pause, resume, stop } = useSpeech();
  if (!supported) {
    return <span className="hint">Text-to-speech is not supported in this browser.</span>;
  }
  return (
    <div className={`speech-controls ${compact ? 'speech-controls-compact' : ''}`} role="group" aria-label="Speech controls">
      {!speaking ? (
        <button type="button" className="btn btn-soft btn-sm" onClick={() => speak(typeof text === 'function' ? text() : text, { force: true })}>
          <Icon name="volume" size={16} /> {label}
        </button>
      ) : (
        <>
          {paused ? (
            <button type="button" className="btn btn-soft btn-sm" onClick={resume}>
              <Icon name="play" size={14} /> Resume
            </button>
          ) : (
            <button type="button" className="btn btn-soft btn-sm" onClick={pause}>
              <Icon name="pause" size={14} /> Pause
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={stop}>
            <Icon name="stop" size={14} /> Stop
          </button>
          <span className="speaking-indicator" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </>
      )}
    </div>
  );
}

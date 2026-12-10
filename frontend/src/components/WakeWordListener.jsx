// Listens for a configurable activation phrase while the user has enabled it.
// Browsers only allow this while the VoiceMail tab is open and visible and the
// microphone permission is granted — it does NOT work in the background.
import { useEffect, useRef, useState } from 'react';
import { speechRecognitionSupported, useSpeechRecognition } from '../hooks/useSpeechRecognition';
import Icon from './Icon';

const normalise = (s) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

export default function WakeWordListener({ enabled, phrase = 'hey voicemail', lang = 'en-IN', onWake }) {
  const [visible, setVisible] = useState(() => (typeof document === 'undefined' ? true : document.visibilityState === 'visible'));
  const [micClaimed, setMicClaimed] = useState(false);
  const target = normalise(phrase);
  const onWakeRef = useRef(onWake);
  onWakeRef.current = onWake;

  const { listening, error, start, abort } = useSpeechRecognition({
    lang,
    continuous: true,
    interimResults: true,
    owner: 'wake-word',
    passive: true,
    onFinal: (text) => {
      const heard = normalise(text);
      if (heard.includes(target) || heard.replace(/\s/g, '').includes(target.replace(/\s/g, ''))) {
        abort();
        onWakeRef.current?.(heard.split(target).pop()?.trim() || '');
      }
    },
  });

  useEffect(() => {
    const onVis = () => setVisible(document.visibilityState === 'visible');
    const onClaim = (e) => e.detail !== 'wake-word' && setMicClaimed(true);
    const onRelease = (e) => e.detail !== 'wake-word' && setMicClaimed(false);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('vm:mic-claim', onClaim);
    window.addEventListener('vm:mic-release', onRelease);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('vm:mic-claim', onClaim);
      window.removeEventListener('vm:mic-release', onRelease);
    };
  }, []);

  const shouldListen = enabled && visible && !micClaimed && speechRecognitionSupported;

  useEffect(() => {
    if (shouldListen && !listening) {
      const t = setTimeout(() => start(), 600);
      return () => clearTimeout(t);
    }
    if (!shouldListen && listening) abort();
    return undefined;
  }, [shouldListen, listening, start, abort]);

  if (!enabled) return null;
  if (!speechRecognitionSupported) {
    return (
      <span className="wake-chip wake-off" title="Wake word needs Chrome or Edge">
        <Icon name="micOff" size={14} /> Wake word unsupported
      </span>
    );
  }
  return (
    <span
      className={`wake-chip ${listening ? 'wake-on' : 'wake-paused'}`}
      title={
        error
          ? error
          : listening
            ? `Say “${phrase}” to start. Works only while this tab is open and visible.`
            : 'Wake word paused (microphone in use or tab hidden)'
      }
    >
      <Icon name="ear" size={14} />
      <span className="wake-label">{error ? 'Wake word blocked' : listening ? `“${phrase}”` : 'Wake word paused'}</span>
    </span>
  );
}

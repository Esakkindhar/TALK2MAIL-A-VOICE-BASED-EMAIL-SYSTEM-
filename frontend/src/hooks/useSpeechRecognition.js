// The single implementation of browser speech recognition (Web Speech API).
// VoiceButton and WakeWordListener both use this hook — no page re-implements it.
import { useCallback, useEffect, useRef, useState } from 'react';

const Recognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : undefined;

export const speechRecognitionSupported = Boolean(Recognition);

/** Only one recogniser can hold the microphone; others (wake word) pause while it is claimed. */
export const micBus = {
  claim(owner) {
    window.dispatchEvent(new CustomEvent('vm:mic-claim', { detail: owner }));
  },
  release(owner) {
    window.dispatchEvent(new CustomEvent('vm:mic-release', { detail: owner }));
  },
};

const ERROR_MESSAGES = {
  'not-allowed': 'Microphone permission was denied. Allow microphone access in your browser’s site settings and try again.',
  'service-not-allowed': 'Speech recognition is blocked in this browser or context. Use Chrome or Edge over http://localhost or HTTPS.',
  'no-speech': 'I didn’t hear anything. Please try again and speak clearly.',
  'audio-capture': 'No microphone was found. Check that a microphone is connected and enabled.',
  network: 'Speech recognition needs an internet connection in this browser. Check your connection.',
  'language-not-supported': 'This recognition language is not supported by your browser. Choose another language.',
  'bad-grammar': 'Speech recognition failed. Please try again.',
};

export function describeRecognitionError(code) {
  return ERROR_MESSAGES[code] || `Speech recognition error (${code}).`;
}

/**
 * @param {object} opts
 * @param {string} opts.lang            BCP-47 language, default en-IN
 * @param {boolean} opts.continuous     keep listening after each phrase
 * @param {boolean} opts.interimResults show live partial transcript
 * @param {(text:string)=>void} opts.onFinal   called for each final phrase
 * @param {string} opts.owner           identifier for the mic bus
 * @param {boolean} opts.passive        passive listeners (wake word) don't claim the mic
 */
export function useSpeechRecognition({ lang = 'en-IN', continuous = false, interimResults = true, onFinal, owner = 'voice', passive = false } = {}) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [finalText, setFinalText] = useState('');
  const [error, setError] = useState(null);
  const recRef = useRef(null);
  const onFinalRef = useRef(onFinal);
  const wantRef = useRef(false);
  const optsRef = useRef({ lang, continuous, interimResults });

  useEffect(() => {
    onFinalRef.current = onFinal;
  }, [onFinal]);
  useEffect(() => {
    optsRef.current = { lang, continuous, interimResults };
  }, [lang, continuous, interimResults]);

  const stop = useCallback(() => {
    wantRef.current = false;
    try {
      recRef.current?.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  const abort = useCallback(() => {
    wantRef.current = false;
    try {
      recRef.current?.abort();
    } catch {
      /* already stopped */
    }
  }, []);

  const start = useCallback(() => {
    if (!Recognition) {
      setError('Speech recognition is not supported in this browser. Use Google Chrome or Microsoft Edge, or type your command instead.');
      return false;
    }
    if (recRef.current) {
      try {
        recRef.current.abort();
      } catch {
        /* ignore */
      }
    }
    const rec = new Recognition();
    const { lang: l, continuous: c, interimResults: i } = optsRef.current;
    rec.lang = l;
    rec.continuous = c;
    rec.interimResults = i;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      setListening(true);
      setError(null);
      if (!passive) micBus.claim(owner);
    };
    rec.onresult = (event) => {
      let interimChunk = '';
      for (let idx = event.resultIndex; idx < event.results.length; idx += 1) {
        const result = event.results[idx];
        const text = result[0].transcript;
        if (result.isFinal) {
          const clean = text.trim();
          if (clean) {
            setFinalText(clean);
            onFinalRef.current?.(clean);
          }
        } else {
          interimChunk += text;
        }
      }
      setInterim(interimChunk);
    };
    rec.onerror = (event) => {
      if (event.error === 'aborted') return;
      if (passive && event.error === 'no-speech') return; // wake-word listener simply restarts
      setError(describeRecognitionError(event.error));
      if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(event.error)) {
        wantRef.current = false;
      }
    };
    rec.onend = () => {
      setInterim('');
      // Continuous mode: browsers stop after silence; restart while the user still wants it.
      if (wantRef.current && optsRef.current.continuous) {
        try {
          rec.start();
          return;
        } catch {
          /* fall through */
        }
      }
      wantRef.current = false;
      setListening(false);
      if (!passive) micBus.release(owner);
    };

    recRef.current = rec;
    wantRef.current = true;
    setError(null);
    setInterim('');
    try {
      rec.start();
      return true;
    } catch (err) {
      setError(`Could not start the microphone: ${err.message}`);
      wantRef.current = false;
      return false;
    }
  }, [owner, passive]);

  useEffect(
    () => () => {
      wantRef.current = false;
      try {
        recRef.current?.abort();
      } catch {
        /* ignore */
      }
    },
    []
  );

  return { supported: Boolean(Recognition), listening, interim, finalText, error, setError, start, stop, abort };
}

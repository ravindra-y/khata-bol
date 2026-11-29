// voice.ts — Web Speech API hook (SpeechRecognition + speechSynthesis)
import { useCallback, useEffect, useRef, useState } from 'react';

export type SpeechLang = 'hi-IN' | 'en-IN';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export interface UseSpeechOptions {
  initialLang?: SpeechLang;
  onFinalResult?: (transcript: string, confidence: number) => void;
}

export interface UseSpeechReturn {
  supported: boolean;
  listening: boolean;
  lang: SpeechLang;
  setLang: (lang: SpeechLang) => void;
  toggleLang: () => void;
  transcript: string;
  interimTranscript: string;
  confidence: number | null;
  error: string | null;
  micDenied: boolean;
  start: () => void;
  stop: () => void;
  reset: () => void;
}

export function useSpeech(options: UseSpeechOptions = {}): UseSpeechReturn {
  const { initialLang = 'hi-IN', onFinalResult } = options;
  const supported = isSpeechSupported();

  const [lang, setLang] = useState<SpeechLang>(initialLang);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [confidence, setConfidence] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [micDenied, setMicDenied] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const onFinalRef = useRef(onFinalResult);
  useEffect(() => {
    onFinalRef.current = onFinalResult;
  }, [onFinalResult]);

  const stop = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // ignore if already stopped
      }
    }
    setListening(false);
  }, []);

  const reset = useCallback(() => {
    setTranscript('');
    setInterimTranscript('');
    setConfidence(null);
    setError(null);
  }, []);

  const start = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Speech recognition is not supported in this browser.');
      return;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }

    setError(null);
    setInterimTranscript('');

    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      setListening(true);
      setMicDenied(false);
    };

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      let finalText = '';
      let interimText = '';
      let bestConfidence: number | null = null;

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const alt = res[0];
        if (!alt) continue;
        if (res.isFinal) {
          finalText += alt.transcript;
          bestConfidence = typeof alt.confidence === 'number' ? alt.confidence : 0.85;
        } else {
          interimText += alt.transcript;
        }
      }

      if (interimText) {
        setInterimTranscript(interimText);
      }

      if (finalText.trim()) {
        const cleaned = finalText.trim();
        const conf = bestConfidence ?? 0.85;
        setTranscript(cleaned);
        setInterimTranscript('');
        setConfidence(conf);
        onFinalRef.current?.(cleaned, conf);
      }
    };

    rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
      const code = event.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setMicDenied(true);
        setError('Microphone permission denied. Type your entry below.');
      } else if (code === 'no-speech') {
        setError('No speech detected. Please try again.');
      } else if (code === 'audio-capture') {
        setError('No microphone found.');
      } else if (code === 'aborted') {
        // user/system aborted — no error banner needed
      } else {
        setError(`Speech error: ${code}`);
      }
      setListening(false);
    };

    rec.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start speech recognition.');
      setListening(false);
      recognitionRef.current = null;
    }
  }, [lang]);

  const toggleLang = useCallback(() => {
    setLang((prev) => (prev === 'hi-IN' ? 'en-IN' : 'hi-IN'));
  }, []);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  return {
    supported,
    listening,
    lang,
    setLang,
    toggleLang,
    transcript,
    interimTranscript,
    confidence,
    error,
    micDenied,
    start,
    stop,
    reset,
  };
}

export function speak(text: string, lang: SpeechLang = 'hi-IN'): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const synth = window.speechSynthesis;
  if (!text.trim()) return;

  try {
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;

    const voices = synth.getVoices();
    if (voices.length > 0) {
      const targetPrefix = lang.toLowerCase();
      const shortLang = targetPrefix.split('-')[0];
      const preferred =
        voices.find((v) => v.lang.toLowerCase() === targetPrefix) ??
        voices.find((v) => v.lang.toLowerCase().startsWith(shortLang));
      if (preferred) {
        utter.voice = preferred;
      }
    }

    synth.speak(utter);
  } catch {
    // speechSynthesis can fail silently on restricted environments
  }
}

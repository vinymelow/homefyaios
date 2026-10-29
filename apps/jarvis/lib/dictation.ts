'use client';

/**
 * Ditar com o reconhecimento de fala do navegador (Chrome, Safari), em português: o "Reportar falha" e os pedidos da tela Agentes (M11). Sem o
 * reconhecimento, `canDictate` é falso e a tela não mostra o botão. O texto ditado é o do dono (instrução dele), como o digitado.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
}

function speechRecognition(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noSubscription = () => () => undefined;

/**
 * `toggle` começa ou para de ouvir; cada frase reconhecida chega em `onSaid`.
 */
export function useDictation(onSaid: (text: string) => void) {
  const [listening, setListening] = useState(false);
  // No servidor não há reconhecimento; no navegador, o primeiro render já sabe (sem divergir da hidratação).
  const canDictate = useSyncExternalStore(
    noSubscription,
    () => speechRecognition() !== null,
    () => false,
  );
  const recognition = useRef<Recognition | null>(null);
  const said = useRef(onSaid);
  useEffect(() => {
    said.current = onSaid;
  });
  useEffect(() => () => recognition.current?.stop(), []);

  const toggle = () => {
    const Ctor = speechRecognition();
    if (!Ctor) return;
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const r = new Ctor();
    r.lang = 'pt-BR';
    r.interimResults = false;
    r.onresult = (event) => {
      const text = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? '')
        .join(' ')
        .trim();
      if (text) said.current(text);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    recognition.current = r;
    setListening(true);
    r.start();
  };

  return { canDictate, listening, toggle };
}

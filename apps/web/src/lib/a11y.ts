'use client';

import { useEffect, useState } from 'react';
import { LOCALE_METADATA, type SupportedLocale } from '@/i18n/locales';

type AnnouncementListener = (message: string, sequence: number) => void;

let currentSequence = 0;
let currentMessage = '';
const listeners = new Set<AnnouncementListener>();

export function announceAssertive(message: string): void {
  currentSequence += 1;
  currentMessage = message;
  for (const listener of listeners) {
    listener(currentMessage, currentSequence);
  }
}

export function useAssertiveAnnouncements(): { message: string; sequence: number } {
  const [state, setState] = useState<{ message: string; sequence: number }>({
    message: currentMessage,
    sequence: currentSequence,
  });

  useEffect(() => {
    const handler: AnnouncementListener = (message, sequence) => {
      setState({ message, sequence });
    };
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }, []);

  return state;
}

export function speakTextInLocale(text: string, locale: SupportedLocale): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = LOCALE_METADATA[locale].speechLang;
    utterance.rate = 0.94;
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export function applyAccessibilityDocumentFlags(params: {
  seniorMode: boolean;
  highContrast: boolean;
  locale: SupportedLocale;
}): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  root.lang = params.locale;
  if (params.seniorMode) {
    root.setAttribute('data-scale', 'senior');
  } else {
    root.removeAttribute('data-scale');
  }
  if (params.highContrast) {
    root.setAttribute('data-contrast', 'high');
  } else {
    root.removeAttribute('data-contrast');
  }
}

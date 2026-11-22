import type { SpeechInput, OnIntent } from './types.ts';
import { matchIntent } from '../logic/keywords.ts';

/* eslint-disable @typescript-eslint/no-explicit-any -- Web Speech API hat keine TS-Typen in lib.dom */
const Recognition: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition : undefined;
export const webSpeechSupported = !!Recognition;

// Echte Erkennung (Auto-Modus). Eigene Sprachausgabe filtert der Aufrufer (siehe Tablet.tsx).
export class WebSpeechInput implements SpeechInput {
  private rec: any;
  private stopped = false;

  start(onIntent: OnIntent) {
    if (!Recognition) return;
    this.rec = new Recognition();
    this.rec.lang = 'de-DE';
    this.rec.continuous = true;
    this.rec.interimResults = false;
    this.rec.onresult = (e: any) => {
      const r = e.results[e.results.length - 1];
      if (!r.isFinal) return;
      const m = matchIntent(r[0].transcript);
      onIntent(m.intent, m.arg);
    };
    // Ohne Mikrofon-Berechtigung nicht endlos neu starten
    this.rec.onerror = (e: any) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') this.stopped = true; };
    // Browser beenden die Erkennung nach Stille – solange aktiv, neu starten.
    this.rec.onend = () => { if (!this.stopped) try { this.rec.start(); } catch { /* läuft schon */ } };
    try { this.rec.start(); } catch { /* keine Berechtigung */ }
  }

  stop() {
    this.stopped = true;
    this.rec?.stop();
  }
}

import type { SpeechInput, OnIntent, SpeechEvents } from './types.ts';
import { matchIntent, type Context } from '../logic/keywords.ts';

/* Web Speech API hat keine TS-Typen in lib.dom */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Recognition: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition : undefined;
export const webSpeechSupported = !!Recognition;

const MAX_FAILURES = 5; // so viele Fehler in Folge → aufgeben statt endlos neu starten

// Echte Erkennung über das Mikrofon (Chrome: Google-Server, Safari: Apple). Nur Schlüsselwörter, siehe keywords.ts.
export class WebSpeechInput implements SpeechInput {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private rec: any;
  private stopped = false;
  private muted = false;
  private lang = 'de-CH';
  private failures = 0;
  private restart: ReturnType<typeof setTimeout> | undefined;
  // aktuelles Rezept und Rezeptliste (ändern sich zur Laufzeit), für Zutaten-, Schritt- und Rezeptwörter
  private readonly context: () => Context;
  constructor(context: () => Context = () => ({})) { this.context = context; }

  start(onIntent: OnIntent, ev: SpeechEvents = {}) {
    if (!Recognition) { ev.onState?.('nicht verfügbar'); return; }
    this.rec = new Recognition();
    this.rec.lang = this.lang;
    this.rec.continuous = true;
    this.rec.interimResults = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.rec.onresult = (e: any) => {
      if (this.stopped || this.muted) return;
      if (this.failures) { this.failures = 0; ev.onState?.('hört zu'); }
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const text: string = e.results[i][0].transcript.trim().slice(0, 200);
        if (!e.results[i].isFinal) { ev.onInterim?.(text); continue; }
        if (!text) continue;
        const m = matchIntent(text, this.context());
        onIntent(m.intent, m.arg, text);
      }
    };
    this.rec.onstart = () => { if (!this.stopped && !this.failures) ev.onState?.('hört zu'); };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.rec.onerror = (e: any) => {
      if (this.stopped) return;
      if (e.error === 'no-speech' || e.error === 'aborted') return; // Stille bzw. eigenes Stummschalten: normal
      this.failures++;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.stopped = true; ev.onState?.('blockiert'); }
      else if (e.error === 'audio-capture') { this.stopped = true; ev.onState?.('kein Mikrofon'); }
      else if (e.error === 'network') ev.onState?.('kein Internet');
      else if (e.error === 'language-not-supported' && this.lang !== 'de-DE') { this.lang = 'de-DE'; this.rec.lang = 'de-DE'; }
      if (this.failures >= MAX_FAILURES) this.stopped = true;
    };
    // Browser beenden die Erkennung nach Stille – solange aktiv, neu starten (nach Fehlern mit Pause).
    this.rec.onend = () => {
      if (this.stopped || this.muted) return;
      clearTimeout(this.restart);
      this.restart = setTimeout(() => this.resume(), this.failures ? 2000 : 250);
    };
    this.resume();
  }

  private resume() { if (!this.stopped && !this.muted) try { this.rec?.start(); } catch { /* läuft schon */ } }

  setMuted(muted: boolean) {
    if (muted === this.muted) return;
    this.muted = muted;
    clearTimeout(this.restart);
    if (muted) this.rec?.abort(); // verwirft, was das Mikrofon von der eigenen Ausgabe gehört hat
    else this.resume();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.restart);
    this.rec?.abort();
  }
}

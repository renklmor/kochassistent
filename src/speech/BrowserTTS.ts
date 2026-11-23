import type { SpeechOutput } from './types.ts';

// Sprachausgabe über speechSynthesis, bevorzugt Schweizer, dann deutsche Stimme.
export class BrowserTTS implements SpeechOutput {
  readonly available = typeof window !== 'undefined' && 'speechSynthesis' in window;
  private onSpeaking: (speaking: boolean) => void;
  private gen = 0; // nur die neueste Äusserung darf «fertig» melden
  private safety: ReturnType<typeof setTimeout> | undefined;
  constructor(onSpeaking: (speaking: boolean) => void) { this.onSpeaking = onSpeaking; }

  private voice() {
    const voices = speechSynthesis.getVoices().map((v) => ({ v, lang: v.lang.replace('_', '-') }));
    return (voices.find((x) => x.lang === 'de-CH') ?? voices.find((x) => x.lang === 'de-DE') ?? voices.find((x) => x.lang.startsWith('de')))?.v;
  }

  speak(text: string) {
    if (!this.available) return;
    const id = ++this.gen;
    clearTimeout(this.safety);
    speechSynthesis.cancel(); // das Ende der abgebrochenen Äusserung kommt asynchron – wird über gen ignoriert
    const u = new SpeechSynthesisUtterance(text);
    const voice = this.voice();
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? 'de-DE';
    const done = () => { if (id !== this.gen) return; clearTimeout(this.safety); this.onSpeaking(false); };
    // Schon ab dem Aufruf «spricht» (Mikrofon stumm); Chrome feuert onend nicht immer → Sicherheits-Timer
    this.onSpeaking(true);
    this.safety = setTimeout(done, 2000 + text.length * 100);
    u.onend = u.onerror = done;
    speechSynthesis.speak(u);
  }

  cancel() {
    this.gen++;
    clearTimeout(this.safety);
    if (this.available) speechSynthesis.cancel();
    this.onSpeaking(false);
  }
}

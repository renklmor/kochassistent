import type { SpeechOutput } from './types.ts';

// Sprachausgabe über speechSynthesis, bevorzugt Schweizer, dann deutsche Stimme.
export class BrowserTTS implements SpeechOutput {
  readonly available = typeof window !== 'undefined' && 'speechSynthesis' in window;
  private onSpeaking: (speaking: boolean) => void;
  constructor(onSpeaking: (speaking: boolean) => void) { this.onSpeaking = onSpeaking; }

  private voice() {
    const voices = speechSynthesis.getVoices().map((v) => ({ v, lang: v.lang.replace('_', '-') }));
    return (voices.find((x) => x.lang === 'de-CH') ?? voices.find((x) => x.lang === 'de-DE') ?? voices.find((x) => x.lang.startsWith('de')))?.v;
  }

  speak(text: string) {
    if (!this.available) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voice = this.voice();
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? 'de-DE';
    u.onstart = () => this.onSpeaking(true);
    u.onend = u.onerror = () => this.onSpeaking(false);
    speechSynthesis.speak(u);
  }

  cancel() {
    if (this.available) speechSynthesis.cancel();
    this.onSpeaking(false);
  }
}

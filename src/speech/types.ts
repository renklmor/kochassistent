import type { Intent } from '../logic/machine.ts';

// Austauschbare Sprach-Ein-/Ausgabe: später z. B. durch native Capacitor-Plugins ersetzbar.
export type OnIntent = (intent: Intent, arg: string | number | undefined, transcript: string) => void;
export type MicState = 'aus' | 'hört zu' | 'blockiert' | 'kein Mikrofon' | 'nicht verfügbar' | 'kein Internet';
export type SpeechEvents = { onState?: (s: MicState) => void; onInterim?: (text: string) => void };
export interface SpeechInput {
  start(onIntent: OnIntent, events?: SpeechEvents): void;
  stop(): void;
  setMuted?(muted: boolean): void; // während der eigenen Sprachausgabe nicht zuhören
}
export interface SpeechOutput { readonly available: boolean; speak(text: string): void; cancel(): void }

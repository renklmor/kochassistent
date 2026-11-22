import type { Intent } from '../logic/machine.ts';

// Austauschbare Sprach-Ein-/Ausgabe: später z. B. durch native Capacitor-Plugins ersetzbar.
export type OnIntent = (intent: Intent, arg?: string | number) => void;
export interface SpeechInput { start(onIntent: OnIntent): void; stop(): void }
export interface SpeechOutput { readonly available: boolean; speak(text: string): void; cancel(): void }

import type { SpeechInput } from './types.ts';

// Wizard-of-Oz: Die Intents kommen vom Wizard über den Server, das Tablet hört selbst nicht zu.
export class WizardInput implements SpeechInput {
  start() {}
  stop() {}
}

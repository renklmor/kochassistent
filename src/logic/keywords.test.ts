import { it, expect } from 'vitest';
import { matchIntent } from './keywords.ts';

it.each([
  ['Weiter', 'NEXT'], ['Nächster Schritt', 'NEXT'], ['Zurück', 'BACK'], ['Vorheriger Schritt', 'BACK'],
  ['Nochmal', 'REPEAT'], ['Stopp', 'PAUSE'], ['Fortsetzen', 'RESUME'], ['Führ mich', 'GUIDE_ON'],
  ['Selbst steuern', 'GUIDE_OFF'], ['Noch nicht', 'NOT_YET'], ['Abbrechen', 'CANCEL'], ['Ja', 'YES'],
  ['Nein', 'NO'], ['Nein, zurück', 'UNDO'], ["Los geht's", 'START'], ['Blabla', 'UNKNOWN'],
])('%s → %s', (text, intent) => expect(matchIntent(text).intent).toBe(intent));

it('erkennt Schrittnummer und Zutat', () => {
  expect(matchIntent('Geh zu Schritt 4')).toEqual({ intent: 'GOTO', arg: 4 });
  expect(matchIntent('geh zu schritt vier')).toEqual({ intent: 'GOTO', arg: 4 });
  expect(matchIntent('Wie viel Kokosmilch?')).toEqual({ intent: 'QUANTITY', arg: 'kokosmilch' });
  expect(matchIntent('wieviel Currypaste brauche ich')).toEqual({ intent: 'QUANTITY', arg: 'currypaste' });
});

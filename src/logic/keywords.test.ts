import { it, expect } from 'vitest';
import { matchIntent } from './keywords.ts';

it.each([
  ['Weiter', 'NEXT'], ['Nächster Schritt', 'NEXT'], ['Ja, weiter', 'NEXT'], ['Zurück', 'BACK'], ['Vorheriger Schritt', 'BACK'],
  ['Nochmal', 'REPEAT'], ['Kannst du das wiederholen?', 'REPEAT'], ['Stopp', 'PAUSE'], ['Pause', 'PAUSE'],
  ['Fortsetzen', 'RESUME'], ['Führ mich', 'GUIDE_ON'], ['Selbst steuern', 'GUIDE_OFF'], ['Nein, noch nicht', 'NOT_YET'],
  ['Abbrechen', 'CANCEL'], ['Kochen beenden', 'CANCEL'], ['Ja', 'YES'], ['Okay', 'YES'], ['Nein', 'NO'],
  ['Nein, zurück', 'UNDO'], ['Rückgängig', 'UNDO'], ["Los geht's", 'START'], ['Start', 'START'],
  ['Wie viel davon?', 'QUANTITY_AMBIGUOUS'], ['Blabla', 'UNKNOWN'], ['', 'UNKNOWN'],
  // aus dem Review: Wortgrenzen und Vorrang
  ['Nein, weiter', 'NO'], ["Okay, los geht's", 'START'], ['Das gilt weiterhin', 'UNKNOWN'], ['Wir haben gestartet', 'UNKNOWN'],
  ['Führe mich durch', 'GUIDE_ON'], ['Wie viele Minuten noch?', 'UNKNOWN'], ['Was ist der Preis?', 'UNKNOWN'],
  ['Ich nehme heute die Zwiebel', 'UNKNOWN'], ['Ja, weiter', 'NEXT'],
])('%s → %s', (text, intent) => expect(matchIntent(text).intent).toBe(intent));

it('Schrittnummer, auch als Wort; ausserhalb des Rezepts UNKNOWN', () => {
  expect(matchIntent('Geh zu Schritt 4')).toEqual({ intent: 'GOTO', arg: 4 });
  expect(matchIntent('geh zu schritt vier')).toEqual({ intent: 'GOTO', arg: 4 });
  expect(matchIntent('Zurück zu Schritt 2')).toEqual({ intent: 'GOTO', arg: 2 });
  expect(matchIntent('Schritt 12')).toEqual({ intent: 'UNKNOWN' });
});

it('Zutaten: mit «wie viel» und als Antwort auf die Rückfrage', () => {
  expect(matchIntent('Wie viel Kokosmilch?')).toEqual({ intent: 'QUANTITY', arg: 'kokosmilch' });
  expect(matchIntent('wieviel Currypaste brauche ich')).toEqual({ intent: 'QUANTITY', arg: 'currypaste' });
  expect(matchIntent('Die Peperoni')).toEqual({ intent: 'QUANTITY', arg: 'peperoni' });
  expect(matchIntent('Kokosmilch')).toEqual({ intent: 'QUANTITY', arg: 'kokosmilch' });
  expect(matchIntent('Wie viel Öl?')).toEqual({ intent: 'QUANTITY', arg: 'oel' });
  expect(matchIntent('Wie viele Zwiebeln?')).toEqual({ intent: 'QUANTITY', arg: 'zwiebel' });
  expect(matchIntent('wie viel Reis')).toEqual({ intent: 'QUANTITY', arg: 'reis' });
});

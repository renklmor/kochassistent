import { it, expect } from 'vitest';
import { matchIntent } from './keywords.ts';
import type { CatalogEntry } from './recipe.ts';

it.each([
  ['Weiter', 'NEXT'], ['Nächster Schritt', 'NEXT'], ['Ja, weiter', 'NEXT'], ['Zurück', 'BACK'], ['Vorheriger Schritt', 'BACK'],
  ['Nochmal', 'REPEAT'], ['Kannst du das wiederholen?', 'REPEAT'], ['Stopp', 'PAUSE'], ['Pause', 'PAUSE'],
  ['Fortsetzen', 'RESUME'], ['Führ mich', 'GUIDE_ON'], ['Automatisch', 'GUIDE_ON'], ['Für mich', 'GUIDE_ON'], ['Automatik bitte', 'GUIDE_ON'], ['Ist das für mich', 'UNKNOWN'], ['Manuell', 'GUIDE_OFF'], ['Selbst steuern', 'GUIDE_OFF'], ['Nein, noch nicht', 'NOT_YET'],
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

it('Zutatenliste, Timer', () => {
  for (const [t, i] of [['Zutaten', 'INGREDIENTS'], ['Was brauche ich?', 'INGREDIENTS'], ['Zeig mir die Zutaten', 'INGREDIENTS'],
    ['Schliessen', 'CLOSE'], ['Liste zu', 'CLOSE'], ['Zutaten ausblenden', 'CLOSE'],
    ['Timer', 'TIMER'], ['Timer für diesen Schritt', 'TIMER'], ['Timer stopp', 'TIMER_STOP'], ['Timer aus', 'TIMER_STOP'],
    ['Wie lange noch?', 'TIMER_LEFT'], ['Wie lange läuft der Timer noch', 'TIMER_LEFT']] as const) expect(matchIntent(t).intent, t).toBe(i);
  expect(matchIntent('Stell einen Timer auf 10 Minuten')).toEqual({ intent: 'TIMER', arg: 10 });
  expect(matchIntent('Wecker zwanzig Minuten')).toEqual({ intent: 'TIMER', arg: 20 });
  expect(matchIntent('Timer eine halbe Stunde')).toEqual({ intent: 'TIMER', arg: 30 });
  expect(matchIntent('Timer 2 Stunden')).toEqual({ intent: 'TIMER', arg: 120 });
});

it('Rezepte: nur mit «Rezept» oder Titel – keine Kollision mit Schritt/Zutat-Zahlen', () => {
  const catalog: CatalogEntry[] = [{ id: 'rotes-curry', title: 'Rotes Curry' }, { id: 'linsensuppe', title: 'Linsensuppe' }, { id: 'aelplermagronen', title: 'Älplermagronen' }];
  const m = (t: string) => matchIntent(t, { catalog });
  expect(m('Andere Rezepte').intent).toBe('RECIPES');
  expect(m('Welche Rezepte gibt es?').intent).toBe('RECIPES');
  expect(m('Rezept zwei')).toEqual({ intent: 'SELECT_RECIPE', arg: 2 });
  expect(m('Rezept Nummer 3')).toEqual({ intent: 'SELECT_RECIPE', arg: 3 });
  expect(m('Rezept 9').intent).toBe('UNKNOWN');
  expect(m('Schritt zwei')).toEqual({ intent: 'GOTO', arg: 2 });
  expect(m('Ich möchte Linsensuppe kochen')).toEqual({ intent: 'SELECT_RECIPE', arg: 'linsensuppe' });
  expect(m('Linsensuppe')).toEqual({ intent: 'SELECT_RECIPE', arg: 'linsensuppe' });
  expect(m('Älplermagronen bitte')).toEqual({ intent: 'SELECT_RECIPE', arg: 'aelplermagronen' });
  expect(m('Kochen beenden').intent).toBe('CANCEL');
  expect(m('Mach weiter').intent).toBe('NEXT');
  expect(m('Wie viel Kokosmilch?')).toEqual({ intent: 'QUANTITY', arg: 'kokosmilch' }); // Zutat schlägt Titel nicht
});

it('Mehrere Timer: Nummer, alle, ohne Nummer', () => {
  expect(matchIntent('Timer 2 stopp')).toEqual({ intent: 'TIMER_STOP', arg: 2 });
  expect(matchIntent('Timer zwei stoppen')).toEqual({ intent: 'TIMER_STOP', arg: 2 });
  expect(matchIntent('Stopp den ersten Timer')).toEqual({ intent: 'TIMER_STOP', arg: 1 });
  expect(matchIntent('Alle Timer stopp')).toEqual({ intent: 'TIMER_STOP', arg: 'alle' });
  expect(matchIntent('Timer aus')).toEqual({ intent: 'TIMER_STOP' });
  expect(matchIntent('Timer 5 Minuten')).toEqual({ intent: 'TIMER', arg: 5 });
});

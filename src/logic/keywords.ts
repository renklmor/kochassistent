import { RECIPE, type Intent } from './machine.ts';

const NUMBERS: Record<string, number> = { eins: 1, ein: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10 };

// Einfache Schlüsselwort-Zuordnung für den Auto-Modus. Reihenfolge zählt (spezifisch vor allgemein).
export function matchIntent(transcript: string): { intent: Intent; arg?: string | number } {
  const t = transcript.toLowerCase().trim();
  const has = (re: RegExp) => re.test(t);
  if (has(/nein,? zurück|rückgängig/)) return { intent: 'UNDO' };
  const step = t.match(/schritt (\d+|eins|ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn)\b/);
  if (step) return { intent: 'GOTO', arg: Number(step[1]) || NUMBERS[step[1]] };
  if (has(/wie ?viel/)) {
    const ing = RECIPE.ingredients.find((i) => t.includes(i.id) || i.name.toLowerCase().split(' ').some((w) => w.length > 3 && t.includes(w)));
    return ing ? { intent: 'QUANTITY', arg: ing.id } : { intent: 'UNKNOWN' };
  }
  if (has(/noch nicht/)) return { intent: 'NOT_YET' };
  if (has(/führ mich|führung/)) return { intent: 'GUIDE_ON' };
  if (has(/selbst steuern|selber steuern/)) return { intent: 'GUIDE_OFF' };
  if (has(/fortsetzen|weitermachen/)) return { intent: 'RESUME' };
  if (has(/weiter|nächste/)) return { intent: 'NEXT' };
  if (has(/zurück|vorherige/)) return { intent: 'BACK' };
  if (has(/wiederhol|nochmal|noch mal/)) return { intent: 'REPEAT' };
  if (has(/stopp?\b|pause|warte/)) return { intent: 'PAUSE' };
  if (has(/beenden|abbrechen|aufhören/)) return { intent: 'CANCEL' };
  if (has(/^(ja|jawohl|genau)\b/)) return { intent: 'YES' };
  if (has(/^nein\b/)) return { intent: 'NO' };
  if (has(/start|los geht/)) return { intent: 'START' };
  return { intent: 'UNKNOWN' };
}

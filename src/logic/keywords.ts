import { RECIPE, STEP_COUNT, type Intent } from './machine.ts';

const NUMBERS: Record<string, number> = { eins: 1, ein: 1, erste: 1, ersten: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10 };
const fold = (t: string) => t.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue');

// Pro Zutat: ID und längere Namenswörter als ganze Wörter (Mehrzahl erlaubt), Umlaute gefaltet («Öl» = «oel»).
// So trifft «reis» nicht «Preis», «oel» nicht «Joel».
const INGREDIENT_RE = RECIPE.ingredients.map((i) => {
  const words = [i.id, ...i.name.toLowerCase().split(' ').filter((w) => w.length > 3)].map((w) => fold(w));
  return { id: i.id, re: new RegExp(`\\b(${[...new Set(words)].join('|')})(e|en|n|s)?\\b`) };
});
const ingredientIn = (t: string) => INGREDIENT_RE.find((x) => x.re.test(fold(t)))?.id;

// Schlüsselwörter → Intent für die echte Spracherkennung (Mikrofon). Reihenfolge zählt: spezifisch vor allgemein.
// shortcut: einfache Wortsuche statt Sprachverständnis – reicht für die Demo; Fehlgriffe korrigiert der Wizard.
export function matchIntent(transcript: string): { intent: Intent; arg?: string | number } {
  const t = transcript.toLowerCase().replace(/[.,!?;:]/g, ' ').replace(/\s+/g, ' ').trim();
  const has = (re: RegExp) => re.test(t);
  if (has(/nein zurück|rückgängig/)) return { intent: 'UNDO' };
  const step = t.match(/schritt (\d+|eins|ein|erste|ersten|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn)\b/);
  if (step) {
    const n = Number(step[1]) || NUMBERS[step[1]];
    return n >= 1 && n <= STEP_COUNT ? { intent: 'GOTO', arg: n } : { intent: 'UNKNOWN' };
  }
  if (has(/wie ?viele?\b/)) {
    const id = ingredientIn(t);
    if (id) return { intent: 'QUANTITY', arg: id };
    // «Wie viele Minuten noch?» ist keine Mengenfrage (Timer gibt es nicht)
    return has(/minute|sekunde|zeit|lange|schritte/) ? { intent: 'UNKNOWN' } : { intent: 'QUANTITY_AMBIGUOUS' };
  }
  if (has(/noch nicht/)) return { intent: 'NOT_YET' };
  if (has(/^nein\b/)) return { intent: 'NO' }; // «Nein, weiter» in einer Rückfrage = Nein
  if (has(/führe? mich|führung/)) return { intent: 'GUIDE_ON' };
  if (has(/(selbst|selber) steuern/)) return { intent: 'GUIDE_OFF' };
  if (has(/fortsetzen|weitermachen/)) return { intent: 'RESUME' };
  if (has(/\bweiter\b|\bnächste/)) return { intent: 'NEXT' };
  if (has(/\bzurück\b|\bvorherige/)) return { intent: 'BACK' };
  if (has(/wiederhol|nochmal|noch mal/)) return { intent: 'REPEAT' };
  if (has(/\bstopp?\b|\bpause\b|\bwarte/)) return { intent: 'PAUSE' };
  if (has(/beenden|abbrechen|aufhören/)) return { intent: 'CANCEL' };
  if (has(/\bstart|los geht|loslegen|anfangen/)) return { intent: 'START' };
  if (has(/^(ja|jawohl|genau|okay|ok)\b/)) return { intent: 'YES' };
  // Antwort auf «Meinst du Kokosmilch, Zwiebel …?» – nur kurze Sätze, sonst ist es Gespräch
  const id = t.split(' ').length <= 3 ? ingredientIn(t) : undefined;
  if (id) return { intent: 'QUANTITY', arg: id };
  return { intent: 'UNKNOWN' };
}

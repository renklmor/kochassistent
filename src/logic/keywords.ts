import { RECIPE, type Intent } from './machine.ts';
import { catalog, fold, ingredientRe, wordsRe, type CatalogEntry, type Recipe } from './recipe.ts';

const NUMBERS: Record<string, number> = { eins: 1, ein: 1, erste: 1, ersten: 1, erstes: 1, zwei: 2, zweite: 2, drei: 3, dritte: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, zwanzig: 20, dreissig: 30, halbe: 0.5 };
const NUM = '(\\d+|eins|ein|erste|ersten|erstes|zwei|zweite|drei|dritte|vier|fünf|sechs|sieben|acht|neun|zehn|zwanzig|dreissig)';
const num = (w: string) => Number(w) || NUMBERS[w];

// Pro Rezept einmal gebaut: Zutaten und Rezepttitel als ganze Wörter (Umlaute gefaltet)
const ingCache = new WeakMap<Recipe, { id: string; re: RegExp | null }[]>();
const ingredientIn = (r: Recipe, t: string) => {
  if (!ingCache.has(r)) ingCache.set(r, r.ingredients.map((i) => ({ id: i.id, re: ingredientRe(i) })));
  return ingCache.get(r)!.find((x) => x.re?.test(fold(t)))?.id;
};
const titleIn = (c: CatalogEntry[], t: string) => c.find((e) => wordsRe(e.title.split(/[\s-]+/))?.test(fold(t)))?.id;

export type Context = { recipe?: Recipe; catalog?: CatalogEntry[] };

// Schlüsselwörter → Intent für die echte Spracherkennung (Mikrofon). Reihenfolge zählt: spezifisch vor allgemein.
// shortcut: einfache Wortsuche statt Sprachverständnis – reicht für die Demo; Fehlgriffe korrigiert der Wizard.
export function matchIntent(transcript: string, ctx: Context = {}): { intent: Intent; arg?: string | number } {
  const recipe = ctx.recipe ?? RECIPE;
  const recipes = ctx.catalog ?? catalog();
  const t = transcript.toLowerCase().replace(/[.,!?;:]/g, ' ').replace(/\s+/g, ' ').trim();
  const has = (re: RegExp) => re.test(t);
  if (has(/nein zurück|rückgängig/)) return { intent: 'UNDO' };

  // Timer vor Schritt/Mengen: «Timer 10 Minuten», «stell einen Wecker auf fünf Minuten», «wie lange noch?»
  if (has(/\btimer|\bwecker|\bstoppuhr/)) {
    if (has(/stopp|aus\b|abbrechen|löschen|beenden/)) {
      // «alle Timer stopp», «Timer 2 stopp», «zweiten Timer stoppen»; ohne Nummer: der einzige Timer
      if (has(/\balle\b/)) return { intent: 'TIMER_STOP', arg: 'alle' };
      const k = t.match(new RegExp(`timer (nummer |nr )?${NUM}\\b`)) ?? t.match(new RegExp(`${NUM}n? (timer|wecker)`));
      const n = k ? num(k[k.length - 1] === 'timer' || k[k.length - 1] === 'wecker' ? k[1] : k[2]) : undefined;
      return n && Number.isInteger(n) ? { intent: 'TIMER_STOP', arg: n } : { intent: 'TIMER_STOP' };
    }
    if (has(/wie lange|wie viel zeit|noch\b.*\b(zeit|lange)/)) return { intent: 'TIMER_LEFT' };
    const m = t.match(new RegExp(`${NUM}\\s*(minute|minuten|min|stunde|stunden)\\b`));
    if (m) { const n = num(m[1]) * (m[2].startsWith('stund') ? 60 : 1); return Number.isInteger(n) && n >= 1 ? { intent: 'TIMER', arg: n } : { intent: 'UNKNOWN' }; }
    if (has(/halbe stunde/)) return { intent: 'TIMER', arg: 30 };
    return { intent: 'TIMER' }; // «Timer für diesen Schritt»
  }
  if (has(/wie lange (noch|dauert)|wie viel zeit/)) return { intent: 'TIMER_LEFT' };

  // Rezepte: nur mit dem Wort «Rezept» bzw. einem Rezepttitel (sonst kollidiert «zwei» mit «Schritt zwei»/«zwei Eier»)
  if (has(/andere rezepte|welche rezepte|rezepte (zeigen|anzeigen)|rezeptliste|rezeptauswahl|^rezepte$|anderes rezept/)) return { intent: 'RECIPES' };
  const r = t.match(new RegExp(`\\brezept (nummer |nr )?${NUM}\\b`));
  if (r) { const n = num(r[2]); return Number.isInteger(n) && n >= 1 && n <= recipes.length ? { intent: 'SELECT_RECIPE', arg: n } : { intent: 'UNKNOWN' }; }
  if (has(/\b(öffne|nimm|koche|kochen|wähle|zeig|lade|mach)\b|\brezept\b/)) {
    const id = titleIn(recipes, t);
    if (id && id !== recipe.id) return { intent: 'SELECT_RECIPE', arg: id };
  }

  const step = t.match(new RegExp(`schritt ${NUM}\\b`));
  if (step) {
    const n = num(step[1]);
    return Number.isInteger(n) && n >= 1 && n <= recipe.steps.length ? { intent: 'GOTO', arg: n } : { intent: 'UNKNOWN' };
  }
  if (has(/wie ?viele?\b/)) {
    const id = ingredientIn(recipe, t);
    if (id) return { intent: 'QUANTITY', arg: id };
    // «Wie viele Minuten noch?» ist keine Mengenfrage
    return has(/minute|sekunde|zeit|lange|schritte/) ? { intent: 'UNKNOWN' } : { intent: 'QUANTITY_AMBIGUOUS' };
  }
  // Zutatenliste: «Zutaten», «was brauche ich?», «Einkaufsliste»; schliessen: «schliessen», «Liste zu», «ausblenden»
  if (has(/\b(schliess|schließ)|ausblenden|liste (zu|weg)|zutaten (zu|weg)|mach (das |die liste )?zu\b/)) return { intent: 'CLOSE' };
  if (has(/\bzutaten|was brauche? ich|einkaufsliste/)) return { intent: 'INGREDIENTS' };
  if (has(/noch nicht/)) return { intent: 'NOT_YET' };
  if (has(/^nein\b/)) return { intent: 'NO' }; // «Nein, weiter» in einer Rückfrage = Nein
  // «Automatisch» ersetzt «führ mich» (wird oft als «für mich» erkannt); «für mich» nur allein gesagt
  if (has(/automati|führe? mich|führung|^(für|führ) mich( bitte)?$/)) return { intent: 'GUIDE_ON' };
  if (has(/(selbst|selber) steuern|manuell/)) return { intent: 'GUIDE_OFF' };
  if (has(/fortsetzen|weitermachen/)) return { intent: 'RESUME' };
  if (has(/\bweiter\b|\bnächste/)) return { intent: 'NEXT' };
  if (has(/\bzurück\b|\bvorherige/)) return { intent: 'BACK' };
  if (has(/wiederhol|nochmal|noch mal/)) return { intent: 'REPEAT' };
  if (has(/\bstopp?\b|\bpause\b|\bwarte/)) return { intent: 'PAUSE' };
  if (has(/beenden|abbrechen|aufhören/)) return { intent: 'CANCEL' };
  if (has(/\bstart|los geht|loslegen|anfangen/)) return { intent: 'START' };
  if (has(/^(ja|jawohl|genau|okay|ok)\b/)) return { intent: 'YES' };
  // Kurze Antworten: Zutat (Rückfrage «Meinst du …?») oder Rezepttitel (Rezeptauswahl) – sonst ist es Gespräch
  if (t.split(' ').length <= 3) {
    const id = ingredientIn(recipe, t);
    if (id) return { intent: 'QUANTITY', arg: id };
    const rid = titleIn(recipes, t);
    if (rid) return { intent: 'SELECT_RECIPE', arg: rid };
  }
  return { intent: 'UNKNOWN' };
}

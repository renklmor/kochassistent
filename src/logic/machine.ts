// Reine Zustandsmaschine des Kochassistenten: (state, event) => state.
// Kein React, keine Uhr: die Zeit kommt immer im Event (event.at, ms Server-Zeit).
// Das aktuelle Rezept steht im Zustand (state.recipe); nur SELECT_RECIPE/RECIPES lesen die Rezeptbibliothek.
// Spezifikation: docs/plan/system-plan.md, Abschnitt 3 (Verweise #n = Punkt in 3.7, [x] = Regel D x).
import { UNDO_MS, GUIDE_WAIT_MS, TIME_FACTOR, READ_MS_PER_CHAR, TIMER_MAX_MIN, TIMER_MAX_COUNT } from '../config.ts';
import { DEFAULT_RECIPE, catalog, getRecipe, type CatalogEntry, type Ingredient, type Recipe } from './recipe.ts';

export type { Recipe, Ingredient, CatalogEntry };
export const RECIPE = DEFAULT_RECIPE; // Standardrezept (Testaufgaben T1–T6)
export const STEP_COUNT = RECIPE.steps.length;

export type Phase = 'reading' | 'working' | 'proposing';
export type Active =
  | { kind: 'self'; step: number }
  | { kind: 'guided'; step: number; phase: Phase; until: number | null };
export type Mode =
  | { kind: 'start' }
  | Active
  | { kind: 'clarify'; question: string; options: string[]; resumeTo: Mode; since: number }
  | { kind: 'paused'; resumeTo: Active; since: number }
  | { kind: 'confirmCancel'; resumeTo: Mode; since: number }
  | { kind: 'choose'; options: CatalogEntry[]; resumeTo: Mode } // Rezeptauswahl, nur aus start/finished/cancelled
  | { kind: 'finished' }
  | { kind: 'cancelled'; lastStep: number };

export const INTENTS = [
  'START', 'NEXT', 'BACK', 'REPEAT', 'GOTO', 'QUANTITY', 'QUANTITY_AMBIGUOUS', 'PAUSE', 'RESUME',
  'GUIDE_ON', 'GUIDE_OFF', 'NOT_YET', 'UNDO', 'CANCEL', 'YES', 'NO',
  'INGREDIENTS', 'CLOSE', 'TIMER', 'TIMER_STOP', 'TIMER_LEFT', 'RECIPES', 'SELECT_RECIPE', 'UNKNOWN',
] as const;
export type Intent = (typeof INTENTS)[number];
type Arg = string | number | undefined;

// HEAR = Wizard-Klick (geht in processing), PROCESS = Ende der Verarbeitungszeit,
// INPUT = Touch/Tastatur (sofort), TICK = Uhr (Führungsmodus, Timer), RESET = Rezeptanfang.
export type MachineEvent =
  | { type: 'HEAR'; intent: Intent; arg?: Arg; at: number; delayMs: number }
  | { type: 'PROCESS'; at: number }
  | { type: 'INPUT'; intent: Intent; arg?: Arg; at: number }
  | { type: 'TICK'; at: number }
  | { type: 'RESET'; at: number };

export type Pending = { intent: Intent; arg?: Arg; word: string; since: number; until: number };
export type Feedback = { kind: 'progress' | 'ack' | 'info' | 'error' | 'hint' | 'alarm'; text: string; at: number };
export type Timer = { no: number; until: number; label: string }; // no = Nummer zum Ansprechen («Timer 2 stopp»)

export interface State {
  recipe: Recipe;
  mode: Mode;
  pending: Pending | null; // = processing(input)
  unknownStreak: number;
  feedback: Feedback | null;
  say: { text: string; at: number } | null; // Sprachausgabe = Untertitel
  quantity: { id: string; at: number } | null; // Mengen-Einblendung
  undo: { to: Mode; until: number } | null; // Rückgängig-Fenster
  list: boolean; // Zutatenliste offen
  timers: Timer[]; // Küchentimer (nach Nummer sortiert), laufen unabhängig vom Modus (auch in Pause)
}

export const HINT_TEXT = 'Ich verstehe dich gerade schlecht. Du kannst auch auf die Tasten tippen.';
const CONFIRM_TEXT = 'Kochen wirklich beenden? Sag Ja oder Nein.';

export const initialState = (recipe: Recipe = RECIPE): State => ({
  recipe, mode: { kind: 'start' }, pending: null, unknownStreak: 0, feedback: null, say: null, quantity: null, undo: null, list: false, timers: [],
});

export const ingredient = (id: string, r: Recipe = RECIPE) => r.ingredients.find((i) => i.id === id);
export const amountText = (i: Ingredient) => [i.amount === null ? '' : String(i.amount).replace('.', ','), i.unit].filter(Boolean).join(' '); // 0,5 statt 0.5

export function stepOf(m: Mode): number {
  switch (m.kind) {
    case 'self': case 'guided': return m.step;
    case 'paused': case 'confirmCancel': case 'clarify': return stepOf(m.resumeTo);
    case 'cancelled': return m.lastStep;
    default: return 0;
  }
}

export function describe(m: Mode): string {
  switch (m.kind) {
    case 'self': return `self(${m.step})`;
    case 'guided': return `guided(${m.step},${m.phase})`;
    case 'paused': return `paused(${describe(m.resumeTo)})`;
    case 'confirmCancel': return `confirmCancel(${describe(m.resumeTo)})`;
    case 'clarify': return `clarify(${m.options.join('|')};${describe(m.resumeTo)})`;
    case 'choose': return `choose(${describe(m.resumeTo)})`;
    case 'cancelled': return `cancelled(${m.lastStep})`;
    default: return m.kind;
  }
}

function label(m: Mode): string {
  switch (m.kind) {
    case 'start': return 'Rezeptübersicht';
    case 'self': return `Schritt ${m.step}`;
    case 'guided': return `Schritt ${m.step} (automatisch)`;
    case 'paused': return 'Pausiert';
    case 'confirmCancel': return 'Rückfrage Beenden';
    case 'clarify': return 'Rückfrage Menge';
    case 'choose': return 'Rezeptauswahl';
    case 'finished': return 'Fertig';
    case 'cancelled': return 'Beendet';
  }
}

export function intentWord(type: Intent, arg?: Arg, r: Recipe = RECIPE): string {
  if (type === 'GOTO') return `geh zu Schritt ${arg ?? '…'}`;
  if (type === 'QUANTITY') return `wie viel ${ingredient(String(arg), r)?.name ?? arg}?`;
  if (type === 'TIMER') return arg ? `timer ${arg} minuten` : 'timer';
  if (type === 'TIMER_STOP') return arg === 'alle' ? 'alle timer stopp' : arg ? `timer ${arg} stopp` : 'timer stopp';
  if (type === 'SELECT_RECIPE') return `rezept ${typeof arg === 'number' ? arg : getRecipe(String(arg))?.title ?? arg ?? '…'}`;
  return {
    START: 'start', NEXT: 'weiter', BACK: 'zurück', REPEAT: 'wiederholen', QUANTITY_AMBIGUOUS: 'wie viel davon?',
    PAUSE: 'pause', RESUME: 'fortsetzen', GUIDE_ON: 'automatisch', GUIDE_OFF: 'selbst steuern', NOT_YET: 'noch nicht',
    UNDO: 'nein, zurück', CANCEL: 'beenden', YES: 'ja', NO: 'nein', INGREDIENTS: 'zutaten', CLOSE: 'schliessen',
    TIMER_STOP: 'timer stopp', TIMER_LEFT: 'wie lange noch?', RECIPES: 'andere rezepte', UNKNOWN: '?',
  }[type];
}

const isActive = (m: Mode): m is Active => m.kind === 'self' || m.kind === 'guided';
const undoOpen = (s: State, t: number) => !!s.undo && t < s.undo.until;
// Rezeptwechsel nur, wenn gerade nicht gekocht wird
const canChoose = (m: Mode) => m.kind === 'start' || m.kind === 'finished' || m.kind === 'cancelled';

// «So kannst du fragen» (Plan 3.6) – auch Quelle der Beispiele in Fehlermeldungen.
export function hints(s: State, now: number): string[] {
  const m = s.mode;
  switch (m.kind) {
    case 'start': return ['start', 'automatisch', `wie viel ${s.recipe.ingredients[0].name}?`];
    case 'self': return undoOpen(s, now) ? ['nein, zurück', 'weiter', 'wiederholen'] : ['weiter', 'zurück', 'wiederholen', 'automatisch'];
    case 'guided':
      if (m.phase === 'proposing') return ['ja', 'noch nicht', 'selbst steuern'];
      return undoOpen(s, now) ? ['nein, zurück', 'weiter', 'wiederholen', 'selbst steuern'] : ['weiter', 'wiederholen', 'pause', 'selbst steuern'];
    case 'clarify': return [...m.options.map((id) => ingredient(id, s.recipe)!.name), 'nein'];
    case 'choose': return [...m.options.slice(0, 2).map((_, i) => `Rezept ${i + 1}`), 'zurück'];
    case 'paused': return ['fortsetzen', 'wiederholen', 'wie viel …?', 'beenden'];
    case 'confirmCancel': return ['ja', 'nein', 'wiederholen'];
    case 'finished': return ['start', 'wie viel …?', 'wie viel davon?'];
    case 'cancelled': return ['start', 'fortsetzen', 'wie viel …?'];
  }
}
const examples = (s: State, now: number) => { const [a, b] = hints(s, now); return b ? `«${a}» oder «${b}»` : `«${a}»`; };

export const stepSpeech = (n: number, r: Recipe = RECIPE) => `Schritt ${n}. ${r.steps[n - 1].text}`;

const reading = (r: Recipe, n: number, now: number): Active =>
  ({ kind: 'guided', step: n, phase: 'reading', until: now + stepSpeech(n, r).length * READ_MS_PER_CHAR });

// Selbststeuerung auf denselben Schritt: Modus bleibt (lässt ein offenes Rückgängig-Fenster offen).
const goTo = (r: Recipe, m: Active, n: number, now: number): Active =>
  m.kind === 'self' ? (m.step === n ? m : { kind: 'self', step: n }) : reading(r, n, now);

// Rückkehr aus paused/confirmCancel/clarify: eingefrorene Führungsmodus-Uhr um die Dauer verschieben [h].
const resume = (m: Mode, since: number, now: number): Mode =>
  m.kind === 'guided' && m.until !== null ? { ...m, until: m.until + (now - since) } : m;

const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} und ${items[items.length - 1]}` : items[0] ?? '');

function clarifyFor(r: Recipe, m: Mode, now: number): Mode {
  // Schrittbezug nur, solange gekocht wird; start/finished/cancelled → clarifyFallback (C9)
  const n = isActive(m) || m.kind === 'paused' ? stepOf(m) : 0;
  const own = n ? r.steps[n - 1].ingredients : [];
  const options = own.length >= 2 ? own : r.clarifyFallback;
  const names = options.map((id) => ingredient(id, r)!.name);
  const question = `Meinst du ${names.slice(0, -1).join(', ')} oder ${names[names.length - 1]}?`;
  return { kind: 'clarify', question, options, resumeTo: m, since: now };
}

const quantitySay = (r: Recipe, id: string) => {
  const i = ingredient(id, r)!;
  return i.amount === null ? `${i.name}: ${i.unit || 'nach Belieben'}.` : `Für ${i.name} brauchst du ${amountText(i)}.`;
};
const chooseQuestion = (o: CatalogEntry[]) => `Welches Rezept? ${o.slice(0, 9).map((e, i) => `${i + 1}: ${e.title}`).join('. ')}.`;
const overview = (r: Recipe) => `${r.title}: ${r.steps.length} Schritte, für ${r.servings} Personen. Sag «Start», wenn du bereit bist.`;

// Timer ohne Minutenangabe = Dauer des aktuellen Schritts (wie der Führungsmodus mit TIME_FACTOR verkürzt)
export const stepTimerMs = (r: Recipe, n: number) => Math.max(1000, r.steps[n - 1].durationSec * 1000 * TIME_FACTOR);
export function durationWords(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(sec / 60), rest = sec % 60;
  const m = min === 1 ? '1 Minute' : `${min} Minuten`, s = rest === 1 ? '1 Sekunde' : `${rest} Sekunden`;
  return min && rest ? `${m} ${s}` : min ? m : s;
}

// Ergebnis eines erkannten Intents: neuer Modus (+ Ausgabe, Nebenwirkungen auf Liste/Timer/Rezept),
// Ablehnung mit Erklärung (Regel m) oder Wiederholung der offenen Rückfrage.
type Result =
  | { mode: Mode; say: string | null; quantity?: string; list?: boolean; timers?: Timer[]; recipe?: Recipe }
  | { reject: string } | { ask: string };

function transition(s: State, type: Intent, arg: Arg, now: number, clickAt: number): Result {
  const m = s.mode;
  const R = s.recipe;
  const N = R.steps.length;
  const no = (problem: string): Result => ({ reject: `${problem} Sag zum Beispiel ${examples(s, now)}.` });

  // Rückfragen: nur die angebotenen Antworten, sonst Frage wiederholen.
  if (m.kind === 'confirmCancel') {
    if (type === 'YES') {
      const n = stepOf(m.resumeTo) || 1;
      return { mode: { kind: 'cancelled', lastStep: n }, say: `Kochen beendet. Sag «Start», um bei Schritt ${n} wieder einzusteigen.` };
    }
    if (type === 'NO') return { mode: resume(m.resumeTo, m.since, now), say: 'Okay, es geht weiter.' };
    return { ask: CONFIRM_TEXT };
  }
  if (m.kind === 'clarify') {
    if (type === 'QUANTITY' && m.options.includes(String(arg)))
      return { mode: resume(m.resumeTo, m.since, now), say: quantitySay(R, String(arg)), quantity: String(arg) };
    if (type === 'NO' || type === 'CANCEL') return { mode: resume(m.resumeTo, m.since, now), say: 'Okay.' };
    return { ask: m.question };
  }
  if (m.kind === 'choose') {
    if (type === 'SELECT_RECIPE') {
      const id = typeof arg === 'number' ? m.options[arg - 1]?.id : String(arg);
      const r = id ? getRecipe(id) : undefined;
      if (r) return { mode: { kind: 'start' }, say: overview(r), recipe: r };
    }
    if (type === 'NO' || type === 'BACK' || type === 'CANCEL' || type === 'CLOSE') return { mode: m.resumeTo, say: 'Okay.' };
    return { ask: chooseQuestion(m.options) };
  }

  switch (type) {
    case 'START':
      if (m.kind === 'start' || m.kind === 'finished') return { mode: { kind: 'self', step: 1 }, say: stepSpeech(1, R) };
      if (m.kind === 'cancelled') return { mode: { kind: 'self', step: m.lastStep }, say: stepSpeech(m.lastStep, R) };
      return no('Wir kochen schon.');

    case 'YES':
      if (m.kind === 'guided' && m.phase === 'proposing') return transition(s, 'NEXT', arg, now, clickAt);
      return no('Gerade gibt es nichts zu bestätigen.');

    case 'NEXT':
      if (m.kind === 'paused') return transition(s, 'RESUME', arg, now, clickAt);
      if (m.kind === 'start') return transition(s, 'START', arg, now, clickAt);
      if (!isActive(m)) return no(m.kind === 'cancelled' ? 'Das Kochen wurde beendet.' : 'Das Rezept ist schon zu Ende.');
      if (m.step >= N) return { mode: { kind: 'finished' }, say: `Geschafft! ${R.title} ist fertig. En Guete!` };
      return { mode: goTo(R, m, m.step + 1, now), say: stepSpeech(m.step + 1, R) };

    case 'BACK':
      if (!isActive(m)) return no(m.kind === 'paused' ? 'Gerade ist pausiert.' : 'Gerade gibt es keinen Schritt.');
      if (m.step <= 1) return no('Du bist schon bei Schritt 1.');
      return { mode: goTo(R, m, m.step - 1, now), say: stepSpeech(m.step - 1, R) };

    case 'REPEAT':
      if (isActive(m) || m.kind === 'paused') return { mode: m, say: stepSpeech(stepOf(m), R) };
      return no('Gerade gibt es keinen Schritt zum Wiederholen.');

    case 'GOTO': {
      const n = Number(arg);
      if (!Number.isInteger(n) || n < 1 || n > N) return no(`Diesen Schritt gibt es nicht, das Rezept hat ${N} Schritte.`);
      if (!isActive(m)) return no(m.kind === 'paused' ? 'Gerade ist pausiert.' : 'Gerade gibt es keinen Schritt.');
      return { mode: goTo(R, m, n, now), say: stepSpeech(n, R) };
    }

    case 'QUANTITY': {
      const ing = ingredient(String(arg), R);
      if (!ing) return no('Diese Zutat kommt im Rezept nicht vor.');
      return { mode: m, say: quantitySay(R, ing.id), quantity: ing.id };
    }

    case 'QUANTITY_AMBIGUOUS': {
      const c = clarifyFor(R, m, now);
      return { mode: c, say: (c as { question: string }).question };
    }

    case 'INGREDIENTS': {
      // Gesprochen: die Zutaten des Schritts (kurz); angezeigt: die ganze Liste
      const n = stepOf(m);
      const own = n && m.kind !== 'finished' && m.kind !== 'cancelled' ? R.steps[n - 1].ingredients : [];
      const items = (own.length ? own : R.ingredients.map((i) => i.id)).map((id) => { const i = ingredient(id, R)!; return `${amountText(i)} ${i.name}`.trim(); });
      return { mode: m, say: own.length ? `Für Schritt ${n} brauchst du ${list(items)}.` : `Du brauchst ${list(items)}.`, list: true };
    }

    case 'CLOSE':
      if (s.list) return { mode: m, say: null, list: false };
      return no('Gerade ist nichts offen.');

    case 'TIMER': {
      const min = Number(arg);
      if (arg !== undefined && !(Number.isInteger(min) && min >= 1 && min <= TIMER_MAX_MIN)) return no(`Timer gehen von 1 bis ${TIMER_MAX_MIN} Minuten.`);
      const n = stepOf(m);
      if (arg === undefined && !(isActive(m) || m.kind === 'paused')) return { reject: 'Wie lange? Sag zum Beispiel «Timer 10 Minuten».' };
      const ms = arg !== undefined ? min * 60_000 : stepTimerMs(R, n);
      const label = arg !== undefined ? `von ${durationWords(ms)}` : `für Schritt ${n}`;
      // Gleicher Timer nochmals (z. B. zweimal «Timer» im selben Schritt): neu starten statt doppelt
      const same = s.timers.find((t) => t.label === label);
      if (!same && s.timers.length >= TIMER_MAX_COUNT) return { reject: `Es laufen schon ${TIMER_MAX_COUNT} Timer. Sag zum Beispiel «Timer 1 stopp».` };
      let no_ = same?.no ?? 1;
      while (!same && s.timers.some((t) => t.no === no_)) no_++;
      const timers = [...s.timers.filter((t) => t !== same), { no: no_, until: now + ms, label }].sort((a, b) => a.no - b.no);
      return { mode: m, say: `Timer ${no_} ${same ? 'neu gestartet' : 'gestellt'}: ${durationWords(ms)}.`, timers };
    }

    case 'TIMER_STOP': {
      if (!s.timers.length) return no('Es läuft kein Timer.');
      if (arg === 'alle') return { mode: m, say: s.timers.length > 1 ? 'Alle Timer gestoppt.' : `Timer ${s.timers[0].no} gestoppt.`, timers: [] };
      if (arg === undefined && s.timers.length > 1)
        return { reject: `Welcher Timer? Sag zum Beispiel «Timer ${s.timers[0].no} stopp» oder «alle Timer stopp».` };
      const t = arg === undefined ? s.timers[0] : s.timers.find((x) => x.no === Number(arg));
      if (!t) return no(`Timer ${arg} gibt es nicht.`);
      return { mode: m, say: `Timer ${t.no} gestoppt.`, timers: s.timers.filter((x) => x !== t) };
    }

    case 'TIMER_LEFT':
      if (s.timers.length) return { mode: m, say: s.timers.map((t) => `Timer ${t.no} ${t.label}: noch ${durationWords(t.until - now)}.`).join(' ') };
      return no('Es läuft kein Timer.');

    case 'RECIPES': {
      if (!canChoose(m)) return { reject: 'Zuerst das Kochen beenden – sag «beenden».' };
      const options = catalog();
      if (options.length < 2) return no('Es gibt nur dieses eine Rezept.');
      return { mode: { kind: 'choose', options, resumeTo: m }, say: chooseQuestion(options) };
    }

    case 'SELECT_RECIPE': {
      if (!canChoose(m)) return { reject: 'Zuerst das Kochen beenden – sag «beenden».' };
      const id = typeof arg === 'number' ? catalog()[arg - 1]?.id : String(arg);
      const r = id ? getRecipe(id) : undefined;
      if (!r) return no('Dieses Rezept gibt es nicht.');
      return { mode: { kind: 'start' }, say: overview(r), recipe: r };
    }

    case 'PAUSE':
      if (isActive(m)) return { mode: { kind: 'paused', resumeTo: m, since: now }, say: 'Pausiert. Sag «Fortsetzen», wenn du weitermachen willst.' };
      return no(m.kind === 'paused' ? 'Es ist schon pausiert.' : 'Gerade läuft nichts, das man pausieren könnte.');

    case 'RESUME':
      if (m.kind === 'paused') return { mode: resume(m.resumeTo, m.since, now), say: `Weiter bei Schritt ${m.resumeTo.step}.` };
      if (m.kind === 'cancelled') return transition(s, 'START', arg, now, clickAt);
      return no(isActive(m) ? 'Es läuft schon.' : 'Gerade ist nichts pausiert.');

    case 'GUIDE_ON':
      if (m.kind === 'guided') return no('Der automatische Modus ist schon aktiv.');
      if (m.kind === 'paused') return no('Zuerst fortsetzen.');
      if (m.kind === 'self' || m.kind === 'start') {
        const n = m.kind === 'self' ? m.step : 1;
        return { mode: reading(R, n, now), say: `Automatisch: Ich führe dich. ${stepSpeech(n, R)}` };
      }
      return no('Gerade nicht möglich.');

    case 'GUIDE_OFF':
      if (m.kind === 'guided') return { mode: { kind: 'self', step: m.step }, say: 'Du steuerst selbst. Sag «weiter», wenn du bereit bist.' };
      if (m.kind === 'paused') return no('Zuerst fortsetzen.');
      return no(m.kind === 'self' ? 'Du steuerst schon selbst.' : 'Gerade nicht möglich.');

    case 'NOT_YET':
      if (m.kind === 'guided' && m.phase === 'proposing')
        return { mode: { ...m, phase: 'working', until: now + GUIDE_WAIT_MS }, say: 'Okay, ich frage später nochmal.' };
      return no('Gerade frage ich nichts.');

    case 'NO':
      if (m.kind === 'guided' && m.phase === 'proposing') return transition(s, 'NOT_YET', arg, now, clickAt);
      if ((isActive(m) || m.kind === 'finished') && undoOpen(s, clickAt)) return transition(s, 'UNDO', arg, now, clickAt);
      return no('Gerade gibt es nichts zu verneinen.');

    case 'UNDO': {
      // Gültigkeit am Klickzeitpunkt (#14); Führungsmodus beginnt den Schritt neu (#13).
      if (!(isActive(m) || m.kind === 'finished') || !undoOpen(s, clickAt)) return no('Es gibt nichts rückgängig zu machen.');
      const to = s.undo!.to;
      const back = to.kind === 'guided' ? reading(R, to.step, now) : to;
      return { mode: back, say: `Rückgängig. ${stepOf(back) ? stepSpeech(stepOf(back), R) : ''}`.trim() };
    }

    case 'CANCEL':
      if (isActive(m) || m.kind === 'paused') return { mode: { kind: 'confirmCancel', resumeTo: m, since: now }, say: CONFIRM_TEXT };
      return no('Gerade läuft nichts, das man beenden könnte.');

    case 'UNKNOWN':
      throw new Error('UNKNOWN wird in apply behandelt');
  }
}

function apply(s: State, type: Intent, arg: Arg, now: number, voice: boolean, clickAt: number): State {
  if (type === 'UNKNOWN') {
    // Unklare Eingaben ändern den Zustand nie – nur Zähler und Rückmeldung.
    const streak = s.unknownStreak + 1;
    const text = streak >= 2 ? HINT_TEXT : `Das habe ich nicht verstanden. Sag zum Beispiel ${examples(s, now)} – oder tippe unten.`;
    const m = s.mode;
    const question = m.kind === 'confirmCancel' ? ` ${CONFIRM_TEXT}` : m.kind === 'clarify' ? ` ${m.question}` : m.kind === 'choose' ? ` ${chooseQuestion(m.options)}` : '';
    return { ...s, unknownStreak: streak, feedback: { kind: streak >= 2 ? 'hint' : 'error', text, at: now }, say: { text: text + question, at: now } };
  }

  const r = transition(s, type, arg, now, clickAt);
  const word = intentWord(type, arg, s.recipe);
  if ('reject' in r || 'ask' in r) {
    const text = 'reject' in r ? r.reject : `Bitte antworte: ${r.ask}`;
    return { ...s, unknownStreak: 0, feedback: { kind: 'info', text: `Verstanden: «${word}» – ${text}`, at: now }, say: { text: 'reject' in r ? r.reject : r.ask, at: now } };
  }

  if (r.recipe) {
    // Neues Rezept: alles Rezeptbezogene zurücksetzen (Timer, Liste, Menge, Rückgängig)
    return { ...initialState(r.recipe), feedback: { kind: 'ack', text: `Verstanden: «${word}» → ${r.recipe.title}`, at: now }, say: r.say ? { text: r.say, at: now } : null };
  }
  const changed = r.mode !== s.mode;
  // Schrittwechsel = aus self/guided in andere Schrittnummer oder nach finished (Plan 3.4).
  const stepChanged = isActive(s.mode) && (r.mode.kind === 'finished' || (isActive(r.mode) && r.mode.step !== s.mode.step));
  return {
    recipe: s.recipe,
    mode: r.mode,
    pending: s.pending,
    unknownStreak: 0,
    feedback: { kind: 'ack', text: `Verstanden: «${word}» → ${label(r.mode)}`, at: now },
    say: r.say ? { text: r.say, at: now } : s.say,
    quantity: r.quantity ? { id: r.quantity, at: now } : changed ? null : s.quantity,
    undo: voice && stepChanged && type !== 'UNDO' && type !== 'NO'
      ? { to: s.mode, until: now + UNDO_MS }
      : changed ? null : s.undo,
    list: r.list ?? (changed ? false : s.list),
    timers: r.timers ?? s.timers,
  };
}

function tick(s: State, now: number): State {
  let out = s;
  const m = s.mode;
  // Führungsmodus: Phasenwechsel lassen das Rückgängig-Fenster offen (#12).
  if (m.kind === 'guided' && m.until !== null && now >= m.until) {
    if (m.phase === 'reading') {
      const ms = s.recipe.steps[m.step - 1].durationSec * 1000 * TIME_FACTOR;
      out = { ...s, mode: { ...m, phase: 'working', until: now + ms } };
    } else {
      // working → proposing: das System fragt nur, es schaltet nie selbst weiter.
      const text = m.step >= s.recipe.steps.length ? 'Bist du mit dem letzten Schritt fertig?' : `Bereit für Schritt ${m.step + 1}?`;
      out = { ...s, mode: { ...m, phase: 'proposing', until: null }, say: { text, at: now } };
    }
  }
  // Timer abgelaufen: Alarm (gesprochen + sichtbar), Modus bleibt; mehrere gleichzeitig in einer Meldung
  const due = out.timers.filter((t) => now >= t.until);
  if (due.length) {
    const text = due.map((t) => `Der Timer ${t.no} ${t.label} ist abgelaufen!`).join(' ');
    out = { ...out, timers: out.timers.filter((t) => now < t.until), say: { text, at: now }, feedback: { kind: 'alarm', text: `⏰ ${text}`, at: now } };
  }
  return out;
}

// Nächster Zeitpunkt, zu dem TICK etwas bewirkt (für den Server-Timer)
export function nextTick(s: State): number | null {
  const t = [s.mode.kind === 'guided' ? s.mode.until : null, ...s.timers.map((x) => x.until)].filter((x): x is number => x !== null);
  return t.length ? Math.min(...t) : null;
}

export function reduce(s: State, e: MachineEvent): State {
  switch (e.type) {
    case 'RESET': return initialState(s.recipe);
    case 'TICK': return tick(s, e.at);
    case 'HEAR': {
      if (s.pending) return s; // zweite Wizard-Eingabe während processing: ignoriert (Server loggt «dropped»)
      const word = intentWord(e.intent, e.arg, s.recipe);
      const text = e.intent === 'UNKNOWN' ? 'verarbeite …' : `Gehört: «${word}» – verarbeite …`;
      return { ...s, pending: { intent: e.intent, arg: e.arg, word, since: e.at, until: e.at + e.delayMs }, feedback: { kind: 'progress', text, at: e.at } };
    }
    case 'PROCESS': {
      if (!s.pending) return s;
      const p = s.pending;
      return apply({ ...s, pending: null }, p.intent, p.arg, e.at, true, p.since);
    }
    case 'INPUT':
      // Touch/Tastatur wirkt sofort und verwirft eine wartende Wizard-Eingabe (Server loggt «discarded»).
      return apply({ ...s, pending: null }, e.intent, e.arg, e.at, false, e.at);
  }
}

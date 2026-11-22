// Reine Zustandsmaschine des Kochassistenten: (state, event) => state.
// Kein React, keine Uhr: die Zeit kommt immer im Event (event.at, ms).
import recipe from '../data/recipe.json' with { type: 'json' };
import { UNDO_MS, GUIDE_WAIT_MS, TIME_FACTOR, READ_MS_PER_CHAR } from '../config.ts';

export const RECIPE = recipe;
export const STEP_COUNT = recipe.steps.length;

export type Phase = 'reading' | 'working' | 'proposing';
export type Active =
  | { kind: 'self'; step: number }
  | { kind: 'guided'; step: number; phase: Phase; until: number | null };
export type Mode =
  | { kind: 'start' }
  | Active
  | { kind: 'paused'; resumeTo: Active; since: number }
  | { kind: 'confirmCancel'; resumeTo: Mode; since: number }
  | { kind: 'finished' }
  | { kind: 'cancelled'; lastStep: number };

export const INTENTS = [
  'START', 'NEXT', 'BACK', 'REPEAT', 'GOTO', 'QUANTITY', 'PAUSE', 'RESUME',
  'GUIDE_ON', 'GUIDE_OFF', 'NOT_YET', 'CANCEL', 'YES', 'NO', 'UNDO', 'UNKNOWN',
] as const;
export type Intent = (typeof INTENTS)[number];

// voice: Eingabe kam per Sprache (öffnet das Rückgängig-Fenster nach Schrittwechsel)
export type IntentEvent = { type: Intent; at: number; arg?: string | number; voice?: boolean };
export type MachineEvent = IntentEvent | { type: 'TICK' | 'RESET'; at: number };

export type Feedback = { kind: 'ack' | 'info' | 'error' | 'hint'; text: string; at: number };

export interface State {
  mode: Mode;
  unknownStreak: number;
  feedback: Feedback | null;
  say: { text: string; at: number } | null; // Sprachausgabe + Untertitel
  quantity: { id: string; at: number } | null; // Mengen-Einblendung
  undo: { to: Mode; until: number } | null;
}

export const HINT_TEXT = 'Ich verstehe dich gerade schlecht. Du kannst auch auf die Tasten tippen.';
const CONFIRM_TEXT = 'Kochen wirklich beenden? Sag Ja oder Nein.';

export const initialState = (): State => ({
  mode: { kind: 'start' }, unknownStreak: 0, feedback: null, say: null, quantity: null, undo: null,
});

export const ingredient = (id: string) => recipe.ingredients.find((i) => i.id === id);

export function stepOf(m: Mode): number {
  switch (m.kind) {
    case 'self': case 'guided': return m.step;
    case 'paused': case 'confirmCancel': return stepOf(m.resumeTo);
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
    case 'cancelled': return `cancelled(${m.lastStep})`;
    default: return m.kind;
  }
}

function label(m: Mode): string {
  switch (m.kind) {
    case 'start': return 'Rezeptübersicht';
    case 'self': return `Schritt ${m.step}`;
    case 'guided': return `Schritt ${m.step} (Führungsmodus)`;
    case 'paused': return 'Pausiert';
    case 'confirmCancel': return 'Rückfrage Beenden';
    case 'finished': return 'Fertig';
    case 'cancelled': return 'Beendet';
  }
}

export function intentWord(type: Intent, arg?: string | number): string {
  if (type === 'GOTO') return `geh zu Schritt ${arg}`;
  if (type === 'QUANTITY') return `wie viel ${ingredient(String(arg))?.name ?? arg}?`;
  return {
    START: 'start', NEXT: 'weiter', BACK: 'zurück', REPEAT: 'wiederholen', PAUSE: 'pause',
    RESUME: 'fortsetzen', GUIDE_ON: 'führ mich', GUIDE_OFF: 'selbst steuern', NOT_YET: 'noch nicht',
    CANCEL: 'beenden', YES: 'ja', NO: 'nein', UNDO: 'nein, zurück', UNKNOWN: '?',
  }[type];
}

export const stepSpeech = (n: number) => `Schritt ${n}. ${recipe.steps[n - 1].text}`;

const reading = (n: number, now: number): Active =>
  ({ kind: 'guided', step: n, phase: 'reading', until: now + stepSpeech(n).length * READ_MS_PER_CHAR });

const goTo = (m: Active, n: number, now: number): Active =>
  m.kind === 'self' ? { kind: 'self', step: n } : reading(n, now);

// Laufende Führungsmodus-Uhr um die Pausen-/Rückfragezeit verschieben, damit nichts verloren geht.
const shift = (m: Mode, ms: number): Mode =>
  m.kind === 'guided' && m.until !== null ? { ...m, until: m.until + ms } : m;

const isActive = (m: Mode): m is Active => m.kind === 'self' || m.kind === 'guided';

type Result = { mode: Mode; say: string | null; quantity?: string } | { reject: string };

function transition(s: State, e: IntentEvent): Result {
  const m = s.mode;
  const now = e.at;

  // In der Rückfrage zählt nur Ja/Nein, alles andere wiederholt die Frage.
  if (m.kind === 'confirmCancel') {
    if (e.type === 'YES') {
      const n = stepOf(m.resumeTo) || 1;
      return { mode: { kind: 'cancelled', lastStep: n }, say: `Kochen beendet. Sag «Start», um bei Schritt ${n} wieder einzusteigen.` };
    }
    if (e.type === 'NO' || e.type === 'UNDO') return { mode: shift(m.resumeTo, now - m.since), say: 'Okay, es geht weiter.' };
    return { reject: CONFIRM_TEXT };
  }

  switch (e.type) {
    case 'START':
      if (m.kind === 'start' || m.kind === 'finished') return { mode: { kind: 'self', step: 1 }, say: stepSpeech(1) };
      if (m.kind === 'cancelled') return { mode: { kind: 'self', step: m.lastStep }, say: stepSpeech(m.lastStep) };
      return { reject: 'Wir kochen schon.' };

    case 'YES':
      if (m.kind === 'guided' && m.phase === 'proposing') return transition(s, { ...e, type: 'NEXT' });
      return { reject: 'Gerade gibt es nichts zu bestätigen.' };

    case 'NEXT':
      if (m.kind === 'paused') return transition(s, { ...e, type: 'RESUME' });
      if (m.kind === 'start') return transition(s, { ...e, type: 'START' });
      if (!isActive(m)) return { reject: 'Das Rezept ist schon zu Ende.' };
      if (m.step >= STEP_COUNT) return { mode: { kind: 'finished' }, say: `Geschafft! Das ${recipe.title} ist fertig. En Guete!` };
      return { mode: goTo(m, m.step + 1, now), say: stepSpeech(m.step + 1) };

    case 'BACK':
      if (!isActive(m)) return { reject: m.kind === 'paused' ? 'Pausiert. Sag «Fortsetzen».' : 'Gerade nicht möglich.' };
      if (m.step <= 1) return { reject: 'Du bist schon bei Schritt 1.' };
      return { mode: goTo(m, m.step - 1, now), say: stepSpeech(m.step - 1) };

    case 'REPEAT':
      if (!isActive(m)) return { reject: 'Gerade gibt es keinen Schritt zum Wiederholen.' };
      return { mode: m, say: stepSpeech(m.step) };

    case 'GOTO': {
      const n = Number(e.arg);
      if (!Number.isInteger(n) || n < 1 || n > STEP_COUNT) return { reject: `Schritt ${e.arg} gibt es nicht. Das Rezept hat ${STEP_COUNT} Schritte.` };
      if (!isActive(m)) return { reject: 'Gerade nicht möglich.' };
      return { mode: goTo(m, n, now), say: stepSpeech(n) };
    }

    case 'QUANTITY': {
      const ing = ingredient(String(e.arg));
      if (!ing) return { reject: 'Diese Zutat kommt im Rezept nicht vor.' };
      return { mode: m, say: `Für ${ing.name} brauchst du ${ing.amount} ${ing.unit}.`, quantity: ing.id };
    }

    case 'PAUSE':
      if (isActive(m)) return { mode: { kind: 'paused', resumeTo: m, since: now }, say: 'Pausiert. Sag «Fortsetzen», wenn du weitermachen willst.' };
      return { reject: m.kind === 'paused' ? 'Ist schon pausiert.' : 'Gerade nicht möglich.' };

    case 'RESUME':
      if (m.kind === 'paused') return { mode: shift(m.resumeTo, now - m.since), say: `Weiter bei Schritt ${m.resumeTo.step}.` };
      if (m.kind === 'cancelled') return transition(s, { ...e, type: 'START' });
      return { reject: 'Läuft schon.' };

    case 'GUIDE_ON':
      if (m.kind === 'guided') return { reject: 'Der Führungsmodus ist schon aktiv.' };
      if (m.kind === 'self' || m.kind === 'start') {
        const n = m.kind === 'self' ? m.step : 1;
        return { mode: reading(n, now), say: `Führungsmodus aktiv. ${stepSpeech(n)}` };
      }
      return { reject: 'Gerade nicht möglich.' };

    case 'GUIDE_OFF':
      if (m.kind === 'guided') return { mode: { kind: 'self', step: m.step }, say: 'Du steuerst selbst. Sag «weiter», wenn du bereit bist.' };
      return { reject: m.kind === 'self' ? 'Du steuerst schon selbst.' : 'Gerade nicht möglich.' };

    case 'NOT_YET':
      if (m.kind === 'guided' && m.phase === 'proposing')
        return { mode: { ...m, phase: 'working', until: now + GUIDE_WAIT_MS }, say: 'Okay, ich frage später nochmal.' };
      return { reject: 'Gerade frage ich nichts.' };

    case 'NO':
      if (m.kind === 'guided' && m.phase === 'proposing') return transition(s, { ...e, type: 'NOT_YET' });
      if (s.undo && now < s.undo.until) return transition(s, { ...e, type: 'UNDO' });
      return { reject: 'Gerade gibt es nichts zu verneinen.' };

    case 'UNDO':
      if (s.undo && now < s.undo.until) return { mode: s.undo.to, say: `Rückgängig. ${stepOf(s.undo.to) ? stepSpeech(stepOf(s.undo.to)) : ''}`.trim() };
      return { reject: 'Es gibt nichts rückgängig zu machen.' };

    case 'CANCEL':
      if (isActive(m) || m.kind === 'paused') return { mode: { kind: 'confirmCancel', resumeTo: m, since: now }, say: CONFIRM_TEXT };
      return { reject: 'Gerade läuft nichts, das man beenden könnte.' };

    case 'UNKNOWN':
      throw new Error('UNKNOWN wird in reduce behandelt');
  }
}

function tick(s: State, now: number): State {
  const m = s.mode;
  if (m.kind !== 'guided' || m.until === null || now < m.until) return s;
  if (m.phase === 'reading') {
    const ms = recipe.steps[m.step - 1].durationSec * 1000 * TIME_FACTOR;
    return { ...s, mode: { ...m, phase: 'working', until: now + ms } };
  }
  // working → proposing: das System fragt nur, es schaltet nie selbst weiter.
  const text = m.step >= STEP_COUNT ? 'Bist du mit dem letzten Schritt fertig?' : `Bereit für Schritt ${m.step + 1}?`;
  return { ...s, mode: { ...m, phase: 'proposing', until: null }, say: { text, at: now } };
}

export function reduce(s: State, ev: MachineEvent): State {
  const now = ev.at;
  if (ev.type === 'RESET') return initialState();
  if (ev.type === 'TICK') return tick(s, now);
  const e = ev as IntentEvent;

  if (e.type === 'UNKNOWN') {
    // Unklare Eingaben ändern den Zustand nie – nur Zähler und Rückmeldung.
    const streak = s.unknownStreak + 1;
    const text = streak >= 2 ? HINT_TEXT : 'Nicht verstanden.';
    const extra = s.mode.kind === 'confirmCancel' ? ` ${CONFIRM_TEXT}` : '';
    return { ...s, unknownStreak: streak, feedback: { kind: streak >= 2 ? 'hint' : 'error', text, at: now }, say: { text: text + extra, at: now } };
  }

  const r = transition(s, e);
  const word = intentWord(e.type, e.arg);
  if ('reject' in r) {
    return { ...s, unknownStreak: 0, feedback: { kind: 'info', text: `Verstanden: «${word}» – ${r.reject}`, at: now }, say: { text: r.reject, at: now } };
  }

  const changed = r.mode !== s.mode;
  const stepChanged = isActive(s.mode) && (stepOf(r.mode) !== s.mode.step || r.mode.kind === 'finished');
  return {
    mode: r.mode,
    unknownStreak: 0,
    feedback: { kind: 'ack', text: `Verstanden: «${word}» → ${label(r.mode)}`, at: now },
    say: r.say ? { text: r.say, at: now } : s.say,
    quantity: r.quantity ? { id: r.quantity, at: now } : changed ? null : s.quantity,
    undo: e.voice && stepChanged && e.type !== 'UNDO'
      ? { to: s.mode, until: now + UNDO_MS }
      : changed ? null : s.undo,
  };
}

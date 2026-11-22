// Reine Zustandsmaschine des Kochassistenten: (state, event) => state.
// Kein React, keine Uhr: die Zeit kommt immer im Event (event.at, ms Server-Zeit).
// Spezifikation: docs/plan/system-plan.md, Abschnitt 3 (Verweise #n = Punkt in 3.7, [x] = Regel D x).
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
  | { kind: 'clarify'; question: string; options: string[]; resumeTo: Mode; since: number }
  | { kind: 'paused'; resumeTo: Active; since: number }
  | { kind: 'confirmCancel'; resumeTo: Mode; since: number }
  | { kind: 'finished' }
  | { kind: 'cancelled'; lastStep: number };

export const INTENTS = [
  'START', 'NEXT', 'BACK', 'REPEAT', 'GOTO', 'QUANTITY', 'QUANTITY_AMBIGUOUS', 'PAUSE', 'RESUME',
  'GUIDE_ON', 'GUIDE_OFF', 'NOT_YET', 'UNDO', 'CANCEL', 'YES', 'NO', 'UNKNOWN',
] as const;
export type Intent = (typeof INTENTS)[number];
type Arg = string | number | undefined;

// HEAR = Wizard-Klick (geht in processing), PROCESS = Ende der Verarbeitungszeit,
// INPUT = Touch/Tastatur (sofort), TICK = Führungsmodus-Uhr, RESET = Rezeptanfang.
export type MachineEvent =
  | { type: 'HEAR'; intent: Intent; arg?: Arg; at: number; delayMs: number }
  | { type: 'PROCESS'; at: number }
  | { type: 'INPUT'; intent: Intent; arg?: Arg; at: number }
  | { type: 'TICK'; at: number }
  | { type: 'RESET'; at: number };

export type Pending = { intent: Intent; arg?: Arg; word: string; since: number; until: number };
export type Feedback = { kind: 'progress' | 'ack' | 'info' | 'error' | 'hint'; text: string; at: number };

export interface State {
  mode: Mode;
  pending: Pending | null; // = processing(input)
  unknownStreak: number;
  feedback: Feedback | null;
  say: { text: string; at: number } | null; // Sprachausgabe = Untertitel
  quantity: { id: string; at: number } | null; // Mengen-Einblendung
  undo: { to: Mode; until: number } | null; // Rückgängig-Fenster
}

export const HINT_TEXT = 'Ich verstehe dich gerade schlecht. Du kannst auch auf die Tasten tippen.';
const CONFIRM_TEXT = 'Kochen wirklich beenden? Sag Ja oder Nein.';

export const initialState = (): State => ({
  mode: { kind: 'start' }, pending: null, unknownStreak: 0, feedback: null, say: null, quantity: null, undo: null,
});

export const ingredient = (id: string) => recipe.ingredients.find((i) => i.id === id);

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
    case 'clarify': return 'Rückfrage Menge';
    case 'finished': return 'Fertig';
    case 'cancelled': return 'Beendet';
  }
}

export function intentWord(type: Intent, arg?: Arg): string {
  if (type === 'GOTO') return `geh zu Schritt ${arg ?? '…'}`;
  if (type === 'QUANTITY') return `wie viel ${ingredient(String(arg))?.name ?? arg}?`;
  return {
    START: 'start', NEXT: 'weiter', BACK: 'zurück', REPEAT: 'wiederholen', QUANTITY_AMBIGUOUS: 'wie viel davon?',
    PAUSE: 'pause', RESUME: 'fortsetzen', GUIDE_ON: 'führ mich', GUIDE_OFF: 'selbst steuern', NOT_YET: 'noch nicht',
    UNDO: 'nein, zurück', CANCEL: 'beenden', YES: 'ja', NO: 'nein', UNKNOWN: '?',
  }[type];
}

const isActive = (m: Mode): m is Active => m.kind === 'self' || m.kind === 'guided';
const undoOpen = (s: State, t: number) => !!s.undo && t < s.undo.until;

// «So kannst du fragen» (Plan 3.6) – auch Quelle der Beispiele in Fehlermeldungen.
export function hints(s: State, now: number): string[] {
  const m = s.mode;
  switch (m.kind) {
    case 'start': return ['start', 'führ mich', 'wie viel Kokosmilch?'];
    case 'self': return undoOpen(s, now) ? ['nein, zurück', 'weiter', 'wiederholen'] : ['weiter', 'zurück', 'wiederholen', 'führ mich'];
    case 'guided':
      if (m.phase === 'proposing') return ['ja', 'noch nicht', 'selbst steuern'];
      return undoOpen(s, now) ? ['nein, zurück', 'weiter', 'wiederholen', 'selbst steuern'] : ['weiter', 'wiederholen', 'pause', 'selbst steuern'];
    case 'clarify': return [...m.options.map((id) => ingredient(id)!.name), 'nein'];
    case 'paused': return ['fortsetzen', 'wiederholen', 'wie viel …?', 'beenden'];
    case 'confirmCancel': return ['ja', 'nein', 'wiederholen'];
    case 'finished': return ['start', 'wie viel …?', 'wie viel davon?'];
    case 'cancelled': return ['start', 'fortsetzen', 'wie viel …?'];
  }
}
const examples = (s: State, now: number) => { const [a, b] = hints(s, now); return b ? `«${a}» oder «${b}»` : `«${a}»`; };

export const stepSpeech = (n: number) => `Schritt ${n}. ${recipe.steps[n - 1].text}`;

const reading = (n: number, now: number): Active =>
  ({ kind: 'guided', step: n, phase: 'reading', until: now + stepSpeech(n).length * READ_MS_PER_CHAR });

// Selbststeuerung auf denselben Schritt: Modus bleibt (lässt ein offenes Rückgängig-Fenster offen).
const goTo = (m: Active, n: number, now: number): Active =>
  m.kind === 'self' ? (m.step === n ? m : { kind: 'self', step: n }) : reading(n, now);

// Rückkehr aus paused/confirmCancel/clarify: eingefrorene Führungsmodus-Uhr um die Dauer verschieben [h].
const resume = (m: Mode, since: number, now: number): Mode =>
  m.kind === 'guided' && m.until !== null ? { ...m, until: m.until + (now - since) } : m;

function clarifyFor(m: Mode, now: number): Mode {
  // Schrittbezug nur, solange gekocht wird; start/finished/cancelled → clarifyFallback (C9)
  const n = isActive(m) || m.kind === 'paused' ? stepOf(m) : 0;
  const own = n ? recipe.steps[n - 1].ingredients : [];
  const options = own.length >= 2 ? own : recipe.clarifyFallback;
  const names = options.map((id) => ingredient(id)!.name);
  const question = `Meinst du ${names.slice(0, -1).join(', ')} oder ${names[names.length - 1]}?`;
  return { kind: 'clarify', question, options, resumeTo: m, since: now };
}

const quantitySay = (id: string) => { const i = ingredient(id)!; return `Für ${i.name} brauchst du ${i.amount} ${i.unit}.`; };

// Ergebnis eines erkannten Intents: neuer Modus (+ Ausgabe), Ablehnung mit Erklärung (Regel m)
// oder Wiederholung der offenen Rückfrage.
type Result = { mode: Mode; say: string | null; quantity?: string } | { reject: string } | { ask: string };

function transition(s: State, type: Intent, arg: Arg, now: number, clickAt: number): Result {
  const m = s.mode;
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
      return { mode: resume(m.resumeTo, m.since, now), say: quantitySay(String(arg)), quantity: String(arg) };
    if (type === 'NO' || type === 'CANCEL') return { mode: resume(m.resumeTo, m.since, now), say: 'Okay.' };
    return { ask: m.question };
  }

  switch (type) {
    case 'START':
      if (m.kind === 'start' || m.kind === 'finished') return { mode: { kind: 'self', step: 1 }, say: stepSpeech(1) };
      if (m.kind === 'cancelled') return { mode: { kind: 'self', step: m.lastStep }, say: stepSpeech(m.lastStep) };
      return no('Wir kochen schon.');

    case 'YES':
      if (m.kind === 'guided' && m.phase === 'proposing') return transition(s, 'NEXT', arg, now, clickAt);
      return no('Gerade gibt es nichts zu bestätigen.');

    case 'NEXT':
      if (m.kind === 'paused') return transition(s, 'RESUME', arg, now, clickAt);
      if (m.kind === 'start') return transition(s, 'START', arg, now, clickAt);
      if (!isActive(m)) return no(m.kind === 'cancelled' ? 'Das Kochen wurde beendet.' : 'Das Rezept ist schon zu Ende.');
      if (m.step >= STEP_COUNT) return { mode: { kind: 'finished' }, say: `Geschafft! Das ${recipe.title} ist fertig. En Guete!` };
      return { mode: goTo(m, m.step + 1, now), say: stepSpeech(m.step + 1) };

    case 'BACK':
      if (!isActive(m)) return no(m.kind === 'paused' ? 'Gerade ist pausiert.' : 'Gerade gibt es keinen Schritt.');
      if (m.step <= 1) return no('Du bist schon bei Schritt 1.');
      return { mode: goTo(m, m.step - 1, now), say: stepSpeech(m.step - 1) };

    case 'REPEAT':
      if (isActive(m) || m.kind === 'paused') return { mode: m, say: stepSpeech(stepOf(m)) };
      return no('Gerade gibt es keinen Schritt zum Wiederholen.');

    case 'GOTO': {
      const n = Number(arg);
      if (!Number.isInteger(n) || n < 1 || n > STEP_COUNT) return no(`Diesen Schritt gibt es nicht, das Rezept hat ${STEP_COUNT} Schritte.`);
      if (!isActive(m)) return no(m.kind === 'paused' ? 'Gerade ist pausiert.' : 'Gerade gibt es keinen Schritt.');
      return { mode: goTo(m, n, now), say: stepSpeech(n) };
    }

    case 'QUANTITY': {
      const ing = ingredient(String(arg));
      if (!ing) return no('Diese Zutat kommt im Rezept nicht vor.');
      return { mode: m, say: quantitySay(ing.id), quantity: ing.id };
    }

    case 'QUANTITY_AMBIGUOUS': {
      const c = clarifyFor(m, now);
      return { mode: c, say: (c as { question: string }).question };
    }

    case 'PAUSE':
      if (isActive(m)) return { mode: { kind: 'paused', resumeTo: m, since: now }, say: 'Pausiert. Sag «Fortsetzen», wenn du weitermachen willst.' };
      return no(m.kind === 'paused' ? 'Es ist schon pausiert.' : 'Gerade läuft nichts, das man pausieren könnte.');

    case 'RESUME':
      if (m.kind === 'paused') return { mode: resume(m.resumeTo, m.since, now), say: `Weiter bei Schritt ${m.resumeTo.step}.` };
      if (m.kind === 'cancelled') return transition(s, 'START', arg, now, clickAt);
      return no(isActive(m) ? 'Es läuft schon.' : 'Gerade ist nichts pausiert.');

    case 'GUIDE_ON':
      if (m.kind === 'guided') return no('Der Führungsmodus ist schon aktiv.');
      if (m.kind === 'paused') return no('Zuerst fortsetzen.');
      if (m.kind === 'self' || m.kind === 'start') {
        const n = m.kind === 'self' ? m.step : 1;
        return { mode: reading(n, now), say: `Führungsmodus aktiv. ${stepSpeech(n)}` };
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
      const back = to.kind === 'guided' ? reading(to.step, now) : to;
      return { mode: back, say: `Rückgängig. ${stepOf(back) ? stepSpeech(stepOf(back)) : ''}`.trim() };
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
    const question = m.kind === 'confirmCancel' ? ` ${CONFIRM_TEXT}` : m.kind === 'clarify' ? ` ${m.question}` : '';
    return { ...s, unknownStreak: streak, feedback: { kind: streak >= 2 ? 'hint' : 'error', text, at: now }, say: { text: text + question, at: now } };
  }

  const r = transition(s, type, arg, now, clickAt);
  const word = intentWord(type, arg);
  if ('reject' in r || 'ask' in r) {
    const text = 'reject' in r ? r.reject : `Bitte antworte: ${r.ask}`;
    return { ...s, unknownStreak: 0, feedback: { kind: 'info', text: `Verstanden: «${word}» – ${text}`, at: now }, say: { text: 'reject' in r ? r.reject : r.ask, at: now } };
  }

  const changed = r.mode !== s.mode;
  // Schrittwechsel = aus self/guided in andere Schrittnummer oder nach finished (Plan 3.4).
  const stepChanged = isActive(s.mode) && (r.mode.kind === 'finished' || (isActive(r.mode) && r.mode.step !== s.mode.step));
  return {
    mode: r.mode,
    pending: s.pending,
    unknownStreak: 0,
    feedback: { kind: 'ack', text: `Verstanden: «${word}» → ${label(r.mode)}`, at: now },
    say: r.say ? { text: r.say, at: now } : s.say,
    quantity: r.quantity ? { id: r.quantity, at: now } : changed ? null : s.quantity,
    undo: voice && stepChanged && type !== 'UNDO' && type !== 'NO'
      ? { to: s.mode, until: now + UNDO_MS }
      : changed ? null : s.undo,
  };
}

function tick(s: State, now: number): State {
  const m = s.mode;
  if (m.kind !== 'guided' || m.until === null || now < m.until) return s;
  // Phasenwechsel lassen das Rückgängig-Fenster offen (#12).
  if (m.phase === 'reading') {
    const ms = recipe.steps[m.step - 1].durationSec * 1000 * TIME_FACTOR;
    return { ...s, mode: { ...m, phase: 'working', until: now + ms } };
  }
  // working → proposing: das System fragt nur, es schaltet nie selbst weiter.
  const text = m.step >= STEP_COUNT ? 'Bist du mit dem letzten Schritt fertig?' : `Bereit für Schritt ${m.step + 1}?`;
  return { ...s, mode: { ...m, phase: 'proposing', until: null }, say: { text, at: now } };
}

export function reduce(s: State, e: MachineEvent): State {
  switch (e.type) {
    case 'RESET': return initialState();
    case 'TICK': return tick(s, e.at);
    case 'HEAR': {
      if (s.pending) return s; // zweite Wizard-Eingabe während processing: ignoriert (Server loggt «dropped»)
      const word = intentWord(e.intent, e.arg);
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

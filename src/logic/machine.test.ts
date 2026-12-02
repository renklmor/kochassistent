// Tests gegen docs/plan/system-plan.md, Abschnitt 3 (Tabelle 3.4, Uhr 3.5, Hinweise 3.6, Punkte #n aus 3.7).
import { describe as group, it, expect } from 'vitest';
import {
  reduce, initialState, describe, hints, stepSpeech, nextTick, STEP_COUNT, HINT_TEXT, RECIPE,
  type State, type MachineEvent, type Intent, type Mode,
} from './machine.ts';
import { addRecipe, catalog, validateRecipe, type Recipe } from './recipe.ts';
import { UNDO_MS, GUIDE_WAIT_MS, PROCESS_MS, READ_MS_PER_CHAR, TIME_FACTOR, TIMER_MAX_MIN, TIMER_MAX_COUNT } from '../config.ts';

let clock = 1_000_000;
const T = () => (clock += 100);
type Arg = string | number | undefined;
/** Touch/Tastatur: sofort */
const inp = (intent: Intent, arg?: Arg, at = T()): MachineEvent => ({ type: 'INPUT', intent, arg, at });
/** Wizard-Klick (HEAR) + Ende der Verarbeitung (PROCESS) */
const voice = (intent: Intent, arg?: Arg, at = T()): MachineEvent[] =>
  [{ type: 'HEAR', intent, arg, at, delayMs: PROCESS_MS }, { type: 'PROCESS', at: at + PROCESS_MS }];
const run = (s: State, ...events: (MachineEvent | MachineEvent[])[]) => events.flat().reduce(reduce, s);
const at = (mode: Mode): State => ({ ...initialState(), mode });
const self = (step: number) => at({ kind: 'self', step });
const guided = (step: number, phase: 'reading' | 'working' | 'proposing', until: number | null = null) =>
  at({ kind: 'guided', step, phase, until });
const proposing = (step: number) => guided(step, 'proposing');
const d = (s: State) => describe(s.mode);
/** Ablehnung «–» (Regel m): Modus identisch, Meldung `info` mit nächstem Schritt, Zähler 0 */
const unchanged = (s: State, ...events: (MachineEvent | MachineEvent[])[]) => {
  const r = run({ ...s, unknownStreak: 1 }, ...events);
  expect(r.mode, describe(s.mode)).toBe(s.mode);
  expect(r.feedback?.kind, describe(s.mode)).toBe('info');
  expect(r.feedback?.text, describe(s.mode)).toMatch(/Sag zum Beispiel «/);
  expect(r.unknownStreak).toBe(0);
};
/** Rückfrage wiederholen («Frage») */
const asks = (c: State, e: MachineEvent, question: string) => {
  const r = run(c, e);
  expect(r.mode).toBe(c.mode);
  expect(r.feedback?.kind).toBe('info');
  expect(r.say?.text).toBe(question);
};
const CONFIRM_Q = 'Kochen wirklich beenden? Sag Ja oder Nein.';
const paused = (s: State) => run(s, inp('PAUSE'));
const finished = at({ kind: 'finished' });
const cancelled = (n: number) => at({ kind: 'cancelled', lastStep: n });
const untilOf = (s: State) => (s.mode as { until: number | null }).until;
const clarifyAt = (s: State) => run(s, inp('QUANTITY_AMBIGUOUS'));
const confirmAt = (s: State) => run(s, inp('CANCEL'));
const ALL: State[] = [
  initialState(), self(3), guided(3, 'working', 9e12), proposing(3), clarifyAt(self(6)),
  run(self(3), inp('PAUSE')), confirmAt(self(3)), at({ kind: 'finished' }), at({ kind: 'cancelled', lastStep: 4 }),
];

group('3.4 Zeile START', () => {
  it('start → self(1); finished → self(1) [k]; cancelled(n) → self(n) [j]', () => {
    expect(d(run(initialState(), inp('START')))).toBe('self(1)');
    expect(d(run(at({ kind: 'finished' }), inp('START')))).toBe('self(1)');
    expect(d(run(at({ kind: 'cancelled', lastStep: 4 }), inp('START')))).toBe('self(4)');
  });
  it('self/guided/paused: abgelehnt', () => {
    for (const s of [self(3), guided(3, 'working', 9e12), proposing(3), run(self(3), inp('PAUSE'))]) unchanged(s, inp('START'));
  });
});

group('3.4 Zeile NEXT', () => {
  it('start → self(1) [e]; self(n) → self(n+1); letzter Schritt → finished', () => {
    expect(d(run(initialState(), inp('NEXT')))).toBe('self(1)');
    expect(d(run(self(3), inp('NEXT')))).toBe('self(4)');
    expect(d(run(self(STEP_COUNT), inp('NEXT')))).toBe('finished');
  });
  it('guided(n, Phase) → guided(n+1, reading) [g]; letzter → finished', () => {
    expect(d(run(guided(3, 'working', 9e12), inp('NEXT')))).toBe('guided(4,reading)');
    expect(d(run(guided(3, 'reading', 9e12), inp('NEXT')))).toBe('guided(4,reading)');
    expect(d(run(guided(STEP_COUNT, 'working', 9e12), inp('NEXT')))).toBe('finished');
  });
  it('proposing: Bestätigung', () => {
    expect(d(run(proposing(3), inp('NEXT')))).toBe('guided(4,reading)');
    expect(d(run(proposing(STEP_COUNT), inp('NEXT')))).toBe('finished');
  });
  it('paused = RESUME', () => {
    expect(d(run(self(5), inp('PAUSE'), inp('NEXT')))).toBe('self(5)');
  });
  it('finished/cancelled: abgelehnt', () => {
    unchanged(at({ kind: 'finished' }), inp('NEXT'));
    unchanged(at({ kind: 'cancelled', lastStep: 2 }), inp('NEXT'));
  });
});

group('3.4 Zeile BACK', () => {
  it('self/guided: Schritt −1, guided bleibt guided', () => {
    expect(d(run(self(4), inp('BACK')))).toBe('self(3)');
    expect(d(run(guided(4, 'working', 9e12), inp('BACK')))).toBe('guided(3,reading)');
    expect(d(run(proposing(4), inp('BACK')))).toBe('guided(3,reading)');
  });
  it('Grenzfall: BACK bei Schritt 1 bleibt, Meldung mit nächstem Schritt', () => {
    const r = run(self(1), inp('BACK'));
    expect(d(r)).toBe('self(1)');
    expect(r.feedback?.kind).toBe('info');
    expect(r.feedback?.text).toMatch(/schon bei Schritt 1\. Sag zum Beispiel «weiter» oder «zurück»/);
  });
  it('start/paused/finished/cancelled: abgelehnt [m]', () => {
    for (const s of [initialState(), run(self(3), inp('PAUSE')), at({ kind: 'finished' }), at({ kind: 'cancelled', lastStep: 3 })]) unchanged(s, inp('BACK'));
  });
});

group('3.4 Zeile REPEAT', () => {
  it('self/guided/proposing/paused: Schritt vorlesen, Zustand bleibt (#17)', () => {
    for (const s of [self(4), guided(4, 'working', 9e12), proposing(4), run(self(4), inp('PAUSE'))]) {
      const r = run(s, inp('REPEAT'));
      expect(r.mode).toBe(s.mode);
      expect(r.say?.text).toMatch(/^Schritt 4\./);
    }
  });
  it('start/finished/cancelled: abgelehnt', () => {
    for (const s of [initialState(), at({ kind: 'finished' }), at({ kind: 'cancelled', lastStep: 2 })]) unchanged(s, inp('REPEAT'));
  });
});

group('3.4 Zeile GOTO', () => {
  it('self → self(k); guided → G(k)', () => {
    expect(d(run(self(1), inp('GOTO', 4)))).toBe('self(4)');
    expect(d(run(guided(1, 'working', 9e12), inp('GOTO', 6)))).toBe('guided(6,reading)');
    expect(d(run(proposing(1), inp('GOTO', 6)))).toBe('guided(6,reading)');
  });
  it('ungültiges k wird abgelehnt', () => {
    for (const k of [0, STEP_COUNT + 1, 'x', 2.5]) unchanged(self(2), inp('GOTO', k));
  });
  it('start/paused/finished/cancelled: abgelehnt [m]', () => {
    for (const s of [initialState(), run(self(3), inp('PAUSE')), at({ kind: 'finished' }), at({ kind: 'cancelled', lastStep: 3 })]) unchanged(s, inp('GOTO', 2));
  });
});

group('3.4 Zeile QUANTITY', () => {
  it('Menge sprechen und einblenden, Zustand bleibt (auch paused/finished/cancelled [l])', () => {
    for (const s of [initialState(), self(2), guided(2, 'working', 9e12), proposing(2), run(self(2), inp('PAUSE')), at({ kind: 'finished' }), at({ kind: 'cancelled', lastStep: 2 })]) {
      const r = run(s, inp('QUANTITY', 'kokosmilch'));
      expect(r.mode).toBe(s.mode);
      expect(r.quantity?.id).toBe('kokosmilch');
      expect(r.say?.text).toBe('Für Kokosmilch brauchst du 400 ml.');
    }
    expect(run(self(2), inp('QUANTITY', 'currypaste')).say?.text).toBe('Für rote Currypaste brauchst du 2 Esslöffel.');
  });
  it('unbekannte Zutat wird abgelehnt', () => unchanged(self(2), inp('QUANTITY', 'butter')));
});

group('3.4 Zeile QUANTITY_AMBIGUOUS / clarify', () => {
  it('Optionen = Zutaten des Schritts (≥ 2), Frage aus den Namen', () => {
    const r = clarifyAt(self(6));
    expect(r.mode).toMatchObject({ kind: 'clarify', options: ['kokosmilch', 'zwiebel', 'peperoni'], question: 'Meinst du Kokosmilch, Zwiebel oder rote Peperoni?' });
    expect(r.say?.text).toBe('Meinst du Kokosmilch, Zwiebel oder rote Peperoni?');
  });
  it('Übersicht und Schritt mit < 2 Zutaten: clarifyFallback aus recipe.json', () => {
    expect(clarifyAt(initialState()).mode).toMatchObject({ options: RECIPE.clarifyFallback });
    expect(clarifyAt(self(3)).mode).toMatchObject({ options: RECIPE.clarifyFallback }); // Schritt 3 hat 1 Zutat
  });
  it('cancelled/finished: clarifyFallback, nicht die Zutaten des letzten Schritts', () => {
    expect(clarifyAt(cancelled(6)).mode).toMatchObject({ options: RECIPE.clarifyFallback });
    expect(clarifyAt(finished).mode).toMatchObject({ options: RECIPE.clarifyFallback });
    expect(clarifyAt(paused(self(6))).mode).toMatchObject({ options: ['kokosmilch', 'zwiebel', 'peperoni'] });
  });
  it('aus jedem Zustand ausser Rückfragen erreichbar, resumeTo = vorheriger Zustand', () => {
    for (const s of [initialState(), self(6), guided(6, 'working', 9e12), proposing(6), run(self(6), inp('PAUSE')), at({ kind: 'finished' }), at({ kind: 'cancelled', lastStep: 6 })]) {
      const r = clarifyAt(s);
      expect(r.mode).toMatchObject({ kind: 'clarify', resumeTo: s.mode });
    }
  });
  it('angebotene Zutat → Menge + zurück zu resumeTo', () => {
    const r = run(clarifyAt(self(6)), inp('QUANTITY', 'kokosmilch'));
    expect(d(r)).toBe('self(6)');
    expect(r.quantity?.id).toBe('kokosmilch');
  });
  it('nicht angebotene Zutat → Frage wiederholen', () => {
    const c = clarifyAt(self(6));
    const r = run(c, inp('QUANTITY', 'reis'));
    expect(r.mode).toBe(c.mode);
    expect(r.say?.text).toBe('Meinst du Kokosmilch, Zwiebel oder rote Peperoni?');
  });
  it('«Nein» / Abbrechen verwerfen die Rückfrage ohne Änderung (Cancel ≠ Undo)', () => {
    expect(d(run(clarifyAt(self(6)), inp('NO')))).toBe('self(6)');
    expect(d(run(clarifyAt(self(6)), inp('CANCEL')))).toBe('self(6)');
  });
  it('Grenzfall: jeder andere Intent wiederholt die Frage', () => {
    const c = clarifyAt(self(6));
    for (const t of ['START', 'NEXT', 'BACK', 'REPEAT', 'GOTO', 'QUANTITY_AMBIGUOUS', 'PAUSE', 'RESUME', 'GUIDE_ON', 'GUIDE_OFF', 'NOT_YET', 'UNDO', 'YES'] as const) {
      const r = run(c, inp(t, t === 'GOTO' ? 2 : undefined));
      expect(r.mode).toBe(c.mode);
      expect(r.say?.text).toBe('Meinst du Kokosmilch, Zwiebel oder rote Peperoni?');
      expect(r.unknownStreak).toBe(0);
    }
  });
  it('UNKNOWN in clarify: Fehler + Frage, zählt für den Touch-Hinweis (C10)', () => {
    const c = clarifyAt(self(6));
    const r1 = run(c, inp('UNKNOWN'));
    expect(r1.say?.text).toContain('Meinst du Kokosmilch');
    expect(run(r1, inp('UNKNOWN')).feedback?.kind).toBe('hint');
  });
  it('clarify friert die Führungsmodus-Uhr ein (#5)', () => {
    const s = guided(6, 'working', 50_000);
    const r = run(s, inp('QUANTITY_AMBIGUOUS', undefined, 10_000), inp('QUANTITY', 'zwiebel'));
    expect(r.mode).toMatchObject({ kind: 'guided', phase: 'working' });
    const r2 = run(s, inp('QUANTITY_AMBIGUOUS', undefined, 10_000), inp('NO', undefined, 14_000));
    expect(r2.mode).toEqual({ kind: 'guided', step: 6, phase: 'working', until: 54_000 });
  });
});

group('3.4 Zeile PAUSE / RESUME', () => {
  it('self/guided/proposing → paused(resumeTo)', () => {
    expect(d(run(self(5), inp('PAUSE')))).toBe('paused(self(5))');
    expect(d(run(guided(5, 'working', 9e12), inp('PAUSE')))).toBe('paused(guided(5,working))');
    expect(d(run(proposing(5), inp('PAUSE')))).toBe('paused(guided(5,proposing))');
  });
  it('RESUME → exakt derselbe Zustand, Uhr mit Restzeit [h]', () => {
    expect(d(run(self(5), inp('PAUSE'), inp('RESUME')))).toBe('self(5)');
    const r = run(guided(2, 'working', 50_000), inp('PAUSE', undefined, 10_000), { type: 'TICK', at: 99_000 }, inp('RESUME', undefined, 100_000));
    expect(r.mode).toEqual({ kind: 'guided', step: 2, phase: 'working', until: 140_000 });
  });
  it('PAUSE in paused/start/finished/cancelled abgelehnt; RESUME ausserhalb paused/cancelled abgelehnt', () => {
    for (const s of [run(self(3), inp('PAUSE')), initialState(), at({ kind: 'finished' }), at({ kind: 'cancelled', lastStep: 2 })]) unchanged(s, inp('PAUSE'));
    for (const s of [initialState(), self(3), guided(3, 'working', 9e12), proposing(3), at({ kind: 'finished' })]) unchanged(s, inp('RESUME'));
  });
  it('RESUME in cancelled = Wiedereinstieg in Selbststeuerung [j, #18]', () => {
    expect(d(run(at({ kind: 'cancelled', lastStep: 4 }), inp('RESUME')))).toBe('self(4)');
  });
});

group('3.4 Zeilen GUIDE_ON / GUIDE_OFF', () => {
  it('self(n) → guided(n, reading); start → guided(1, reading) [f]', () => {
    expect(d(run(self(3), inp('GUIDE_ON')))).toBe('guided(3,reading)');
    expect(d(run(initialState(), inp('GUIDE_ON')))).toBe('guided(1,reading)');
  });
  it('Grenzfall: GUIDE_ON im Führungsmodus ändert nichts', () => {
    for (const s of [guided(3, 'working', 9e12), proposing(3)]) {
      const r = run(s, inp('GUIDE_ON'));
      expect(r.mode).toBe(s.mode);
      expect(r.feedback?.text).toContain('schon aktiv');
    }
  });
  it('GUIDE_OFF: guided(n, …) → self(n), in self abgelehnt', () => {
    for (const p of ['reading', 'working', 'proposing'] as const) expect(d(run(guided(3, p, 9e12), inp('GUIDE_OFF')))).toBe('self(3)');
    unchanged(self(3), inp('GUIDE_OFF'));
  });
  it('in paused: «Zuerst fortsetzen» (#19)', () => {
    const p = run(guided(3, 'working', 9e12), inp('PAUSE'));
    for (const t of ['GUIDE_ON', 'GUIDE_OFF'] as const) expect(run(p, inp(t)).feedback?.text).toContain('Zuerst fortsetzen');
  });
});

group('3.4 Zeile NOT_YET', () => {
  it('proposing → working, erneute Frage nach der Wartezeit', () => {
    const r = run(proposing(2), inp('NOT_YET', undefined, 5_000));
    expect(r.mode).toMatchObject({ kind: 'guided', phase: 'working', until: 5_000 + GUIDE_WAIT_MS });
    expect(d(run(r, { type: 'TICK', at: 5_000 + GUIDE_WAIT_MS - 1 }))).toBe('guided(2,working)');
    const asked = run(r, { type: 'TICK', at: 5_000 + GUIDE_WAIT_MS });
    expect(d(asked)).toBe('guided(2,proposing)');
    expect(asked.say?.text).toBe('Bereit für Schritt 3?');
  });
  it('ausserhalb proposing abgelehnt', () => {
    for (const s of [self(2), guided(2, 'working', 9e12), initialState()]) unchanged(s, inp('NOT_YET'));
  });
});

group('3.4 Zeilen YES / NO', () => {
  it('YES in proposing = NEXT [b], NO in proposing = NOT_YET [c]', () => {
    expect(d(run(proposing(2), inp('YES')))).toBe('guided(3,reading)');
    expect(d(run(proposing(2), inp('NO')))).toBe('guided(2,working)');
  });
  it('NO bei offenem Rückgängig-Fenster = UNDO [d]', () => {
    expect(d(run(self(3), voice('NEXT', undefined, 10_000), voice('NO', undefined, 12_000)))).toBe('self(3)');
  });
  it('YES/NO ohne Bezug abgelehnt', () => {
    for (const s of [initialState(), self(3), guided(3, 'working', 9e12), at({ kind: 'finished' })]) {
      unchanged(s, inp('YES'));
      unchanged(s, inp('NO'));
    }
  });
});

group('3.4 Zeile CANCEL / confirmCancel', () => {
  it('self/guided/paused → confirmCancel [i]; «Ja» → cancelled, «Nein» → resumeTo', () => {
    for (const s of [self(4), guided(4, 'working', 9e12), proposing(4), run(self(4), inp('PAUSE'))]) {
      const c = confirmAt(s);
      expect(c.mode).toMatchObject({ kind: 'confirmCancel', resumeTo: s.mode });
      expect(d(run(c, inp('YES')))).toBe('cancelled(4)');
      expect(d(run(c, inp('NO')))).toBe(d(s));
    }
  });
  it('start/finished/cancelled: abgelehnt', () => {
    for (const s of [initialState(), at({ kind: 'finished' }), at({ kind: 'cancelled', lastStep: 2 })]) unchanged(s, inp('CANCEL'));
  });
  it('Grenzfall: in confirmCancel gilt nur Ja/Nein, sonst Rückfrage wiederholen (auch UNDO, #4)', () => {
    const c = confirmAt(self(4));
    for (const t of ['START', 'NEXT', 'BACK', 'REPEAT', 'GOTO', 'QUANTITY', 'QUANTITY_AMBIGUOUS', 'PAUSE', 'RESUME', 'GUIDE_ON', 'GUIDE_OFF', 'NOT_YET', 'UNDO', 'CANCEL'] as const) {
      const r = run(c, inp(t, t === 'GOTO' ? 2 : t === 'QUANTITY' ? 'kokosmilch' : undefined));
      expect(r.mode).toBe(c.mode);
      expect(r.say?.text).toBe('Kochen wirklich beenden? Sag Ja oder Nein.');
    }
    expect(run(c, inp('UNKNOWN')).say?.text).toContain('Kochen wirklich beenden?');
  });
  it('«Nein» im Führungsmodus: Uhr läuft mit Restzeit weiter [h]', () => {
    const r = run(guided(2, 'working', 50_000), inp('CANCEL', undefined, 10_000), inp('NO', undefined, 13_000));
    expect(r.mode).toEqual({ kind: 'guided', step: 2, phase: 'working', until: 53_000 });
  });
});

group('3.4 Zeile UNKNOWN + Regeln', () => {
  it('UNKNOWN ändert den Zustand in keinem Zustand', () => {
    for (const s of ALL) {
      const r = run(s, inp('UNKNOWN'));
      expect(r.mode).toBe(s.mode);
      expect(r.feedback?.kind).toBe('error');
    }
  });
  it('Fehlermeldung nennt Problem und nächsten Schritt aus hints() (E11)', () => {
    expect(run(self(3), inp('UNKNOWN')).feedback?.text).toBe('Das habe ich nicht verstanden. Sag zum Beispiel «weiter» oder «zurück» – oder tippe unten.');
    expect(run(proposing(3), inp('UNKNOWN')).feedback?.text).toContain('«ja» oder «noch nicht»');
  });
  it('nach 2 UNKNOWN in Folge: Touch-Hinweis; erkannter Intent setzt zurück (auch abgelehnte)', () => {
    expect(run(self(3), inp('UNKNOWN'), inp('UNKNOWN')).feedback).toMatchObject({ kind: 'hint', text: HINT_TEXT });
    const r = run(self(1), inp('UNKNOWN'), inp('BACK'), inp('UNKNOWN'));
    expect(r.unknownStreak).toBe(1);
    expect(r.feedback?.kind).toBe('error');
  });
  it('Quittung mit Ergebnis: «Verstanden: «weiter» → Schritt 4»', () => {
    expect(run(self(3), inp('NEXT')).feedback).toMatchObject({ kind: 'ack', text: 'Verstanden: «weiter» → Schritt 4' });
  });
});

group('processing (pending, 3.2/3.3)', () => {
  it('HEAR: Modus bleibt, pending gesetzt, Fortschritt sichtbar, noch kein Ergebnis', () => {
    const s = self(3);
    const r = run(s, { type: 'HEAR', intent: 'NEXT', at: 10_000, delayMs: 1000 });
    expect(r.mode).toBe(s.mode);
    expect(r.pending).toMatchObject({ intent: 'NEXT', since: 10_000, until: 11_000 });
    expect(r.feedback).toMatchObject({ kind: 'progress', text: 'Gehört: «weiter» – verarbeite …' });
  });
  it('UNKNOWN zeigt beim Klick nur «verarbeite …»', () => {
    expect(run(self(3), { type: 'HEAR', intent: 'UNKNOWN', at: 1, delayMs: 1000 }).feedback?.text).toBe('verarbeite …');
  });
  it('PROCESS führt aus und leert pending', () => {
    const r = run(self(3), voice('NEXT'));
    expect(d(r)).toBe('self(4)');
    expect(r.pending).toBeNull();
  });
  it('zweite Wizard-Eingabe während processing wird ignoriert (B6)', () => {
    const h = run(self(3), { type: 'HEAR', intent: 'NEXT', at: 1, delayMs: 1000 });
    expect(run(h, { type: 'HEAR', intent: 'BACK', at: 2, delayMs: 1000 })).toBe(h);
  });
  it('Touch während processing wirkt sofort und verwirft die wartende Eingabe (B6)', () => {
    const r = run(self(3), { type: 'HEAR', intent: 'NEXT', at: 1, delayMs: 1000 }, inp('BACK', undefined, 2), { type: 'PROCESS', at: 1001 });
    expect(d(r)).toBe('self(2)');
    expect(r.pending).toBeNull();
  });
  it('TICK während processing wirkt normal (#8)', () => {
    const r = run(guided(2, 'reading', 5), { type: 'HEAR', intent: 'REPEAT', at: 1, delayMs: 1000 }, { type: 'TICK', at: 10 });
    expect(d(r)).toBe('guided(2,working)');
    expect(r.pending).not.toBeNull();
  });
  it('PROCESS ohne pending ändert nichts', () => {
    const s = self(2);
    expect(run(s, { type: 'PROCESS', at: 5 })).toBe(s);
  });
});

group('Rückgängig-Fenster', () => {
  it('öffnet nach Schrittwechsel per Sprache (5 s ab Ausführung), UNDO stellt den vorigen Zustand her', () => {
    const r = run(self(3), voice('NEXT', undefined, 10_000));
    expect(r.undo).toEqual({ to: { kind: 'self', step: 3 }, until: 10_000 + PROCESS_MS + UNDO_MS });
    expect(d(run(r, voice('UNDO', undefined, 12_000)))).toBe('self(3)');
    expect(d(run(r, inp('UNDO', undefined, 12_000)))).toBe('self(3)'); // Touch «Rückgängig»
  });
  it('Grenzfall: UNDO ausserhalb des Fensters abgelehnt', () => {
    const r = run(self(3), voice('NEXT', undefined, 10_000), inp('UNDO', undefined, 10_000 + PROCESS_MS + UNDO_MS));
    expect(d(r)).toBe('self(4)');
    expect(r.feedback?.text).toContain('nichts rückgängig');
    unchanged(self(3), inp('UNDO'));
  });
  it('UNDO gilt am Klickzeitpunkt, auch wenn die Verarbeitung danach endet (#14)', () => {
    const r = run(self(3), voice('NEXT', undefined, 10_000));
    const lateClick = r.undo!.until - 100;
    const done = run(r, { type: 'HEAR', intent: 'UNDO', at: lateClick, delayMs: 3000 }, { type: 'PROCESS', at: lateClick + 3000 });
    expect(d(done)).toBe('self(3)');
  });
  it('kein Fenster nach Touch-Schrittwechsel, nach start→self(1) oder GOTO auf denselben Schritt (Definition 3.4)', () => {
    expect(run(self(3), inp('NEXT')).undo).toBeNull();
    expect(run(initialState(), voice('START')).undo).toBeNull();
    expect(run(self(3), voice('GOTO', 3)).undo).toBeNull();
  });
  it('NEXT am letzten Schritt per Sprache öffnet das Fenster, UNDO aus finished zurück', () => {
    const r = run(self(STEP_COUNT), voice('NEXT', undefined, 10_000));
    expect(d(r)).toBe('finished');
    expect(d(run(r, voice('UNDO', undefined, 11_500)))).toBe(`self(${STEP_COUNT})`);
  });
  it('REPEAT/QUANTITY lassen es offen, andere Modusänderungen schliessen es', () => {
    const r = run(self(3), voice('NEXT', undefined, 10_000));
    expect(run(r, inp('REPEAT', undefined, 11_200)).undo).not.toBeNull();
    expect(run(r, inp('QUANTITY', 'reis')).undo).not.toBeNull();
    expect(run(r, inp('PAUSE', undefined, 11_200)).undo).toBeNull();
  });
  it('TICK-Phasenwechsel schliesst es nicht (#12)', () => {
    const r = run(guided(3, 'working', 9e12), voice('NEXT', undefined, 10_000));
    expect(d(r)).toBe('guided(4,reading)');
    const ticked = run(r, { type: 'TICK', at: (r.mode as { until: number }).until });
    expect(d(ticked)).toBe('guided(4,working)');
    expect(ticked.undo).not.toBeNull();
  });
  it('UNDO zurück in den Führungsmodus beginnt den Schritt neu mit reading (#13)', () => {
    const r = run(guided(3, 'working', 11_000), voice('NEXT', undefined, 10_000), voice('UNDO', undefined, 12_000));
    expect(r.mode).toMatchObject({ kind: 'guided', step: 3, phase: 'reading' });
    expect((r.mode as { until: number }).until).toBeGreaterThan(13_000);
  });
});

group('3.5 Führungsmodus-Uhr', () => {
  it('reading → working → proposing, danach nie weiter (kein Zeitlimit ohne Ausweg)', () => {
    let s = guided(2, 'reading', 0);
    for (let t = 1; t < 10; t++) s = reduce(s, { type: 'TICK', at: t * 1e9 });
    expect(d(s)).toBe('guided(2,proposing)');
    expect(s.say?.text).toBe('Bereit für Schritt 3?');
  });
  it('letzter Schritt fragt «fertig?»', () => {
    const s = run(guided(STEP_COUNT, 'working', 0), { type: 'TICK', at: 1 });
    expect(s.say?.text).toBe('Bist du mit dem letzten Schritt fertig?');
  });
  it('TICK vor Ablauf und ausserhalb guided ändert nichts', () => {
    const s = guided(2, 'working', 1000);
    expect(run(s, { type: 'TICK', at: 999 })).toBe(s);
    for (const x of [self(2), run(guided(2, 'working', 1), inp('PAUSE'))]) expect(run(x, { type: 'TICK', at: 9e12 })).toBe(x);
  });
});

group('3.6 hints()', () => {
  it('liefert 3–4 Äusserungen pro Zustand', () => {
    for (const s of ALL) {
      const h = hints(s, 0);
      expect(h.length, describe(s.mode)).toBeGreaterThanOrEqual(3);
      expect(h.length, describe(s.mode)).toBeLessThanOrEqual(4);
    }
    expect(hints(proposing(2), 0)).toEqual(['ja', 'noch nicht', 'selbst steuern']);
  });
  it('bietet «nein, zurück» nur bei offenem Rückgängig-Fenster', () => {
    const r = run(self(3), voice('NEXT', undefined, 10_000));
    expect(hints(r, 11_500)[0]).toBe('nein, zurück');
    expect(hints(r, r.undo!.until)[0]).toBe('weiter');
  });
});

group('Daten und RESET', () => {
  it('Rezept: ≥ 7 Schritte, Kokosmilch und Currypaste, Fallback-IDs existieren', () => {
    expect(STEP_COUNT).toBeGreaterThanOrEqual(7);
    const ids = RECIPE.ingredients.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['kokosmilch', 'currypaste', ...RECIPE.clarifyFallback]));
    for (const st of RECIPE.steps) for (const id of st.ingredients) expect(ids).toContain(id);
  });
  it('RESET → Anfangszustand, auch mit pending', () => {
    const s = run(self(5), { type: 'HEAR', intent: 'NEXT', at: 1, delayMs: 1000 });
    expect(run(s, { type: 'RESET', at: 2 })).toEqual(initialState());
  });
});

group('Review-Ergänzungen: weitere Zellen von 3.4', () => {
  it('UNDO in start/paused/cancelled: «–»', () => {
    for (const s of [initialState(), paused(self(3)), cancelled(3)]) unchanged(s, inp('UNDO'));
  });
  it('UNDO bei geschlossenem Fenster in Rückfragen: Frage', () => {
    asks(confirmAt(self(3)), inp('UNDO'), CONFIRM_Q);
    const c = clarifyAt(self(6));
    asks(c, inp('UNDO'), (c.mode as { question: string }).question);
  });
  it('NO in start/paused/cancelled/finished ohne Fenster: «–»; finished mit Fenster = UNDO', () => {
    for (const s of [initialState(), paused(self(3)), cancelled(3), finished]) unchanged(s, inp('NO'));
    const f = run(self(STEP_COUNT), voice('NEXT', undefined, 10_000));
    expect(d(run(f, inp('NO', undefined, 12_000)))).toBe(`self(${STEP_COUNT})`);
  });
  it('YES in paused/cancelled: «–»', () => {
    for (const s of [paused(self(3)), cancelled(3)]) unchanged(s, inp('YES'));
  });
  it('GUIDE_ON in finished/cancelled; GUIDE_OFF in start/finished/cancelled: «–»; GUIDE_OFF in confirmCancel: Frage', () => {
    for (const s of [finished, cancelled(3)]) unchanged(s, inp('GUIDE_ON'));
    for (const s of [initialState(), finished, cancelled(3)]) unchanged(s, inp('GUIDE_OFF'));
    asks(confirmAt(guided(3, 'working', 9e12)), inp('GUIDE_OFF'), CONFIRM_Q);
  });
  it('NOT_YET in paused/finished/cancelled: «–», in confirmCancel: Frage', () => {
    for (const s of [paused(self(3)), finished, cancelled(3)]) unchanged(s, inp('NOT_YET'));
    asks(confirmAt(self(3)), inp('NOT_YET'), CONFIRM_Q);
  });
  it('GOTO ungültig in allen Zuständen: «–» bzw. Frage', () => {
    for (const s of [guided(2, 'working', 9e12), proposing(2), paused(self(2)), finished, cancelled(2)]) unchanged(s, inp('GOTO', 99));
    asks(confirmAt(self(2)), inp('GOTO', 99), CONFIRM_Q);
    expect(run(self(2), inp('GOTO')).feedback?.text).not.toContain('undefined');
  });
  it('BACK bei Schritt 1 im Führungsmodus: «–»', () => {
    unchanged(guided(1, 'working', 9e12), inp('BACK'));
    unchanged(proposing(1), inp('BACK'));
  });
  it('GOTO auf den aktuellen Schritt: self bleibt (Fenster bleibt offen), guided beginnt reading neu', () => {
    const r = run(self(3), voice('NEXT', undefined, 10_000));
    const same = run(r, inp('GOTO', 4, 11_500));
    expect(same.mode).toBe(r.mode);
    expect(same.undo).not.toBeNull();
    expect(d(run(guided(4, 'working', 9e12), inp('GOTO', 4)))).toBe('guided(4,reading)');
  });
  it('CANCEL und QUANTITY in clarify aus dem Führungsmodus verschieben die Uhr', () => {
    const s = guided(6, 'working', 50_000);
    expect(untilOf(run(s, inp('QUANTITY_AMBIGUOUS', undefined, 10_000), inp('CANCEL', undefined, 12_000)))).toBe(52_000);
    expect(untilOf(run(s, inp('QUANTITY_AMBIGUOUS', undefined, 10_000), inp('QUANTITY', 'zwiebel', 15_000)))).toBe(55_000);
  });
  it('NEXT in paused mit Führungsmodus: zurück mit Restzeit', () => {
    const r = run(guided(2, 'working', 50_000), inp('PAUSE', undefined, 10_000), inp('NEXT', undefined, 30_000));
    expect(r.mode).toEqual({ kind: 'guided', step: 2, phase: 'working', until: 70_000 });
  });
});

group('Review-Ergänzungen: pending, Uhr, Fenster, hints', () => {
  it('UNKNOWN über HEAR/PROCESS: «verarbeite …», dann Fehler, Zähler zählt', () => {
    const h = run(self(3), { type: 'HEAR', intent: 'UNKNOWN', at: 1, delayMs: 1000 });
    expect(h.feedback?.text).toBe('verarbeite …');
    const r = run(h, { type: 'PROCESS', at: 1001 });
    expect(r.feedback?.kind).toBe('error');
    expect(r.unknownStreak).toBe(1);
    expect(run(r, voice('UNKNOWN')).feedback?.kind).toBe('hint');
  });
  it('PROCESS mit abgelehntem Intent: pending leer, Zähler 0, Meldung info', () => {
    const r = run({ ...self(1), unknownStreak: 1 }, voice('BACK'));
    expect(r.pending).toBeNull();
    expect(r.unknownStreak).toBe(0);
    expect(r.feedback?.kind).toBe('info');
  });
  it('exakte Uhrzeiten: reading = Textlänge × READ_MS_PER_CHAR, working = Dauer × TIME_FACTOR', () => {
    const g = run(self(3), inp('GUIDE_ON', undefined, 10_000));
    expect(untilOf(g)).toBe(10_000 + stepSpeech(3).length * READ_MS_PER_CHAR);
    const w = run(g, { type: 'TICK', at: 20_000 });
    expect(untilOf(w)).toBe(20_000 + RECIPE.steps[2].durationSec * 1000 * TIME_FACTOR);
    expect(untilOf(run(self(3), inp('NEXT', undefined, 5), inp('GUIDE_ON', undefined, 7)))).toBe(7 + stepSpeech(4).length * READ_MS_PER_CHAR);
  });
  it('#14 auch für NO-als-UNDO mit spätem Klick', () => {
    const r = run(self(3), voice('NEXT', undefined, 10_000));
    const late = r.undo!.until - 50;
    expect(d(run(r, { type: 'HEAR', intent: 'NO', at: late, delayMs: 3000 }, { type: 'PROCESS', at: late + 3000 }))).toBe('self(3)');
  });
  it('proposing mit offenem Fenster: UNDO = zurück, NO = Noch nicht (Vorrang c vor d)', () => {
    const r = run(guided(2, 'working', 9e12), voice('NEXT', undefined, 10_000));
    const p = { ...r, mode: { kind: 'guided' as const, step: 3, phase: 'proposing' as const, until: null } };
    expect(d(run(p, inp('UNDO', undefined, 12_000)))).toBe('guided(2,reading)');
    expect(d(run(p, inp('NO', undefined, 12_000)))).toBe('guided(3,working)');
  });
  it('Fenster bleibt bei UNKNOWN und Ablehnungen offen, schliesst bei GUIDE_ON/GUIDE_OFF', () => {
    const r = run(self(3), voice('NEXT', undefined, 10_000));
    expect(run(r, inp('UNKNOWN', undefined, 11_200)).undo).not.toBeNull();
    expect(run(r, inp('START', undefined, 11_200)).undo).not.toBeNull();
    expect(run(r, inp('GUIDE_ON', undefined, 11_200)).undo).toBeNull();
    const g = run(guided(3, 'working', 9e12), voice('NEXT', undefined, 10_000));
    expect(run(g, inp('GUIDE_OFF', undefined, 11_200)).undo).toBeNull();
  });
  it('Fenster öffnet nach Sprach-BACK und Sprach-GOTO; nicht nach Touch-YES, Sprach-RESUME, Wiedereinstieg', () => {
    expect(run(self(3), voice('BACK')).undo).not.toBeNull();
    expect(run(self(3), voice('GOTO', 6)).undo).not.toBeNull();
    expect(run(proposing(3), inp('YES')).undo).toBeNull();
    expect(run(paused(self(3)), voice('RESUME')).undo).toBeNull();
    expect(run(cancelled(3), voice('START')).undo).toBeNull();
  });
  it('hints(): Inhalt je Zustand (Plan 3.6)', () => {
    expect(hints(initialState(), 0)).toEqual(['start', 'automatisch', 'wie viel Kokosmilch?']);
    expect(hints(self(3), 0)).toEqual(['weiter', 'zurück', 'wiederholen', 'automatisch']);
    expect(hints(guided(3, 'working', 9e12), 0)).toEqual(['weiter', 'wiederholen', 'pause', 'selbst steuern']);
    expect(hints(clarifyAt(self(6)), 0)).toEqual(['Kokosmilch', 'Zwiebel', 'rote Peperoni', 'nein']);
    expect(hints(paused(self(3)), 0)).toEqual(['fortsetzen', 'wiederholen', 'wie viel …?', 'beenden']);
    expect(hints(confirmAt(self(3)), 0)).toEqual(['ja', 'nein', 'wiederholen']);
    expect(hints(finished, 0)).toEqual(['start', 'wie viel …?', 'wie viel davon?']);
    expect(hints(cancelled(3), 0)).toEqual(['start', 'fortsetzen', 'wie viel …?']);
    const g = run(guided(3, 'working', 9e12), voice('NEXT', undefined, 10_000));
    expect(hints(g, 11_500)[0]).toBe('nein, zurück');
  });
  it('UNKNOWN-Fehlertext nutzt die Hinweise des Zustands', () => {
    expect(run(paused(self(3)), inp('UNKNOWN')).feedback?.text).toContain('«fortsetzen» oder «wiederholen»');
    expect(run(initialState(), inp('UNKNOWN')).feedback?.text).toContain('«start» oder «automatisch»');
  });
});

// Prüft recipe.json beim Austausch des Rezepts (README «Rezept ersetzen»)
group('Rezeptdaten', () => {
  it('mindestens 7 Schritte, Kokosmilch und Currypaste vorhanden, alle Zutat-IDs gültig', () => {
    expect(STEP_COUNT).toBeGreaterThanOrEqual(7);
    const ids = RECIPE.ingredients.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['kokosmilch', 'currypaste']));
    for (const s of RECIPE.steps) for (const id of s.ingredients) expect(ids).toContain(id);
    for (const id of RECIPE.clarifyFallback) expect(ids).toContain(id);
  });
});

// ---------- Erweiterung v3: Zutatenliste, Timer, Rezeptauswahl (Plan 3.4, Zeilen «v3») ----------
const SUPPE = validateRecipe({
  title: 'Testsuppe', servings: 2,
  ingredients: [{ name: 'Wasser', amount: 1, unit: 'l' }, { name: 'Salz', amount: null, unit: '' }],
  steps: [{ text: 'Wasser kochen.', durationSec: 60, ingredients: ['wasser'] }, { text: 'Salzen.', durationSec: 10, ingredients: ['salz'] }],
}, 'testsuppe') as Recipe;
addRecipe(SUPPE);
const NO_CHOOSE: State[] = [self(3), guided(3, 'working', 9e12), proposing(3), paused(self(3))];

group('v3 Zutatenliste (INGREDIENTS / CLOSE)', () => {
  it('öffnet die Liste, Modus bleibt; im Schritt werden dessen Zutaten gesprochen', () => {
    const r = run(self(6), inp('INGREDIENTS'));
    expect(r.list).toBe(true);
    expect(d(r)).toBe('self(6)');
    expect(r.say?.text).toBe('Für Schritt 6 brauchst du 400 ml Kokosmilch, 1 Stück Zwiebel und 1 Stück rote Peperoni.');
    expect(run(initialState(), inp('INGREDIENTS')).say?.text).toMatch(/^Du brauchst 400 ml Kokosmilch, .* und 1 Handvoll Thai-Basilikum\.$/);
  });
  it('CLOSE schliesst; ohne offene Liste abgelehnt', () => {
    expect(run(self(2), inp('INGREDIENTS'), inp('CLOSE')).list).toBe(false);
    unchanged(self(2), inp('CLOSE'));
  });
  it('bleibt bei Menge/Wiederholen offen, schliesst bei Modusänderung', () => {
    const open = run(self(2), inp('INGREDIENTS'));
    expect(run(open, inp('QUANTITY', 'zwiebel')).list).toBe(true);
    expect(run(open, inp('REPEAT')).list).toBe(true);
    expect(run(open, inp('NEXT')).list).toBe(false);
  });
  it('in Rückfragen = Frage', () => {
    asks(confirmAt(self(3)), inp('INGREDIENTS'), CONFIRM_Q);
    asks(confirmAt(self(3)), inp('TIMER'), CONFIRM_Q);
  });
});

group('v3 Timer (mehrere gleichzeitig)', () => {
  it('Timer n Minuten: läuft unabhängig vom Modus, auch in Pause', () => {
    const r = run(self(2), inp('TIMER', 10, 1000));
    expect(r.timers).toEqual([{ no: 1, until: 1000 + 600_000, label: 'von 10 Minuten' }]);
    expect(r.say?.text).toBe('Timer 1 gestellt: 10 Minuten.');
    const p = run(r, inp('PAUSE', undefined, 2000), inp('NEXT', undefined, 3000));
    expect(p.timers[0].until).toBe(601_000);
  });
  it('mehrere Timer: je eigene Nummer, freie Nummer wird wiederverwendet, höchstens TIMER_MAX_COUNT', () => {
    const r = run(self(6), inp('TIMER', 10, 0), inp('TIMER', undefined, 0), inp('TIMER', 3, 0));
    expect(r.timers.map((t) => [t.no, t.label])).toEqual([[1, 'von 10 Minuten'], [2, 'für Schritt 6'], [3, 'von 3 Minuten']]);
    const gap = run(r, inp('TIMER_STOP', 2), inp('TIMER', 7, 0));
    expect(gap.timers.map((t) => t.no)).toEqual([1, 2, 3]);
    expect(gap.timers[1].label).toBe('von 7 Minuten');
    const full = run(r, inp('TIMER', 1), inp('TIMER', 2));
    expect(full.timers).toHaveLength(TIMER_MAX_COUNT);
    const over = run(full, inp('TIMER', 20));
    expect(over.timers).toBe(full.timers);
    expect(over.say?.text).toContain(`schon ${TIMER_MAX_COUNT} Timer`);
  });
  it('gleicher Timer nochmals = neu starten statt doppelt', () => {
    const r = run(self(6), inp('TIMER', undefined, 0), inp('TIMER', undefined, 5000));
    expect(r.timers).toEqual([{ no: 1, until: 5000 + 600 * 1000 * TIME_FACTOR, label: 'für Schritt 6' }]);
    expect(r.say?.text).toBe('Timer 1 neu gestartet: 1 Minute.');
  });
  it('ohne Minuten = Dauer des aktuellen Schritts (mit TIME_FACTOR); ausserhalb eines Schritts abgelehnt', () => {
    expect(run(self(6), inp('TIMER', undefined, 0)).timers).toEqual([{ no: 1, until: 600 * 1000 * TIME_FACTOR, label: 'für Schritt 6' }]);
    const r = run(initialState(), inp('TIMER'));
    expect(r.timers).toEqual([]);
    expect(r.feedback?.kind).toBe('info');
  });
  it('ungültige Minuten abgelehnt', () => {
    for (const k of [0, TIMER_MAX_MIN + 1, 2.5]) unchanged(self(2), inp('TIMER', k));
  });
  it('TICK: nur abgelaufene Timer klingeln, die anderen laufen weiter; gleichzeitige in einer Meldung', () => {
    const r = run(self(2), inp('TIMER', 1, 0), inp('TIMER', 2, 0));
    expect(nextTick(r)).toBe(60_000);
    expect(run(r, { type: 'TICK', at: 59_999 }).timers).toHaveLength(2);
    const a = run(r, { type: 'TICK', at: 60_000 });
    expect(a.timers.map((t) => t.no)).toEqual([2]);
    expect(a.feedback?.kind).toBe('alarm');
    expect(a.say?.text).toBe('Der Timer 1 von 1 Minute ist abgelaufen!');
    expect(d(a)).toBe('self(2)');
    expect(nextTick(a)).toBe(120_000);
    const both = run(r, { type: 'TICK', at: 120_000 });
    expect(both.timers).toEqual([]);
    expect(both.say?.text).toBe('Der Timer 1 von 1 Minute ist abgelaufen! Der Timer 2 von 2 Minuten ist abgelaufen!');
  });
  it('nextTick: frühester Zeitpunkt aus Führungsmodus und Timern', () => {
    expect(nextTick(guided(2, 'working', 5000))).toBe(5000);
    expect(nextTick(run(guided(2, 'working', 9e12), inp('TIMER', 2, 0), inp('TIMER', 1, 0)))).toBe(60_000);
    expect(nextTick(self(2))).toBeNull();
  });
  it('TIMER_LEFT nennt alle; TIMER_STOP mit Nummer, «alle», ohne Nummer nur bei einem Timer', () => {
    const one = run(self(2), inp('TIMER', 5, 0));
    expect(run(one, inp('TIMER_LEFT', undefined, 60_000)).say?.text).toBe('Timer 1 von 5 Minuten: noch 4 Minuten.');
    expect(run(one, inp('TIMER_LEFT', undefined, 230_500)).say?.text).toBe('Timer 1 von 5 Minuten: noch 1 Minute 10 Sekunden.');
    expect(run(one, inp('TIMER_STOP')).timers).toEqual([]);
    const two = run(one, inp('TIMER', 10, 0));
    expect(run(two, inp('TIMER_LEFT', undefined, 60_000)).say?.text).toBe('Timer 1 von 5 Minuten: noch 4 Minuten. Timer 2 von 10 Minuten: noch 9 Minuten.');
    const ask = run(two, inp('TIMER_STOP'));
    expect(ask.timers).toBe(two.timers);
    expect(ask.say?.text).toBe('Welcher Timer? Sag zum Beispiel «Timer 1 stopp» oder «alle Timer stopp».');
    expect(run(two, inp('TIMER_STOP', 2)).timers.map((t) => t.no)).toEqual([1]);
    expect(run(two, inp('TIMER_STOP', 'alle')).timers).toEqual([]);
    expect(run(two, inp('TIMER_STOP', 'alle')).say?.text).toBe('Alle Timer gestoppt.');
    unchanged(two, inp('TIMER_STOP', 4));
    unchanged(self(2), inp('TIMER_STOP'));
    unchanged(self(2), inp('TIMER_LEFT'));
  });
  it('lässt das Rückgängig-Fenster offen', () => {
    const r = run(self(2), voice('NEXT', undefined, 0));
    expect(run(r, inp('TIMER', 3, 1500)).undo).not.toBeNull();
  });
  it('RESET stoppt alle Timer', () => {
    expect(run(self(2), inp('TIMER', 3), inp('TIMER', 4), { type: 'RESET', at: T() }).timers).toEqual([]);
  });
});

group('v3 Rezeptauswahl (RECIPES / SELECT_RECIPE / choose)', () => {
  const idx = () => catalog().findIndex((c) => c.id === 'testsuppe') + 1;
  it('RECIPES aus Übersicht/Ende/Abbruch → choose mit Liste; zurück mit NO/BACK/CLOSE', () => {
    for (const s0 of [initialState(), finished, cancelled(3)]) {
      const c = run(s0, inp('RECIPES'));
      expect(c.mode.kind).toBe('choose');
      expect(c.say?.text).toMatch(/^Welches Rezept\? 1: Rotes Curry\./);
      for (const i of ['NO', 'BACK', 'CLOSE', 'CANCEL'] as const) expect(run(c, inp(i)).mode).toBe(s0.mode);
    }
  });
  it('mitten im Kochen abgelehnt (kein Fortschritt geht verloren)', () => {
    for (const s0 of NO_CHOOSE) for (const e of [inp('RECIPES'), inp('SELECT_RECIPE', 1)]) {
      const r = run(s0, e);
      expect(r.mode).toBe(s0.mode);
      expect(r.recipe).toBe(RECIPE);
      expect(r.say?.text).toContain('Zuerst das Kochen beenden');
    }
  });
  it('SELECT_RECIPE per Nummer (in choose) oder ID: neues Rezept, Übersicht, alles zurückgesetzt', () => {
    const c = run(initialState(), inp('RECIPES'));
    for (const r of [run(c, inp('SELECT_RECIPE', idx())), run(finished, inp('SELECT_RECIPE', 'testsuppe'))]) {
      expect(r.recipe.id).toBe('testsuppe');
      expect(d(r)).toBe('start');
      expect(r.say?.text).toBe('Testsuppe: 2 Schritte, für 2 Personen. Sag «Start», wenn du bereit bist.');
      expect([r.timers, r.undo, r.quantity, r.list]).toEqual([[], null, null, false]);
    }
  });
  it('neues Rezept gilt für Schritte, Mengen, Hinweise', () => {
    const r = run(initialState(), inp('SELECT_RECIPE', 'testsuppe'), inp('START'));
    expect(r.say?.text).toBe('Schritt 1. Wasser kochen.');
    expect(d(run(r, inp('GOTO', 3)))).toBe('self(1)'); // nur 2 Schritte
    expect(run(r, inp('QUANTITY', 'salz')).say?.text).toBe('Salz: nach Belieben.');
    expect(d(run(r, inp('NEXT'), inp('NEXT')))).toBe('finished');
    expect(hints(run(initialState(), inp('SELECT_RECIPE', 'testsuppe')), 0)).toEqual(['start', 'automatisch', 'wie viel Wasser?']);
    expect(run(r, { type: 'RESET', at: T() }).recipe.id).toBe('testsuppe'); // Reset = Anfang desselben Rezepts
  });
  it('unbekanntes Rezept: abgelehnt bzw. in choose Frage wiederholen', () => {
    unchanged(initialState(), inp('SELECT_RECIPE', 'gibts-nicht'));
    const c = run(initialState(), inp('RECIPES'));
    expect(run(c, inp('SELECT_RECIPE', 99)).mode).toBe(c.mode);
    expect(run(c, inp('NEXT')).feedback?.text).toContain('Bitte antworte: Welches Rezept?');
    expect(hints(c, 0)).toEqual(['Rezept 1', 'Rezept 2', 'zurück']);
    expect(run(c, inp('UNKNOWN')).say?.text).toContain('Welches Rezept?');
  });
});

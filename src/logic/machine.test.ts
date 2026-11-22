import { describe as group, it, expect } from 'vitest';
import {
  reduce, initialState, describe, STEP_COUNT, HINT_TEXT, RECIPE,
  type State, type MachineEvent, type Intent, type Mode,
} from './machine.ts';
import { UNDO_MS, GUIDE_WAIT_MS } from '../config.ts';

let clock = 1_000;
const ev = (type: Intent | 'TICK' | 'RESET', extra: Partial<{ arg: string | number; voice: boolean; at: number }> = {}) =>
  ({ type, at: (clock += 100), ...extra }) as MachineEvent;
const run = (s: State, ...events: MachineEvent[]) => events.reduce(reduce, s);
const at = (mode: Mode): State => ({ ...initialState(), mode });
const self = (step: number): State => at({ kind: 'self', step });
const guided = (step: number, phase: 'reading' | 'working' | 'proposing', until: number | null = null): State =>
  at({ kind: 'guided', step, phase, until });
// Bis zur Frage «Bereit für …?» durchticken
const toProposing = (s: State) => run(s, ev('TICK', { at: 1e12 }), ev('TICK', { at: 2e12 }));

group('Tabelle der Intents', () => {
  it('START: start → self(1)', () => {
    expect(describe(run(initialState(), ev('START')).mode)).toBe('self(1)');
  });
  it('NEXT: Schritt +1', () => {
    expect(describe(run(self(3), ev('NEXT')).mode)).toBe('self(4)');
  });
  it('NEXT im Führungsmodus in proposing = Bestätigung → nächster Schritt vorlesen', () => {
    const s = toProposing(run(self(2), ev('GUIDE_ON')));
    expect(describe(s.mode)).toBe('guided(2,proposing)');
    expect(s.say?.text).toBe('Bereit für Schritt 3?');
    expect(describe(run(s, ev('NEXT')).mode)).toBe('guided(3,reading)');
  });
  it('BACK: Schritt −1', () => {
    expect(describe(run(self(4), ev('BACK')).mode)).toBe('self(3)');
  });
  it('REPEAT: Schritt erneut vorlesen, Zustand bleibt', () => {
    const s = self(4);
    const r = run(s, ev('REPEAT'));
    expect(r.mode).toBe(s.mode);
    expect(r.say?.text).toContain('Schritt 4.');
  });
  it('GOTO(n): direkt zu Schritt n', () => {
    expect(describe(run(self(1), ev('GOTO', { arg: 4 })).mode)).toBe('self(4)');
  });
  it('QUANTITY: Antwort + Einblendung, Zustand bleibt', () => {
    const s = self(2);
    const r = run(s, ev('QUANTITY', { arg: 'kokosmilch' }));
    expect(r.mode).toBe(s.mode);
    expect(r.quantity?.id).toBe('kokosmilch');
    expect(r.say?.text).toBe('Für Kokosmilch brauchst du 400 ml.');
    expect(run(s, ev('QUANTITY', { arg: 'currypaste' })).say?.text).toBe('Für rote Currypaste brauchst du 2 Esslöffel.');
  });
  it('PAUSE: → paused(resumeTo)', () => {
    expect(describe(run(self(5), ev('PAUSE')).mode)).toBe('paused(self(5))');
  });
  it('RESUME: paused → genau derselbe Schritt', () => {
    expect(describe(run(self(5), ev('PAUSE'), ev('RESUME')).mode)).toBe('self(5)');
  });
  it('GUIDE_ON: self(n) → guided(n, reading)', () => {
    expect(describe(run(self(3), ev('GUIDE_ON')).mode)).toBe('guided(3,reading)');
  });
  it('GUIDE_OFF: guided(n, …) → self(n)', () => {
    for (const phase of ['reading', 'working', 'proposing'] as const)
      expect(describe(run(guided(3, phase), ev('GUIDE_OFF')).mode)).toBe('self(3)');
  });
  it('NOT_YET: proposing → working, nach Wartezeit erneut fragen', () => {
    const s = toProposing(guided(2, 'reading', 0));
    const r = run(s, ev('NOT_YET', { at: 5_000 }));
    expect(r.mode).toMatchObject({ kind: 'guided', step: 2, phase: 'working', until: 5_000 + GUIDE_WAIT_MS });
    expect(describe(run(r, ev('TICK', { at: 5_000 + GUIDE_WAIT_MS - 1 })).mode)).toBe('guided(2,working)');
    const asked = run(r, ev('TICK', { at: 5_000 + GUIDE_WAIT_MS }));
    expect(describe(asked.mode)).toBe('guided(2,proposing)');
    expect(asked.say?.text).toBe('Bereit für Schritt 3?');
  });
  it('CANCEL: → confirmCancel; «Ja» → cancelled; «Nein» → zurück', () => {
    const c = run(self(4), ev('CANCEL'));
    expect(describe(c.mode)).toBe('confirmCancel(self(4))');
    expect(describe(run(c, ev('YES')).mode)).toBe('cancelled(4)');
    expect(describe(run(c, ev('NO')).mode)).toBe('self(4)');
  });
  it('UNKNOWN: Zustand ändert sich nie, Rückmeldung «Nicht verstanden»', () => {
    const states = [initialState(), self(3), guided(2, 'working', 9e9), run(self(3), ev('PAUSE')), run(self(3), ev('CANCEL')), at({ kind: 'finished' }), at({ kind: 'cancelled', lastStep: 2 })];
    for (const s of states) {
      const r = run(s, ev('UNKNOWN'));
      expect(r.mode).toBe(s.mode);
      expect(r.feedback).toMatchObject({ kind: 'error', text: 'Nicht verstanden.' });
    }
  });
});

group('Regeln', () => {
  it('nach 2 UNKNOWN in Folge kommt der Touch-Hinweis', () => {
    const r = run(self(3), ev('UNKNOWN'), ev('UNKNOWN'));
    expect(r.feedback).toMatchObject({ kind: 'hint', text: HINT_TEXT });
    expect(r.mode).toEqual({ kind: 'self', step: 3 });
  });
  it('jeder erkannte Intent setzt den Zähler zurück (auch wenn er nichts bewirkt)', () => {
    const r = run(self(1), ev('UNKNOWN'), ev('BACK'), ev('UNKNOWN'));
    expect(r.unknownStreak).toBe(1);
    expect(r.feedback?.kind).toBe('error');
  });
  it('jede erkannte Eingabe wird quittiert: «Verstanden: ‹weiter› → Schritt 4»', () => {
    expect(run(self(3), ev('NEXT')).feedback).toMatchObject({ kind: 'ack', text: 'Verstanden: «weiter» → Schritt 4' });
  });
  it('Schrittwechsel per Sprache öffnet 5 s Rückgängig, «Nein, zurück» stellt den vorigen Zustand her', () => {
    const r = run(self(3), ev('NEXT', { voice: true, at: 10_000 }));
    expect(r.undo).toEqual({ to: { kind: 'self', step: 3 }, until: 10_000 + UNDO_MS });
    expect(describe(run(r, ev('UNDO', { at: 12_000 })).mode)).toBe('self(3)');
    expect(describe(run(r, ev('NO', { at: 12_000 })).mode)).toBe('self(3)');
  });
  it('nach Ablauf des Fensters ist Rückgängig nicht mehr möglich', () => {
    const r = run(self(3), ev('NEXT', { voice: true, at: 10_000 }), ev('UNDO', { at: 10_000 + UNDO_MS }));
    expect(describe(r.mode)).toBe('self(4)');
    expect(r.feedback?.kind).toBe('info');
  });
  it('Schrittwechsel per Touch öffnet kein Rückgängig-Fenster', () => {
    expect(run(self(3), ev('NEXT')).undo).toBeNull();
  });
  it('REPEAT/QUANTITY lassen ein offenes Rückgängig-Fenster bestehen', () => {
    const r = run(self(3), ev('NEXT', { voice: true, at: 10_000 }), ev('REPEAT', { at: 10_500 }));
    expect(r.undo).not.toBeNull();
  });
  it('am letzten Schritt führt NEXT nach finished', () => {
    expect(run(self(STEP_COUNT), ev('NEXT')).mode).toEqual({ kind: 'finished' });
    expect(run(toProposing(guided(STEP_COUNT, 'reading', 0)), ev('NEXT')).mode).toEqual({ kind: 'finished' });
  });
  it('der Countdown schaltet nie selbst weiter, egal wie viel Zeit vergeht', () => {
    let s = guided(2, 'reading', 0);
    for (let t = 1; t < 10; t++) s = reduce(s, { type: 'TICK', at: t * 1e9 });
    expect(describe(s.mode)).toBe('guided(2,proposing)');
  });
  it('Rezeptdaten: mindestens 7 Schritte, Kokosmilch und Currypaste vorhanden', () => {
    expect(STEP_COUNT).toBeGreaterThanOrEqual(7);
    expect(RECIPE.ingredients.map((i) => i.id)).toEqual(expect.arrayContaining(['kokosmilch', 'currypaste']));
  });
});

group('Grenzfälle', () => {
  it('BACK bei Schritt 1 bleibt bei 1 mit Hinweis', () => {
    const s = self(1);
    const r = run(s, ev('BACK'));
    expect(r.mode).toBe(s.mode);
    expect(r.feedback?.text).toContain('schon bei Schritt 1');
  });
  it('NEXT im Zustand paused = RESUME', () => {
    expect(describe(run(self(5), ev('PAUSE'), ev('NEXT')).mode)).toBe('self(5)');
  });
  it('GUIDE_ON im Führungsmodus ändert nichts', () => {
    const s = guided(3, 'working', 9e9);
    const r = run(s, ev('GUIDE_ON'));
    expect(r.mode).toBe(s.mode);
    expect(r.feedback?.text).toContain('schon aktiv');
  });
  it('confirmCancel: nur Ja/Nein, sonst Rückfrage wiederholen', () => {
    const c = run(self(4), ev('CANCEL'));
    for (const t of ['NEXT', 'BACK', 'PAUSE', 'GUIDE_ON', 'START', 'REPEAT', 'CANCEL'] as const) {
      const r = run(c, ev(t));
      expect(r.mode).toBe(c.mode);
      expect(r.say?.text).toBe('Kochen wirklich beenden? Sag Ja oder Nein.');
    }
    expect(run(c, ev('UNKNOWN')).say?.text).toContain('Kochen wirklich beenden?');
  });
  it('«Nein» nach Beenden-Rückfrage im Führungsmodus: Uhr läuft genau dort weiter', () => {
    const s = guided(2, 'working', 50_000);
    const r = run(s, ev('CANCEL', { at: 10_000 }), ev('NO', { at: 13_000 }));
    expect(r.mode).toEqual({ kind: 'guided', step: 2, phase: 'working', until: 53_000 });
  });
  it('Pause im Führungsmodus: Restzeit bleibt erhalten', () => {
    const s = guided(2, 'working', 50_000);
    const r = run(s, ev('PAUSE', { at: 10_000 }), ev('TICK', { at: 99_000 }), ev('RESUME', { at: 100_000 }));
    expect(r.mode).toEqual({ kind: 'guided', step: 2, phase: 'working', until: 140_000 });
  });
  it('Abbrechen aus der Pause und «Nein» kehrt in die Pause zurück', () => {
    const p = run(self(3), ev('PAUSE'));
    expect(run(p, ev('CANCEL'), ev('NO')).mode).toEqual(p.mode);
  });
  it('cancelled: Wiedereinstieg am letzten Schritt', () => {
    const c = run(self(4), ev('CANCEL'), ev('YES'));
    expect(describe(run(c, ev('START')).mode)).toBe('self(4)');
    expect(describe(run(c, ev('RESUME')).mode)).toBe('self(4)');
  });
  it('GOTO ausserhalb des Rezepts wird abgelehnt', () => {
    for (const n of [0, STEP_COUNT + 1, 'x']) expect(describe(run(self(2), ev('GOTO', { arg: n })).mode)).toBe('self(2)');
  });
  it('GOTO und BACK bleiben im Führungsmodus', () => {
    expect(describe(run(guided(3, 'working', 9e9), ev('GOTO', { arg: 6 })).mode)).toBe('guided(6,reading)');
    expect(describe(run(guided(3, 'working', 9e9), ev('BACK')).mode)).toBe('guided(2,reading)');
  });
  it('«Nein» im proposing = Noch nicht', () => {
    expect(describe(run(toProposing(guided(2, 'reading', 0)), ev('NO')).mode)).toBe('guided(2,working)');
  });
  it('«Ja» im proposing = Bestätigung', () => {
    expect(describe(run(toProposing(guided(2, 'reading', 0)), ev('YES')).mode)).toBe('guided(3,reading)');
  });
  it('unpassende Befehle in start/finished ändern nichts', () => {
    for (const s of [initialState(), at({ kind: 'finished' })])
      for (const t of ['PAUSE', 'BACK', 'GUIDE_OFF', 'NOT_YET', 'CANCEL', 'UNDO'] as const)
        expect(run(s, ev(t)).mode).toBe(s.mode);
  });
  it('NOT_YET ausserhalb von proposing ändert nichts', () => {
    const s = guided(2, 'working', 9e9);
    expect(run(s, ev('NOT_YET')).mode).toBe(s.mode);
  });
  it('RESET → Rezeptanfang', () => {
    expect(run(self(5), ev('RESET'))).toEqual(initialState());
  });
});

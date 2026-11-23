// Statisches Mockup (nur Dev): /mockup?s=1..6 zeigt die echte TabletView mit festen Zuständen.
import { reduce, initialState, type MachineEvent, type State } from '../logic/machine.ts';
import { TabletView } from './TabletView.tsx';

const T0 = 1_000_000;
const voice = hear;
function hear(intent: 'NEXT' | 'UNKNOWN' | 'QUANTITY_AMBIGUOUS' | 'PAUSE' | 'GUIDE_ON' | 'START' | 'GOTO', at: number, arg?: string | number): MachineEvent[] {
  return [{ type: 'HEAR', intent, arg, at, delayMs: 1000 }, { type: 'PROCESS', at: at + 1000 }];
}
const build = (...e: MachineEvent[][]): State => e.flat().reduce(reduce, initialState());

const SCENES: [string, State, number][] = [
  ['Selbststeuerung nach «weiter» (Quittung + Rückgängig)', build(voice('START', T0), voice('GOTO', T0 + 3000, 3), voice('NEXT', T0 + 9000)), T0 + 11_000],
  ['Führungsmodus: «Bereit für Schritt 5?»', build(voice('START', T0), voice('GOTO', T0 + 2000, 4), voice('GUIDE_ON', T0 + 4000), [{ type: 'TICK', at: T0 + 99_000 }, { type: 'TICK', at: T0 + 199_000 }]), T0 + 200_000],
  ['Fehler: 2× nicht verstanden → Touch-Hinweis', build(voice('START', T0), voice('GOTO', T0 + 2000, 3), voice('UNKNOWN', T0 + 4000), voice('UNKNOWN', T0 + 8000)), T0 + 9500],
  ['Pause', build(voice('START', T0), voice('GOTO', T0 + 2000, 4), voice('PAUSE', T0 + 9000)), T0 + 14_000],
  ['Rückfrage «Wie viel davon?» (clarify)', build(voice('START', T0), voice('GOTO', T0 + 2000, 6), voice('QUANTITY_AMBIGUOUS', T0 + 9000)), T0 + 10_500],
  ['Verarbeitung läuft (processing)', build(voice('START', T0), voice('GOTO', T0 + 2000, 4), [{ type: 'HEAR', intent: 'NEXT', at: T0 + 9000, delayMs: 1000 }]), T0 + 9300],
];

export function Mockup() {
  const i = Math.min(SCENES.length, Math.max(1, Number(new URLSearchParams(location.search).get('s')) || 1)) - 1;
  const [title, s, now] = SCENES[i];
  document.title = `Mockup ${i + 1}: ${title}`;
  return <TabletView s={s} now={now} connected speaking={false} wake="aktiv" showIngredients={false} toggleIngredients={() => {}} act={() => {}} />;
}

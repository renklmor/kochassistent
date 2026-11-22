import { useEffect, useRef, useState } from 'react';
import { useSync, useServerNow, type Send } from '../sync.ts';
import { RECIPE, STEP_COUNT, describe, stepOf, intentWord, type Intent, type Mode } from '../logic/machine.ts';
import { ACK_MS } from '../config.ts';

// Tastenkürzel des Wizards (nicht aktiv, solange ein Eingabefeld fokussiert ist)
export const WIZARD_KEYS: [string, Intent, string][] = [
  ['→', 'NEXT', 'Weiter'], ['←', 'BACK', 'Zurück'], ['R', 'REPEAT', 'Wiederholen'], ['T', 'START', 'Start'],
  ['P', 'PAUSE', 'Pause'], ['F', 'RESUME', 'Fortsetzen'], ['G', 'GUIDE_ON', 'Führ mich'], ['S', 'GUIDE_OFF', 'Selbst steuern'],
  ['N', 'NOT_YET', 'Noch nicht'], ['C', 'CANCEL', 'Beenden'], ['J', 'YES', 'Ja'], ['K', 'NO', 'Nein'],
  ['U', 'UNDO', 'Nein, zurück'], ['X', 'UNKNOWN', 'Nicht verstanden'],
];
const KEY_CODES: Record<string, string> = { '→': 'ArrowRight', '←': 'ArrowLeft' };

// Welche Äusserungen im aktuellen Zustand etwas bewirken (für Hervorhebung und Vorschläge)
function relevant(m: Mode, undoOpen: boolean): Set<Intent> {
  const r = new Set<Intent>(['UNKNOWN']);
  const add = (...i: Intent[]) => i.forEach((x) => r.add(x));
  switch (m.kind) {
    case 'start': add('START', 'NEXT', 'GUIDE_ON', 'QUANTITY'); break;
    case 'self': add('NEXT', 'BACK', 'REPEAT', 'GOTO', 'QUANTITY', 'PAUSE', 'GUIDE_ON', 'CANCEL'); break;
    case 'guided':
      add('NEXT', 'BACK', 'REPEAT', 'GOTO', 'QUANTITY', 'PAUSE', 'GUIDE_OFF', 'CANCEL');
      if (m.phase === 'proposing') add('YES', 'NOT_YET', 'NO');
      break;
    case 'paused': add('RESUME', 'NEXT', 'QUANTITY', 'CANCEL'); break;
    case 'confirmCancel': add('YES', 'NO'); break;
    case 'finished': add('START', 'QUANTITY'); break;
    case 'cancelled': add('START', 'RESUME', 'QUANTITY'); break;
  }
  if (undoOpen && m.kind !== 'confirmCancel') add('UNDO', 'NO');
  return r;
}

function NoisePlayer() {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const toggle = async () => {
    const a = audio.current!;
    if (playing) { a.pause(); setPlaying(false); return; }
    try { await a.play(); setPlaying(true); setError(''); } catch { setError('public/noise.mp3 fehlt oder kann nicht abgespielt werden.'); }
  };
  return (
    <div className="row center">
      <audio ref={audio} src="/noise.mp3" loop preload="none" />
      <button type="button" onClick={toggle}>{playing ? '■ Küchenlärm stoppen' : '▶ Küchenlärm abspielen'}</button>
      <label>Lautstärke <input type="range" min={0} max={1} step={0.05} defaultValue={0.5} onChange={(e) => { audio.current!.volume = Number(e.target.value); }} /></label>
      {error && <span className="warn">{error}</span>}
    </div>
  );
}

function Session({ meta, send, logCount }: { meta: { participant: string; task: string; autoMode: boolean }; send: Send; logCount: number }) {
  const [armed, setArmed] = useState(false); // Reset braucht einen zweiten Klick innert 3 s
  const reset = () => {
    if (armed) send({ type: 'control', action: 'reset' });
    else setTimeout(() => setArmed(false), 3000);
    setArmed(!armed);
  };
  const task = (t: string) => {
    if (meta.task) send({ type: 'control', action: 'task', value: '' }); // laufende Aufgabe beenden
    if (t !== meta.task) send({ type: 'control', action: 'task', value: t });
  };
  return (
    <section className="panel session">
      <h2>Testsitzung</h2>
      <div className="row center">
        <label>Teilnehmer-ID{' '}
          <select value={meta.participant} onChange={(e) => send({ type: 'control', action: 'participant', value: e.target.value })}>
            <option value="" disabled>wählen</option>
            {['P0', 'P1', 'P2', 'P3', 'P4', 'P5'].map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <button type="button" className={armed ? 'active' : ''} onClick={reset}>{armed ? 'Wirklich? Nochmal klicken' : '⟲ Reset auf Rezeptanfang'}</button>
        <a className="button" href="/api/log.csv" download>⬇ Log als CSV ({logCount})</a>
      </div>
      <div className="row tasks">
        {['T1', 'T2', 'T3', 'T4', 'T5', 'T6'].map((t) => (
          <button type="button" key={t} className={meta.task === t ? 'active' : ''} aria-pressed={meta.task === t} onClick={() => task(t)}>
            {meta.task === t ? `■ ${t} beenden` : `▶ ${t} starten`}
          </button>
        ))}
      </div>
      <label className="row center">
        <input type="checkbox" checked={meta.autoMode} onChange={() => send({ type: 'control', action: 'auto' })} />
        Auto-Modus (echte Erkennung im Tablet-Browser, Wizard kann jederzeit übersteuern)
      </label>
    </section>
  );
}

export function Wizard() {
  const { data, connected, send } = useSync();
  const now = useServerNow(data?.offset ?? 0);
  const act = (intent: Intent, arg?: string | number) => send({ type: 'intent', intent, arg, source: 'wizard-voice' });

  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if ((e.target as HTMLElement).closest('input, select, textarea')) return;
      const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const hit = WIZARD_KEYS.find(([key]) => (KEY_CODES[key] ?? key) === k);
      if (hit) { e.preventDefault(); actRef.current(hit[1]); }
      else if (/^[1-9]$/.test(k) && Number(k) <= STEP_COUNT) { e.preventDefault(); actRef.current('GOTO', Number(k)); }
      else if (k === 'H') { e.preventDefault(); send({ type: 'control', action: 'processing' }); }
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <main className="wizard"><p>{connected ? 'Lade …' : 'Verbinde mit Server …'}</p></main>;
  const { state: s, meta } = data;
  const m = s.mode;
  const step = stepOf(m);
  const undoOpen = !!s.undo && now < s.undo.until;
  const rel = relevant(m, undoOpen);
  const fbFresh = s.feedback && now - s.feedback.at < ACK_MS;
  const keyOf = (i: Intent) => WIZARD_KEYS.find(([, x]) => x === i)?.[0];

  // Funktion statt Komponente: sonst würde React die Buttons bei jedem Tick neu einhängen und Klicks verschlucken
  const intentBtn = (intent: Intent, label: string, arg?: string | number, className = '') => (
    <button type="button" key={label} className={`${className} ${rel.has(intent) ? 'rel' : 'irrelevant'}`} onClick={() => act(intent, arg)}>
      <span className="btn-label">{label}</span>
      {keyOf(intent) && arg === undefined && <kbd>{keyOf(intent)}</kbd>}
    </button>
  );

  return (
    <main className="wizard">
      <section className="panel mirror" aria-label="Tablet-Zustand">
        <h2>Tablet {connected ? '' : '– keine Verbindung!'}</h2>
        <p className="state">{describe(m)}{meta.participant && ` · ${meta.participant}`}{meta.task && ` · ${meta.task}`}</p>
        {step > 0 && <p><strong>Schritt {step}/{STEP_COUNT}:</strong> {RECIPE.steps[step - 1].text}</p>}
        {m.kind === 'guided' && m.until !== null && <p>⏱ {m.phase}: noch {Math.max(0, Math.ceil((m.until - now) / 1000))} s</p>}
        <p className={fbFresh ? 'fresh' : 'stale'}>Rückmeldung: {s.feedback?.text ?? '–'}</p>
        <p>Sagt: «{s.say?.text ?? '–'}»</p>
        <p>Nicht verstanden in Folge: {s.unknownStreak}{undoOpen && ` · Rückgängig offen (${Math.ceil((s.undo!.until - now) / 1000)} s)`}{meta.processing && ' · zeigt «verarbeitet»'}</p>
        <p className="suggest"><strong>Sinnvoll jetzt:</strong> {[...rel].filter((i) => i !== 'UNKNOWN').map((i) => `«${i === 'GOTO' ? 'geh zu Schritt n' : i === 'QUANTITY' ? 'wie viel …?' : intentWord(i)}»`).join(', ')}</p>
      </section>

      <section className="panel controls" aria-label="Intents">
        <div className="intents">
          {intentBtn('NEXT', 'Weiter', undefined, 'primary')}
          {intentBtn('BACK', 'Zurück')}
          {intentBtn('REPEAT', 'Wiederholen')}
          {intentBtn('START', 'Start')}
          {intentBtn('PAUSE', 'Pause')}
          {intentBtn('RESUME', 'Fortsetzen')}
          {intentBtn('GUIDE_ON', 'Führ mich')}
          {intentBtn('GUIDE_OFF', 'Selbst steuern')}
          {intentBtn('NOT_YET', 'Noch nicht')}
          {intentBtn('CANCEL', 'Beenden')}
          {intentBtn('YES', 'Ja')}
          {intentBtn('NO', 'Nein')}
          {intentBtn('UNDO', 'Nein, zurück')}
        </div>
        <button type="button" className="unknown" onClick={() => act('UNKNOWN')}>Nicht verstanden <kbd>X</kbd></button>
        <h3>Geh zu Schritt <small>(Tasten 1–{Math.min(9, STEP_COUNT)})</small></h3>
        <div className="row">
          {RECIPE.steps.map((_, i) => intentBtn('GOTO', String(i + 1), i + 1, i + 1 === step ? 'current' : ''))}
        </div>
        <h3>Wie viel …?</h3>
        <div className="row">
          {RECIPE.ingredients.map((i) => intentBtn('QUANTITY', i.name, i.id))}
        </div>
      </section>

      <section className="panel disturb" aria-label="Störungen">
        <h2>Störungen</h2>
        <div className="row center">
          <button type="button" className={meta.injectArmed ? 'active' : ''} aria-pressed={meta.injectArmed} onClick={() => send({ type: 'control', action: 'inject' })}>
            {meta.injectArmed ? '● Erkennungsfehler scharf (nächstes «weiter» → «wiederholen»)' : 'Erkennungsfehler einspielen'}
          </button>
          <button type="button" className={meta.noiseLeft ? 'active' : ''} aria-pressed={meta.noiseLeft > 0} onClick={() => send({ type: 'control', action: 'noise' })}>
            {meta.noiseLeft ? `● Lärm-Modus: noch ${meta.noiseLeft} Eingabe(n) → «nicht verstanden»` : 'Lärm-Modus'}
          </button>
          <button type="button" className={meta.processing ? 'active' : ''} aria-pressed={meta.processing} onClick={() => send({ type: 'control', action: 'processing' })}>
            Tablet zeigt «verarbeitet» <kbd>H</kbd>
          </button>
        </div>
        <NoisePlayer />
      </section>

      <Session meta={meta} send={send} logCount={data.logCount} />

      <footer className="keys">
        {WIZARD_KEYS.map(([k, , l]) => <span key={k}><kbd>{k}</kbd> {l}</span>)}
        <span><kbd>1–9</kbd> Schritt</span><span><kbd>H</kbd> verarbeitet</span>
      </footer>
    </main>
  );
}

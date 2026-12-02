import { useEffect, useRef, useState } from 'react';
import { useSync, useServerNow, type Send, type Synced } from '../sync.ts';
import { describe, stepOf, hints, type CatalogEntry, type Intent, type Mode } from '../logic/machine.ts';
import { ACK_MS } from '../config.ts';

// Tastenkürzel des Wizards (nicht aktiv, solange ein Eingabefeld fokussiert ist)
export const WIZARD_KEYS: [string, Intent, string][] = [
  ['→', 'NEXT', 'Weiter'], ['←', 'BACK', 'Zurück'], ['R', 'REPEAT', 'Wiederholen'], ['T', 'START', 'Start'],
  ['P', 'PAUSE', 'Pause'], ['F', 'RESUME', 'Fortsetzen'], ['G', 'GUIDE_ON', 'Automatisch'], ['S', 'GUIDE_OFF', 'Selbst steuern'],
  ['N', 'NOT_YET', 'Noch nicht'], ['C', 'CANCEL', 'Beenden'], ['J', 'YES', 'Ja'], ['K', 'NO', 'Nein'],
  ['U', 'UNDO', 'Nein, zurück'], ['W', 'QUANTITY_AMBIGUOUS', 'Wie viel davon?'], ['X', 'UNKNOWN', 'Nicht verstanden'],
  ['Z', 'INGREDIENTS', 'Zutaten'], ['Q', 'CLOSE', 'Schliessen'], ['M', 'TIMER', 'Timer (Schritt)'], ['O', 'TIMER_STOP', 'Timer stopp'],
  ['L', 'TIMER_LEFT', 'Wie lange noch?'], ['A', 'RECIPES', 'Andere Rezepte'],
];
const KEY_CODES: Record<string, string> = { '→': 'ArrowRight', '←': 'ArrowLeft' };

// Welche Äusserungen im aktuellen Zustand etwas bewirken (für Hervorhebung und Vorschläge)
function relevant(m: Mode, undoOpen: boolean, list: boolean, timer: boolean): Set<Intent> {
  const r = new Set<Intent>(['UNKNOWN']);
  const add = (...i: Intent[]) => i.forEach((x) => r.add(x));
  const dialog = m.kind === 'confirmCancel' || m.kind === 'clarify' || m.kind === 'choose';
  if (!dialog) {
    add('INGREDIENTS', 'TIMER');
    if (list) add('CLOSE');
    if (timer) add('TIMER_STOP', 'TIMER_LEFT');
  }
  if (m.kind === 'start' || m.kind === 'finished' || m.kind === 'cancelled') add('RECIPES', 'SELECT_RECIPE');
  switch (m.kind) {
    case 'start': add('START', 'NEXT', 'GUIDE_ON', 'QUANTITY', 'QUANTITY_AMBIGUOUS'); break;
    case 'self': add('NEXT', 'BACK', 'REPEAT', 'GOTO', 'QUANTITY', 'QUANTITY_AMBIGUOUS', 'PAUSE', 'GUIDE_ON', 'CANCEL'); break;
    case 'guided':
      add('NEXT', 'BACK', 'REPEAT', 'GOTO', 'QUANTITY', 'QUANTITY_AMBIGUOUS', 'PAUSE', 'GUIDE_OFF', 'CANCEL');
      if (m.phase === 'proposing') add('YES', 'NOT_YET', 'NO');
      break;
    case 'paused': add('RESUME', 'NEXT', 'REPEAT', 'QUANTITY', 'QUANTITY_AMBIGUOUS', 'CANCEL'); break;
    case 'confirmCancel': add('YES', 'NO', 'REPEAT'); break;
    case 'clarify': add('QUANTITY', 'NO', 'CANCEL', 'REPEAT'); break;
    case 'choose': add('SELECT_RECIPE', 'NO', 'BACK', 'CLOSE', 'REPEAT'); break;
    case 'finished': add('START', 'QUANTITY', 'QUANTITY_AMBIGUOUS'); break;
    case 'cancelled': add('START', 'RESUME', 'QUANTITY', 'QUANTITY_AMBIGUOUS'); break;
  }
  if (undoOpen && m.kind !== 'confirmCancel' && m.kind !== 'clarify') add('UNDO', 'NO');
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

// Notiz hängt am letzten Log-Eintrag; während der Verarbeitung gibt es den Eintrag der Äusserung noch nicht
function Note({ send, disabled }: { send: Send; disabled: boolean }) {
  const [text, setText] = useState('');
  const save = () => { if (text.trim() && !disabled) { send({ type: 'control', action: 'note', value: text.trim() }); setText(''); } };
  return (
    <form className="row note-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <label className="note">Notiz zum letzten Log-Eintrag
        <input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="z. B. sagte «nächste» – keine Regel" />
      </label>
      <button type="submit" disabled={!text.trim() || disabled}>{disabled ? 'warte …' : 'Notiz speichern'}</button>
    </form>
  );
}

// Rezept-Import: Link (Server lädt die Seite) oder eingefügter Text (eigenes JSON, JSON-LD, Seitenquelltext).
// Über HTTP statt WebSocket, weil Seitenquelltexte grösser als die 4 KB einer WebSocket-Nachricht sind.
function Import() {
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async () => {
    setBusy(true); setResult(null);
    try {
      const res = await fetch('/api/recipes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(url.trim() ? { url: url.trim() } : { text }) });
      const d = await res.json();
      if (res.ok) { setResult({ ok: true, text: `Importiert: «${d.title}» (${d.steps} Schritte, ${d.ingredients} Zutaten) – gespeichert als recipes/${d.id}.json` }); setUrl(''); setText(''); }
      else setResult({ ok: false, text: d.error ?? `Fehler ${res.status}` });
    } catch { setResult({ ok: false, text: 'Keine Verbindung zum Server.' }); }
    setBusy(false);
  };
  return (
    <details className="panel import">
      <summary><h2>Rezept importieren</h2></summary>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label>Link zu einer Rezeptseite (z. B. Fooby, Swissmilk, Betty Bossi – Seiten mit schema.org-Rezept)
          <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
        </label>
        <label>… oder einfügen: eigenes Rezept-JSON, JSON-LD oder Seitenquelltext
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} disabled={!!url.trim()} />
        </label>
        <button type="submit" disabled={busy || (!url.trim() && !text.trim())}>{busy ? 'importiere …' : 'Importieren'}</button>
        <p role="status" aria-live="polite" className={result && !result.ok ? 'warn' : ''}>{result?.text}</p>
        <p className="small">Schrittdauer und Zutaten pro Schritt werden aus dem Text geschätzt – danach im Tablet prüfen und bei Bedarf die Datei in <code>recipes/</code> anpassen.</p>
      </form>
    </details>
  );
}

function Session({ meta, send, logCount, noteBlocked, catalog, recipeId }: { meta: { participant: string; task: string }; send: Send; logCount: number; noteBlocked: boolean; catalog: CatalogEntry[]; recipeId: string }) {
  const [armed, setArmed] = useState(false); // Reset braucht einen zweiten Klick innert 3 s
  const disarm = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(disarm.current), []);
  const reset = () => {
    clearTimeout(disarm.current);
    if (armed) send({ type: 'control', action: 'reset' });
    else disarm.current = setTimeout(() => setArmed(false), 3000);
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
          <select value={meta.participant} onChange={(e) => { send({ type: 'control', action: 'participant', value: e.target.value }); e.currentTarget.blur(); /* sonst schluckt das Select die Kürzel */ }}>
            <option value="" disabled>wählen</option>
            {['P0', 'P1', 'P2', 'P3', 'P4', 'P5'].map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <button type="button" className={armed ? 'active' : ''} onClick={reset}>{armed ? 'Wirklich? Nochmal klicken' : '⟲ Reset auf Rezeptanfang'}</button>
        <a className="button" href="/api/log.csv" download>⬇ Log als CSV ({logCount})</a>
      </div>
      <div className="row center">
        <label>Rezept (setzt auf die Übersicht zurück){' '}
          <select value={recipeId} onChange={(e) => { send({ type: 'control', action: 'recipe', value: e.target.value }); e.currentTarget.blur(); }}>
            {catalog.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </label>
        <small>T1–T6 sind für «Rotes Curry» geschrieben.</small>
      </div>
      <div className="row tasks">
        {['T1', 'T2', 'T3', 'T4', 'T5', 'T6'].map((t) => (
          <button type="button" key={t} className={meta.task === t ? 'active' : ''} aria-pressed={meta.task === t} onClick={() => task(t)}>
            {meta.task === t ? `■ ${t} beenden` : `▶ ${t} starten`}
          </button>
        ))}
      </div>
      <Note send={send} disabled={noteBlocked} />
    </section>
  );
}

export function Wizard() {
  const { data, connected, send } = useSync();
  const now = useServerNow(data?.offset ?? 0);
  const act = (intent: Intent, arg?: string | number) => send({ type: 'input', intent, arg, source: 'wizard-voice' });

  const actRef = useRef(act);
  actRef.current = act;
  const dataRef = useRef<Synced | null>(data);
  dataRef.current = data;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if ((e.target as HTMLElement).closest('input, select, textarea')) return;
      const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const hit = WIZARD_KEYS.find(([key]) => (KEY_CODES[key] ?? key) === k);
      if (hit) { e.preventDefault(); actRef.current(hit[1]); }
      else if (/^[1-9]$/.test(k) && dataRef.current) {
        // Ziffer: in der Rezeptauswahl Rezept n, sonst Schritt n
        const { state: st, catalog: c } = dataRef.current;
        const choose = st.mode.kind === 'choose';
        if (Number(k) <= (choose ? c.length : st.recipe.steps.length)) { e.preventDefault(); actRef.current(choose ? 'SELECT_RECIPE' : 'GOTO', Number(k)); }
      }
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <main className="wizard"><p>{connected ? 'Lade …' : 'Verbinde mit Server …'}</p></main>;
  const { state: s, meta, catalog } = data;
  const R = s.recipe;
  const m = s.mode;
  const step = stepOf(m);
  const undoOpen = !!s.undo && now < s.undo.until;
  const rel = relevant(m, undoOpen, s.list, s.timers.length > 0);
  const fbFresh = s.feedback && now - s.feedback.at < ACK_MS;
  const keyOf = (i: Intent) => WIZARD_KEYS.find(([, x]) => x === i)?.[0];

  // Funktion statt Komponente: sonst würde React die Buttons bei jedem Tick neu einhängen und Klicks verschlucken
  const intentBtn = (intent: Intent, label: string, arg?: string | number, className = '', ariaLabel?: string) => (
    <button type="button" key={label} aria-label={ariaLabel} className={`${className} ${rel.has(intent) ? 'rel' : 'irrelevant'}`} onClick={() => act(intent, arg)}>
      <span className="btn-label">{label}</span>
      {keyOf(intent) && arg === undefined && <kbd>{keyOf(intent)}</kbd>}
    </button>
  );

  return (
    <main className="wizard">
      <section className="panel mirror" aria-label="Tablet-Zustand">
        <h2>Tablet {connected ? '' : '– keine Verbindung!'}</h2>
        <p className="state">{describe(m)}{meta.participant && ` · ${meta.participant}`}{meta.task && ` · ${meta.task}`} · {R.title}</p>
        {step > 0 && <p><strong>Schritt {step}/{R.steps.length}:</strong> {R.steps[step - 1].text}</p>}
        {(s.list || s.timers.length > 0) && <p>{s.list && '📋 Zutatenliste offen '}{s.timers.map((t) => `⏱ Timer ${t.no} ${t.label}: noch ${Math.max(0, Math.ceil((t.until - now) / 1000))} s`).join(' · ')}</p>}
        {m.kind === 'guided' && m.until !== null && <p>⏱ {m.phase}: noch {Math.max(0, Math.ceil((m.until - now) / 1000))} s</p>}
        <p className={fbFresh ? 'fresh' : 'stale'}>Rückmeldung: {s.feedback?.text ?? '–'}</p>
        {s.pending && <p className="fresh">⏳ verarbeitet «{s.pending.word}» – noch {Math.max(0, Math.ceil((s.pending.until - now) / 1000))} s (weitere Klicks werden verworfen)</p>}
        <p>Sagt: «{s.say?.text ?? '–'}»</p>
        <p>Nicht verstanden in Folge: {s.unknownStreak}{undoOpen && ` · Rückgängig offen (${Math.ceil((s.undo!.until - now) / 1000)} s)`}</p>
        <p className="suggest"><strong>Tablet zeigt «So kannst du fragen»:</strong> {hints(s, now).map((h) => `«${h}»`).join(' · ')}<br />
          <small>Äusserung ohne passende Regel → «Nicht verstanden» und unten eine Notiz erfassen.</small></p>
      </section>

      <section className="panel controls" aria-label="Intents">
        <div className="intents">
          {intentBtn('NEXT', 'Weiter', undefined, 'primary')}
          {intentBtn('BACK', 'Zurück')}
          {intentBtn('REPEAT', 'Wiederholen')}
          {intentBtn('START', 'Start')}
          {intentBtn('PAUSE', 'Pause')}
          {intentBtn('RESUME', 'Fortsetzen')}
          {intentBtn('GUIDE_ON', 'Automatisch')}
          {intentBtn('GUIDE_OFF', 'Selbst steuern')}
          {intentBtn('NOT_YET', 'Noch nicht')}
          {intentBtn('CANCEL', 'Beenden')}
          {intentBtn('YES', 'Ja')}
          {intentBtn('NO', 'Nein')}
          {intentBtn('UNDO', 'Nein, zurück')}
          {intentBtn('QUANTITY_AMBIGUOUS', 'Wie viel davon?')}
        </div>
        <button type="button" className="unknown" onClick={() => act('UNKNOWN')}>Nicht verstanden <kbd>X</kbd></button>
        <h3>Geh zu Schritt <small>(Tasten 1–{Math.min(9, R.steps.length)})</small></h3>
        <div className="row">
          {R.steps.map((_, i) => intentBtn('GOTO', String(i + 1), i + 1, i + 1 === step ? 'current' : '', `Geh zu Schritt ${i + 1}${i + 1 === step ? ' (aktuell)' : ''}`))}
        </div>
        <h3>Wie viel …?</h3>
        <div className="row">
          {R.ingredients.map((i) => intentBtn('QUANTITY', i.name, i.id))}
        </div>
        <h3>Zutaten und Timer</h3>
        <div className="row">
          {intentBtn('INGREDIENTS', 'Zutaten')}
          {intentBtn('CLOSE', 'Schliessen')}
          {intentBtn('TIMER', 'Timer (Schritt)')}
          {[1, 5, 10, 20].map((n) => intentBtn('TIMER', `Timer ${n} Min.`, n))}
          {intentBtn('TIMER_LEFT', 'Wie lange noch?')}
          {intentBtn('TIMER_STOP', 'Timer stopp')}
          {s.timers.length > 1 && s.timers.map((t) => intentBtn('TIMER_STOP', `Timer ${t.no} stopp`, t.no))}
          {s.timers.length > 1 && intentBtn('TIMER_STOP', 'Alle Timer stopp', 'alle')}
        </div>
        <h3>Rezepte <small>({m.kind === 'choose' ? 'Tasten 1–9 = Rezept' : 'nur in Übersicht, Ende, Abbruch'})</small></h3>
        <div className="row">
          {intentBtn('RECIPES', 'Andere Rezepte')}
          {catalog.map((c, i) => intentBtn('SELECT_RECIPE', `${i + 1}: ${c.title}`, i + 1, c.id === R.id ? 'current' : ''))}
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
          <button type="button" className={meta.slowNext ? 'active' : ''} aria-pressed={meta.slowNext} onClick={() => send({ type: 'control', action: 'slow' })}>
            {meta.slowNext ? '● Langsam: nächste Eingabe braucht 3 s' : 'Langsame Antwort (3 s)'}
          </button>
        </div>
        <NoisePlayer />
      </section>

      <Session meta={meta} send={send} logCount={data.logCount} noteBlocked={!!s.pending || !connected} catalog={catalog} recipeId={R.id} />
      <Import />

      <footer className="keys">
        {WIZARD_KEYS.map(([k, , l]) => <span key={k}><kbd>{k}</kbd> {l}</span>)}
        <span><kbd>1–9</kbd> Schritt</span>
      </footer>
    </main>
  );
}

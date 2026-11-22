import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useSync, useServerNow, type Source } from '../sync.ts';
import { RECIPE, STEP_COUNT, stepOf, ingredient, type Intent, type Mode } from '../logic/machine.ts';
import { ACK_MS, HINT_MS } from '../config.ts';
import { BrowserTTS } from '../speech/BrowserTTS.ts';
import { WizardInput } from '../speech/WizardInput.ts';
import { WebSpeechInput, webSpeechSupported } from '../speech/WebSpeechInput.ts';
import type { SpeechInput } from '../speech/types.ts';

export const TABLET_KEYS: [string, string][] = [
  ['→', 'Weiter / Start'], ['←', 'Zurück'], ['Leertaste', 'Pause / Fortsetzen'], ['R', 'Wiederholen'],
  ['F', 'Führ mich / Selbst steuern'], ['Z', 'Zutaten'], ['U', 'Rückgängig'], ['J / N', 'Ja / Nein'], ['Esc', 'Beenden'],
];

type Act = (intent: Intent, source: Source, arg?: string | number) => void;
// Enter/Leertaste auf einem fokussierten Button lösen ebenfalls click aus, dann mit detail === 0.
const sourceOf = (e: MouseEvent) => (e.detail === 0 ? 'keyboard' : 'touch');

function Btn(p: { label: string; voice?: string; keyHint?: string; className?: string; onPress: (s: Source) => void; autoFocus?: boolean }) {
  return (
    <button type="button" className={p.className} onClick={(e) => p.onPress(sourceOf(e))} autoFocus={p.autoFocus}
      aria-keyshortcuts={p.keyHint && ({ '→': 'ArrowRight', '←': 'ArrowLeft', Leer: 'Space', Esc: 'Escape' }[p.keyHint] ?? p.keyHint)}>
      <span className="btn-label">{p.label}</span>
      {(p.voice || p.keyHint) && (
        <span className="btn-hint">
          {p.voice}{p.keyHint && <kbd aria-hidden="true">{p.keyHint}</kbd>}
        </span>
      )}
    </button>
  );
}

function useWakeLock(enabled: boolean) {
  const [status, setStatus] = useState<'aktiv' | 'aus' | 'nicht verfügbar'>('aus');
  useEffect(() => {
    if (!enabled) return;
    if (!('wakeLock' in navigator)) { setStatus('nicht verfügbar'); return; }
    let lock: WakeLockSentinel | undefined;
    const request = async () => {
      try {
        lock = await navigator.wakeLock.request('screen');
        setStatus('aktiv');
        lock.addEventListener('release', () => setStatus('aus'));
      } catch { setStatus('nicht verfügbar'); } // z. B. ohne HTTPS
    };
    request();
    const onVisible = () => { if (document.visibilityState === 'visible') request(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); lock?.release(); };
  }, [enabled]);
  return status;
}

function StepIngredients({ step }: { step: number }) {
  const ids = RECIPE.steps[step - 1].ingredients;
  if (!ids.length) return null;
  return (
    <ul className="step-ingredients" aria-label="Zutaten für diesen Schritt">
      {ids.map((id) => { const i = ingredient(id)!; return <li key={id}><strong>{i.amount} {i.unit}</strong> {i.name}</li>; })}
    </ul>
  );
}

function AllIngredients() {
  return (
    <ul className="all-ingredients">
      {RECIPE.ingredients.map((i) => <li key={i.id}><strong>{i.amount} {i.unit}</strong> {i.name}</li>)}
    </ul>
  );
}

export function Tablet() {
  const { data, connected, send } = useSync();
  const now = useServerNow(data?.offset ?? 0);
  const [ready, setReady] = useState(false); // erstes Tippen schaltet Ton (iOS) und Wake Lock frei
  const [speaking, setSpeaking] = useState(false);
  const [showIngredients, setShowIngredients] = useState(false);
  const speakingRef = useRef({ now: false, endedAt: 0 });
  const tts = useMemo(() => new BrowserTTS((b) => {
    setSpeaking(b);
    speakingRef.current = { now: b, endedAt: b ? speakingRef.current.endedAt : Date.now() };
  }), []);
  const wake = useWakeLock(ready);

  const act: Act = (intent, source, arg) => send({ type: 'intent', intent, arg, source });
  const s = data?.state;
  const mode: Mode = s?.mode ?? { kind: 'start' };
  const offset = data?.offset ?? 0;

  // Sprachausgabe: jede neue Äusserung genau einmal (nicht beim Neuverbinden wiederholen)
  const sayAt = s?.say?.at;
  useEffect(() => {
    if (ready && s?.say && Date.now() + offset - s.say.at < ACK_MS) tts.speak(s.say.text);
  }, [sayAt, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // Spracheingabe: Wizard (Standard) oder echte Erkennung im Auto-Modus
  const auto = !!data?.meta.autoMode;
  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    if (!ready) return;
    const input: SpeechInput = auto ? new WebSpeechInput() : new WizardInput();
    input.start((intent, arg) => {
      // Die eigene Sprachausgabe nicht als Befehl verstehen (z. B. «Sag ‹weiter› …»); kein Barge-in.
      const sp = speakingRef.current;
      if (sp.now || Date.now() - sp.endedAt < 1000) return;
      actRef.current(intent, 'auto-voice', arg);
    });
    return () => input.stop();
  }, [auto, ready]);

  // Tastenkürzel
  const modeRef = useRef(mode);
  modeRef.current = mode;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const m = modeRef.current;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const map: Record<string, () => void> = {
        ArrowRight: () => act('NEXT', 'keyboard'),
        ArrowLeft: () => act('BACK', 'keyboard'),
        ' ': () => act(m.kind === 'paused' ? 'RESUME' : 'PAUSE', 'keyboard'),
        r: () => act('REPEAT', 'keyboard'),
        f: () => act(m.kind === 'guided' ? 'GUIDE_OFF' : 'GUIDE_ON', 'keyboard'),
        u: () => act('UNDO', 'keyboard'),
        j: () => act('YES', 'keyboard'),
        n: () => act('NO', 'keyboard'),
        s: () => act('START', 'keyboard'),
        Escape: () => act(m.kind === 'confirmCancel' ? 'NO' : 'CANCEL', 'keyboard'),
        z: () => setShowIngredients((v) => !v),
      };
      if (!map[k]) return;
      e.preventDefault(); // Leertaste: kein Scrollen und kein zusätzlicher Button-Klick
      map[k]();
    };
    const up = (e: KeyboardEvent) => { if (e.key === ' ') e.preventDefault(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready) {
    return (
      <main className="tablet splash">
        <h1>Kochassistent</h1>
        <p>{RECIPE.title}</p>
        <button type="button" className="primary big" autoFocus onClick={() => { tts.speak(' '); setReady(true); }}>
          Tippe hier, um zu beginnen
        </button>
        <p className="small">Schaltet Sprachausgabe und «Bildschirm bleibt an» frei.</p>
        {!connected && <p className="small warn" role="alert">Keine Verbindung zum Laptop.</p>}
      </main>
    );
  }

  const fb = s?.feedback;
  const fbFresh = fb && now - fb.at < (fb.kind === 'hint' ? HINT_MS : ACK_MS);
  const polite = fbFresh && (fb.kind === 'ack' || fb.kind === 'info') ? fb.text : '';
  const assertive = fbFresh && (fb.kind === 'error' || fb.kind === 'hint') ? fb.text : '';
  const hint = fbFresh && fb.kind === 'hint';
  const guided = mode.kind === 'guided' || (mode.kind === 'paused' && mode.resumeTo.kind === 'guided');
  const mic = !connected ? 'keine Verbindung' : auto && !webSpeechSupported ? 'Erkennung nicht verfügbar' : speaking ? 'spricht' : mode.kind === 'paused' ? 'pausiert'
    : data?.meta.processing ? 'verarbeitet …' : 'hört zu';
  const undoLeft = s?.undo ? Math.ceil((s.undo.until - now) / 1000) : 0;
  const qty = s?.quantity && now - s.quantity.at < HINT_MS ? ingredient(s.quantity.id) : undefined;
  const step = stepOf(mode);
  const modal = mode.kind === 'confirmCancel'; // Dialog: Hintergrund nicht fokussierbar

  return (
    <div className={`tablet mode-${mode.kind} ${guided ? 'is-guided' : ''}`}>
      <header className="statusbar">
        <span className={`badge ${guided ? 'badge-guided' : 'badge-self'}`}>
          {guided ? '▶ Führungsmodus aktiv' : '✋ Selbst steuern'}
        </span>
        <span className={`mic mic-${mic.split(' ')[0]}`}>🎤 {mic}</span>
        <span className="feedback" role="status" aria-live="polite">{polite}</span>
        <span className="feedback error" role="alert" aria-live="assertive">{assertive}</span>
        <span className="small wake">Bildschirm: {wake === 'aktiv' ? 'bleibt an' : wake}</span>
      </header>

      <main className="content" inert={modal}>
        {mode.kind === 'start' && (
          <section>
            <h1>{RECIPE.title}</h1>
            <p className="lead">{STEP_COUNT} Schritte · für {RECIPE.servings} Personen</p>
            <AllIngredients />
            <p className="lead">Sag «Start» oder tippe auf Start.</p>
            <Btn className="primary big" label="Start" voice="«start»" keyHint="→" onPress={(src) => act('START', src)} />
          </section>
        )}

        {(mode.kind === 'self' || mode.kind === 'guided' || mode.kind === 'paused' || mode.kind === 'confirmCancel') && step > 0 && (
          <section className={mode.kind === 'paused' ? 'dimmed' : ''}>
            <p className="step-no">Schritt {step} von {STEP_COUNT}</p>
            <p className="step-text">{RECIPE.steps[step - 1].text}</p>
            <StepIngredients step={step} />
          </section>
        )}

        {mode.kind === 'guided' && (
          <section className="guide-panel" aria-label="Führungsmodus">
            {mode.phase === 'reading' && <p>🔊 Ich lese den Schritt vor …</p>}
            {mode.phase === 'working' && mode.until !== null && (
              <p>⏱ Arbeite in Ruhe. Ich frage in etwa {Math.max(0, Math.ceil((mode.until - now) / 1000))} s, ob du bereit bist – ich schalte nie von selbst weiter.</p>
            )}
            {mode.phase === 'proposing' && (
              <>
                <p className="lead">{step >= STEP_COUNT ? 'Bist du mit dem letzten Schritt fertig?' : `Bereit für Schritt ${step + 1}?`}</p>
                <div className="row">
                  <Btn className="primary" label="Ja, weiter" voice="«ja»" keyHint="J" onPress={(src) => act('YES', src)} autoFocus />
                  <Btn label="Noch nicht" voice="«noch nicht»" keyHint="N" onPress={(src) => act('NOT_YET', src)} />
                </div>
              </>
            )}
          </section>
        )}

        {mode.kind === 'paused' && (
          <section className="overlay-card" aria-label="Pausiert">
            <p className="lead">⏸ Pausiert bei Schritt {step}</p>
            <Btn className="primary big" label="Fortsetzen" voice="«fortsetzen»" keyHint="Leer" onPress={(src) => act('RESUME', src)} autoFocus />
          </section>
        )}

        {mode.kind === 'finished' && (
          <section>
            <h1>Geschafft! En Guete.</h1>
            <p className="lead">Das {RECIPE.title} ist fertig.</p>
            <Btn label="Rezept neu starten" voice="«start»" onPress={(src) => act('START', src)} />
          </section>
        )}

        {mode.kind === 'cancelled' && (
          <section>
            <h1>Kochen beendet</h1>
            <Btn className="primary big" label={`Bei Schritt ${mode.lastStep} weitermachen`} voice="«start»" keyHint="S" onPress={(src) => act('START', src)} autoFocus />
          </section>
        )}

        {qty && (
          <aside className="quantity" aria-label="Menge">
            <strong>{qty.amount} {qty.unit}</strong> {qty.name}
          </aside>
        )}

        {showIngredients && (
          <aside className="overlay-card" aria-label="Alle Zutaten">
            <h2>Zutaten</h2>
            <AllIngredients />
            <button type="button" onClick={() => setShowIngredients(false)} autoFocus>Schliessen <kbd>Z</kbd></button>
          </aside>
        )}

        {s?.say && <p className="subtitle"><span aria-hidden="true">🔊 </span>«{s.say.text}»</p>}
      </main>

      {mode.kind === 'confirmCancel' && (
        <div className="dialog-backdrop">
          <div role="alertdialog" aria-modal="true" aria-labelledby="cc-title" className="dialog">
            <h2 id="cc-title">Kochen wirklich beenden?</h2>
            <div className="row">
              <Btn className="danger" label="Ja, beenden" voice="«ja»" keyHint="J" onPress={(src) => act('YES', src)} />
              <Btn className="primary" label="Nein, weiterkochen" voice="«nein»" keyHint="N" onPress={(src) => act('NO', src)} autoFocus />
            </div>
          </div>
        </div>
      )}

      {undoLeft > 0 && (
        <div className="undo">
          <Btn label={`Rückgängig (${undoLeft} s)`} voice="«nein, zurück»" keyHint="U" onPress={(src) => act('UNDO', src)} />
        </div>
      )}

      <nav className={`touchbar ${hint ? 'highlight' : ''}`} aria-label="Steuerung" inert={modal}>
        <Btn label="Zurück" voice="«zurück»" keyHint="←" onPress={(src) => act('BACK', src)} />
        <Btn label="Wiederholen" voice="«nochmal»" keyHint="R" onPress={(src) => act('REPEAT', src)} />
        <Btn className="primary" label={mode.kind === 'start' ? 'Start' : 'Weiter'} voice="«weiter»" keyHint="→" onPress={(src) => act('NEXT', src)} />
        {mode.kind === 'paused'
          ? <Btn label="Fortsetzen" voice="«fortsetzen»" keyHint="Leer" onPress={(src) => act('RESUME', src)} />
          : <Btn label="Pause" voice="«pause»" keyHint="Leer" onPress={(src) => act('PAUSE', src)} />}
        <Btn label="Zutaten" voice="«wie viel …?»" keyHint="Z" onPress={() => setShowIngredients((v) => !v)} />
        {guided
          ? <Btn className="guide on" label="Selbst steuern" voice="«selbst steuern»" keyHint="F" onPress={(src) => act('GUIDE_OFF', src)} />
          : <Btn className="guide" label="Führ mich" voice="oder sag «Führ mich»" keyHint="F" onPress={(src) => act('GUIDE_ON', src)} />}
        <Btn className="danger" label="Beenden" voice="«beenden»" keyHint="Esc" onPress={(src) => act('CANCEL', src)} />
      </nav>

      <footer className="keys" aria-label="Tastenkürzel">
        {TABLET_KEYS.map(([k, v]) => <span key={k}><kbd>{k}</kbd> {v}</span>)}
      </footer>
    </div>
  );
}

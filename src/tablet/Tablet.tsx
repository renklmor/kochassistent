// Tablet-Container: Sync, Sprachausgabe, Tastenkürzel, Wake Lock. Die Darstellung steckt in TabletView.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSync, useServerNow } from '../sync.ts';
import { RECIPE, initialState, type Mode } from '../logic/machine.ts';
import { ACK_MS } from '../config.ts';
import { BrowserTTS } from '../speech/BrowserTTS.ts';
import { WizardInput } from '../speech/WizardInput.ts';
import type { SpeechInput } from '../speech/types.ts';
import { TabletView, type Act } from './TabletView.tsx';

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

// Spracheingabe kommt im Wizard-of-Oz über den Server; die Schnittstelle bleibt für eine spätere echte Erkennung.
const speechInput: SpeechInput = new WizardInput();

export function Tablet() {
  const { data, connected, send } = useSync();
  const now = useServerNow(data?.offset ?? 0);
  const [ready, setReady] = useState(false); // erstes Tippen schaltet Ton (iOS) und Wake Lock frei
  const [speaking, setSpeaking] = useState(false);
  const [showIngredients, setShowIngredients] = useState(false);
  const tts = useMemo(() => new BrowserTTS(setSpeaking), []);
  const wake = useWakeLock(ready);

  const act: Act = (intent, source, arg) => send({ type: 'input', intent, arg, source });
  const s = data?.state ?? initialState();
  const offset = data?.offset ?? 0;

  useEffect(() => { speechInput.start(() => {}); return () => speechInput.stop(); }, []);

  // Sprachausgabe: jede neue Äusserung genau einmal (nicht beim Neuverbinden wiederholen)
  const sayAt = s.say?.at;
  useEffect(() => {
    if (ready && s.say && Date.now() + offset - s.say.at < ACK_MS) tts.speak(s.say.text);
  }, [sayAt, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tastenkürzel (Plan 3.6a): in Rückfragen gelten J/N/Esc als Antworten
  const modeRef = useRef<Mode>(s.mode);
  modeRef.current = s.mode;
  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const m = modeRef.current;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const a = (i: Parameters<Act>[0]) => () => actRef.current(i, 'keyboard');
      const dialog = m.kind === 'confirmCancel' || m.kind === 'clarify';
      const map: Record<string, () => void> = {
        ArrowRight: a('NEXT'), ArrowLeft: a('BACK'), r: a('REPEAT'), u: a('UNDO'), j: a('YES'), n: a('NO'),
        ' ': a(m.kind === 'paused' ? 'RESUME' : 'PAUSE'),
        f: a(m.kind === 'guided' ? 'GUIDE_OFF' : 'GUIDE_ON'),
        Escape: a(dialog ? 'NO' : 'CANCEL'),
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
  }, []);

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

  return (
    <TabletView s={s} now={now} connected={connected} speaking={speaking} wake={wake}
      showIngredients={showIngredients} toggleIngredients={() => setShowIngredients((v) => !v)} act={act} />
  );
}

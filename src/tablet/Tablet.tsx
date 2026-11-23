// Tablet-Container: Sync, Sprachausgabe, Tastenkürzel, Wake Lock. Die Darstellung steckt in TabletView.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSync, useServerNow } from '../sync.ts';
import { RECIPE, initialState, type Mode } from '../logic/machine.ts';
import { ACK_MS } from '../config.ts';
import { BrowserTTS } from '../speech/BrowserTTS.ts';
import { WizardInput } from '../speech/WizardInput.ts';
import { WebSpeechInput, webSpeechSupported } from '../speech/WebSpeechInput.ts';
import type { MicState, SpeechInput } from '../speech/types.ts';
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

export function Tablet() {
  const { data, connected, send } = useSync();
  const now = useServerNow(data?.offset ?? 0);
  const [ready, setReady] = useState(false); // erstes Tippen schaltet Ton (iOS) und Wake Lock frei
  const [useMic, setUseMic] = useState(false); // echte Erkennung (Mac-Demo) statt nur Wizard
  const [micState, setMicState] = useState<MicState>('aus');
  const [heard, setHeard] = useState<{ text: string; at: number } | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [showIngredients, setShowIngredients] = useState(false);
  const speakingRef = useRef(false);
  const tts = useMemo(() => new BrowserTTS((on) => { speakingRef.current = on; setSpeaking(on); }), []);
  const wake = useWakeLock(ready);

  const act: Act = (intent, source, arg) => send({ type: 'input', intent, arg, source });
  const s = data?.state ?? initialState();
  const offset = data?.offset ?? 0;

  // Spracheingabe: Wizard (Standard) oder echtes Mikrofon. Der Wizard kann in beiden Fällen eingreifen.
  const inputRef = useRef<SpeechInput | null>(null);
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (!ready) return;
    const input: SpeechInput = useMic ? new WebSpeechInput() : new WizardInput();
    inputRef.current = input;
    input.start((intent, arg, transcript) => {
      setHeard({ text: transcript, at: Date.now() });
      // Lange Sätze ohne Befehl sind Gespräch im Raum (Demo), kein «nicht verstanden»
      if (intent === 'UNKNOWN' && transcript.split(' ').length > 6) return;
      sendRef.current({ type: 'input', intent, arg, source: 'mic-voice', transcript });
    }, { onState: setMicState, onInterim: (text) => setHeard({ text, at: Date.now() }) });
    input.setMuted?.(speakingRef.current); // spricht die App gerade (z. B. Start-Ton), erst danach zuhören
    return () => { input.stop(); inputRef.current = null; setMicState('aus'); };
  }, [ready, useMic]);
  // Während der eigenen Sprachausgabe nicht zuhören, sonst versteht die App sich selbst (kein Barge-in)
  useEffect(() => { inputRef.current?.setMuted?.(speaking); }, [speaking]);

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
        <p className="small">Schaltet Sprachausgabe und «Bildschirm bleibt an» frei. Die Spracherkennung spielt der Wizard.</p>
        {webSpeechSupported && (
          <>
            <button type="button" className="big" onClick={() => { tts.speak(' '); setUseMic(true); setReady(true); }}>
              🎤 Mit Mikrofon starten
            </button>
            <p className="small">Echte Spracherkennung im Browser (Chrome empfohlen, braucht Internet). Der Wizard kann trotzdem eingreifen.</p>
          </>
        )}
        {!connected && <p className="small warn" role="alert">Keine Verbindung zum Laptop.</p>}
      </main>
    );
  }

  return (
    <TabletView s={s} now={now} connected={connected} speaking={speaking} wake={wake}
      mic={useMic ? micState : undefined} heard={heard && Date.now() - heard.at < ACK_MS ? heard.text : ''}
      showIngredients={showIngredients} toggleIngredients={() => setShowIngredients((v) => !v)} act={act} />
  );
}

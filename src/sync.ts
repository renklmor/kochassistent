import { useEffect, useRef, useState } from 'react';
import type { CatalogEntry, Intent, State } from './logic/machine.ts';

export type Source = 'wizard-voice' | 'mic-voice' | 'touch' | 'keyboard';
export type Meta = { participant: string; task: string; injectArmed: boolean; noiseLeft: number; slowNext: boolean };
export type Synced = { state: State; meta: Meta; catalog: CatalogEntry[]; logCount: number; offset: number };
export type Send = (msg:
  | { type: 'input'; intent: Intent; arg?: string | number; source: Source; transcript?: string }
  | { type: 'control'; action: 'reset' | 'participant' | 'task' | 'inject' | 'noise' | 'slow' | 'note' | 'recipe'; value?: string }) => void;

// Server-Adresse: Standard = derselbe Host wie die Seite. Überschreiben mit ?server=host:port
// (wird gespeichert, z. B. für eine spätere native App ohne eigenen Host).
function wsUrl(): string {
  let server: string | null = new URLSearchParams(location.search).get('server');
  try {
    if (server) localStorage.setItem('server', server);
    else server = localStorage.getItem('server');
  } catch { /* privater Modus: nur Query-Parameter */ }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (server && /^wss?:\/\//.test(server)) return `${server.replace(/\/$/, '')}/ws`;
  return `${proto}//${server || location.host}/ws`;
}

export function useSync() {
  const [data, setData] = useState<Synced | null>(null);
  const [connected, setConnected] = useState(false);
  const ws = useRef<WebSocket | null>(null);

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      const s = new WebSocket(wsUrl());
      ws.current = s;
      s.onopen = () => setConnected(true);
      // offset: Uhrdifferenz Server ↔ Gerät, damit Countdowns auf dem Tablet stimmen
      s.onmessage = (m) => { const d = JSON.parse(m.data); setData({ state: d.state, meta: d.meta, catalog: d.catalog ?? [], logCount: d.logCount, offset: d.now - Date.now() }); };
      s.onclose = () => { setConnected(false); if (!stopped) retry = setTimeout(connect, 1000); };
    };
    connect();
    return () => { stopped = true; clearTimeout(retry); ws.current?.close(); };
  }, []);

  const send: Send = (msg) => { if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(msg)); };
  return { data, connected, send };
}

// Server-Zeit, alle `ms` neu gerendert (für Countdown und Ablauf von Quittungen)
export function useServerNow(offset: number, ms = 250): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now + offset;
}

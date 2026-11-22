// Kleiner Sync-Server: hält den Zustand, wendet Events über den gemeinsamen Reducer an,
// verteilt ihn per WebSocket an Tablet und Wizard und schreibt das Log.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { reduce, initialState, describe, INTENTS, type State, type Intent } from '../src/logic/machine.ts';
import { NOISE_INPUTS } from '../src/config.ts';

const DEV = process.argv.includes('--dev');
const PORT = Number(process.env.PORT ?? 5173);
const ROOT = path.resolve(import.meta.dirname, '..');
const SOURCES = ['wizard-voice', 'auto-voice', 'touch', 'keyboard'] as const;
type Source = (typeof SOURCES)[number] | 'system' | 'wizard';

// ---------- Zustand ----------
let state: State = initialState();
const meta = { participant: '', task: '', injectArmed: false, noiseLeft: 0, processing: false, autoMode: false };

// ---------- Log ----------
type LogEntry = {
  time: string; participant: string; task: string; source: Source; requested: string; intent: string;
  arg: string; before: string; after: string; injected: boolean; noiseMode: boolean;
};
const log: LogEntry[] = [];
let session = { file: '', start: 0 };
fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });

function newSession() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  session = { file: path.join(ROOT, 'logs', `${meta.participant || 'ohne-ID'}_${stamp}.json`), start: log.length };
}
newSession();

function record(e: Omit<LogEntry, 'time' | 'participant' | 'task'>) {
  log.push({ time: new Date().toISOString(), participant: meta.participant, task: meta.task, ...e });
  fs.writeFile(session.file, JSON.stringify(log.slice(session.start), null, 1), (err) => err && console.error('Log schreiben fehlgeschlagen:', err));
}

const CSV_COLS = ['time', 'participant', 'task', 'source', 'requested', 'intent', 'arg', 'before', 'after', 'injected', 'noiseMode'] as const;
const csv = () => [CSV_COLS.join(','), ...log.map((e) => CSV_COLS.map((c) => `"${String(e[c]).replace(/"/g, '""')}"`).join(','))].join('\n');

// ---------- Events ----------
function apply(intent: Intent, arg: string | number | undefined, source: (typeof SOURCES)[number]) {
  const voice = source === 'wizard-voice' || source === 'auto-voice';
  let applied: Intent = intent;
  let injected = false;
  const noiseMode = voice && meta.noiseLeft > 0; // Lärm trifft nur Spracheingaben
  if (noiseMode) { applied = 'UNKNOWN'; meta.noiseLeft--; }
  else if (voice && intent === 'NEXT' && meta.injectArmed) { applied = 'REPEAT'; injected = true; meta.injectArmed = false; }
  const before = state;
  state = reduce(state, { type: applied, at: Date.now(), arg, voice });
  meta.processing = false;
  record({ source, requested: intent, intent: applied, arg: arg === undefined ? '' : String(arg), before: describe(before.mode), after: describe(state.mode), injected, noiseMode });
  schedule();
}

// Führungsmodus-Uhr: genau ein Timer, immer aus state.mode.until abgeleitet.
let timer: NodeJS.Timeout | undefined;
function schedule() {
  clearTimeout(timer);
  const m = state.mode;
  if (m.kind !== 'guided' || m.until === null) return;
  timer = setTimeout(() => {
    const before = state;
    state = reduce(state, { type: 'TICK', at: Date.now() });
    if (state !== before) record({ source: 'system', requested: 'TICK', intent: 'TICK', arg: '', before: describe(before.mode), after: describe(state.mode), injected: false, noiseMode: false });
    schedule();
    broadcast();
  }, Math.max(0, m.until - Date.now()));
}

function control(action: string, value: unknown) {
  const v = String(value ?? '');
  const note = (what: string) => record({ source: 'wizard', requested: what, intent: what, arg: v, before: describe(state.mode), after: describe(state.mode), injected: false, noiseMode: false });
  switch (action) {
    case 'inject': meta.injectArmed = !meta.injectArmed; note(meta.injectArmed ? 'INJECT_ARMED' : 'INJECT_DISARMED'); break;
    case 'noise': meta.noiseLeft = meta.noiseLeft ? 0 : NOISE_INPUTS; note(meta.noiseLeft ? 'NOISE_ON' : 'NOISE_OFF'); break;
    case 'processing': meta.processing = !meta.processing; break;
    case 'auto': meta.autoMode = !meta.autoMode; note(meta.autoMode ? 'AUTO_ON' : 'AUTO_OFF'); break;
    case 'participant':
      if (!/^P[0-9]$/.test(v)) return;
      meta.participant = v; newSession(); note('SESSION_START'); break;
    case 'task':
      if (v && !/^T[1-6]$/.test(v)) return;
      note(v ? 'TASK_START' : 'TASK_END'); meta.task = v; break;
    case 'reset': {
      const before = describe(state.mode);
      state = initialState(); meta.injectArmed = false; meta.noiseLeft = 0; meta.processing = false;
      schedule();
      record({ source: 'wizard', requested: 'RESET', intent: 'RESET', arg: '', before, after: describe(state.mode), injected: false, noiseMode: false });
      break;
    }
  }
}

// ---------- WebSocket ----------
const wss = new WebSocketServer({ noServer: true });
const message = () => JSON.stringify({ type: 'state', state, meta, now: Date.now(), logCount: log.length });
function broadcast() { const m = message(); for (const c of wss.clients) c.send(m); }

wss.on('connection', (ws: WebSocket) => {
  ws.send(message());
  ws.on('message', (raw) => {
    let msg: { type?: string; intent?: string; arg?: string | number; source?: string; action?: string; value?: unknown };
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (msg.type === 'intent' && INTENTS.includes(msg.intent as Intent) && SOURCES.includes(msg.source as never)) {
      apply(msg.intent as Intent, msg.arg, msg.source as (typeof SOURCES)[number]);
    } else if (msg.type === 'control' && typeof msg.action === 'string') {
      control(msg.action, msg.value);
    } else return;
    broadcast();
  });
});

// ---------- HTTP ----------
const certDir = path.join(ROOT, 'certs');
const tls = fs.existsSync(path.join(certDir, 'cert.pem')) && fs.existsSync(path.join(certDir, 'key.pem'))
  ? { cert: fs.readFileSync(path.join(certDir, 'cert.pem')), key: fs.readFileSync(path.join(certDir, 'key.pem')) }
  : null;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon',
};
const DIST = path.join(ROOT, 'dist');
function serveStatic(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  let file = path.join(DIST, url);
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (path.extname(url)) { res.writeHead(404).end(); return; }
    file = path.join(DIST, 'index.html'); // SPA: /tablet, /wizard
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

let vite: { middlewares: (req: http.IncomingMessage, res: http.ServerResponse) => void } | undefined;
const handler = (req: http.IncomingMessage, res: http.ServerResponse) => {
  if (req.url?.startsWith('/api/log.csv')) {
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="kochassistent-log.csv"` });
    res.end('﻿' + csv()); // BOM, damit Excel Umlaute richtig liest
    return;
  }
  if (vite) vite.middlewares(req, res); else serveStatic(req, res);
};
const server = tls ? https.createServer(tls, handler) : http.createServer(handler);

server.on('upgrade', (req, socket, head) => {
  if (req.url?.startsWith('/ws')) wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  else if (!DEV) socket.destroy(); // im Dev-Modus übernimmt Vite (HMR)
});

if (DEV) {
  const { createServer } = await import('vite');
  vite = await createServer({ root: ROOT, server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
} else if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('dist/ fehlt – bitte «npm start» verwenden (baut zuerst).');
  process.exit(1);
}

server.listen(PORT, '0.0.0.0', () => {
  const proto = tls ? 'https' : 'http';
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address);
  console.log(`\nKochassistent läuft (${DEV ? 'Entwicklung' : 'Testbetrieb'}, ${tls ? 'HTTPS' : 'HTTP – ohne PWA/Wake Lock auf dem iPad'})`);
  console.log(`  Wizard (Laptop):  ${proto}://localhost:${PORT}/wizard`);
  for (const ip of ips) console.log(`  Tablet:           ${proto}://${ip}:${PORT}/tablet`);
  console.log(`  Log-Datei:        ${path.relative(ROOT, session.file)}\n`);
});

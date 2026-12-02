// Kleiner Sync-Server: hält den Zustand, wendet Events über den gemeinsamen Reducer an,
// verteilt ihn per WebSocket an Tablet und Wizard und schreibt das Log.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { reduce, initialState, describe, ingredient, nextTick, INTENTS, type State, type Intent, type MachineEvent } from '../src/logic/machine.ts';
import { catalog, getRecipe } from '../src/logic/recipe.ts';
import { MIC_PROCESS_MS, NOISE_INPUTS, PROCESS_MS, SLOW_PROCESS_MS, TIMER_MAX_COUNT, TIMER_MAX_MIN } from '../src/config.ts';
import { importRecipe, loadRecipes } from './recipes.ts';

const DEV = process.argv.includes('--dev');
const NO_STATIC = process.argv.includes('--no-static'); // Testbetrieb: nur WebSocket + CSV, kein dist/ nötig
const PORT = Number(process.env.PORT ?? 5173);
const ROOT = path.resolve(import.meta.dirname, '..');
const LOG_DIR = process.env.LOG_DIR ?? path.join(ROOT, 'logs');
const RECIPE_DIR = process.env.RECIPE_DIR ?? path.join(ROOT, 'recipes');
for (const p of loadRecipes(RECIPE_DIR)) console.warn('Rezept übersprungen:', p);
const SOURCES = ['wizard-voice', 'mic-voice', 'touch', 'keyboard'] as const;
type InputSource = (typeof SOURCES)[number];
// Sprache = Wizard-Klick oder echtes Mikrofon: beide laufen über Verarbeitung und Störungen
const isVoice = (s: InputSource) => s === 'wizard-voice' || s === 'mic-voice';
type Source = InputSource | 'system' | 'wizard';

// ---------- Zustand ----------
let state: State = initialState();
const meta = { participant: '', task: '', injectArmed: false, noiseLeft: 0, slowNext: false };
// Störungen, die die wartende Wizard-Eingabe verbraucht hat (gehen bei «discarded» zurück, Plan #15)
let pendingInfo: { source: InputSource; requested: Intent; injected: boolean; noise: boolean; slow: boolean; delayMs: number; transcript: string } | null = null;

// ---------- Log ----------
type LogEntry = {
  time: string; participant: string; task: string; event: string; source: Source; requested: string; intent: string;
  arg: string; before: string; after: string; injected: boolean; noiseMode: boolean; delayMs: number; note: string; transcript: string;
  recipe: string; // ID des Rezepts nach dem Ereignis
};
const log: LogEntry[] = [];
let session = { file: '', start: 0 };
fs.mkdirSync(LOG_DIR, { recursive: true });

function newSession() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  session = { file: path.join(LOG_DIR, `${meta.participant || 'ohne-ID'}_${stamp}.json`), start: log.length };
}
newSession();

// synchron: mehrere asynchrone Schreibvorgänge auf dieselbe Datei könnten sich überholen (Log ist klein)
const save = () => { try { fs.writeFileSync(session.file, JSON.stringify(log.slice(session.start), null, 1)); } catch (err) { console.error('Log schreiben fehlgeschlagen:', err); } };

type Rec = Pick<LogEntry, 'event' | 'source' | 'requested'> & Partial<Omit<LogEntry, 'time' | 'participant' | 'task'>>;
function record(e: Rec, before: State = state) {
  log.push({
    time: new Date().toISOString(), participant: meta.participant, task: meta.task,
    intent: e.requested, arg: '', before: describe(before.mode), after: describe(state.mode),
    injected: false, noiseMode: false, delayMs: 0, note: '', transcript: '', recipe: state.recipe.id, ...e,
  });
  save();
}

const CSV_COLS = ['time', 'participant', 'task', 'event', 'source', 'requested', 'intent', 'arg', 'before', 'after', 'injected', 'noiseMode', 'delayMs', 'note', 'transcript', 'recipe'] as const; // neue Spalten nur hinten anfügen (Auswertungen)
// Führendes ' verhindert, dass Excel Zellen wie «=…» als Formel ausführt
const cell = (v: unknown) => { const t = String(v); return `"${(/^[=+\-@\t\r]/.test(t) ? "'" + t : t).replace(/"/g, '""')}"`; };
const csv = () => [CSV_COLS.join(','), ...log.map((e) => CSV_COLS.map((c) => cell(e[c])).join(','))].join('\n');

// ---------- Ereignisse ----------
const step = (e: MachineEvent) => { state = reduce(state, e); };
const argStr = (arg: unknown) => (arg === undefined ? '' : String(arg));

function input(intent: Intent, arg: string | number | undefined, source: InputSource, transcript = '') {
  const before = state;
  if (isVoice(source)) {
    if (state.pending) { record({ event: 'dropped', source, requested: intent, arg: argStr(arg), transcript }); return; }
    // Störungen wirken beim Klick (Plan #3); nur Wizard-Eingaben (B8)
    let applied = intent, injected = false;
    const noise = meta.noiseLeft > 0;
    if (noise) { applied = 'UNKNOWN'; meta.noiseLeft--; }
    else if (intent === 'NEXT' && meta.injectArmed) { applied = 'REPEAT'; injected = true; meta.injectArmed = false; }
    const slow = meta.slowNext;
    meta.slowNext = false;
    const delayMs = slow ? SLOW_PROCESS_MS : source === 'mic-voice' ? MIC_PROCESS_MS : PROCESS_MS;
    step({ type: 'HEAR', intent: applied, arg: noise ? undefined : arg, at: Date.now(), delayMs });
    pendingInfo = { source, requested: intent, injected, noise, slow, delayMs, transcript };
    record({ event: 'heard', source, requested: intent, intent: applied, arg: argStr(arg), injected, noiseMode: noise, delayMs, transcript }, before);
  } else {
    if (state.pending && pendingInfo) {
      const p = pendingInfo;
      if (p.injected) meta.injectArmed = true;
      if (p.noise) meta.noiseLeft++;
      if (p.slow) meta.slowNext = true;
      record({ event: 'discarded', source: p.source, requested: p.requested, intent: state.pending.intent, arg: argStr(state.pending.arg), injected: p.injected, noiseMode: p.noise, transcript: p.transcript });
      pendingInfo = null;
    }
    step({ type: 'INPUT', intent, arg, at: Date.now() });
    record({ event: 'input', source, requested: intent, arg: argStr(arg) }, before);
  }
  schedule();
}

// Genau zwei Timer, aus dem Zustand abgeleitet: pending.until → PROCESS, nextTick (Führungsmodus/Küchentimer) → TICK.
let processTimer: NodeJS.Timeout | undefined;
let tickTimer: NodeJS.Timeout | undefined;
function schedule() {
  clearTimeout(processTimer);
  clearTimeout(tickTimer);
  const p = state.pending;
  if (p) processTimer = setTimeout(() => {
    const before = state;
    const info = pendingInfo;
    step({ type: 'PROCESS', at: Date.now() });
    pendingInfo = null;
    record({ event: 'executed', source: info?.source ?? 'wizard-voice', requested: info?.requested ?? p.intent, intent: p.intent, arg: argStr(p.arg), injected: !!info?.injected, noiseMode: !!info?.noise, delayMs: info?.delayMs ?? 0, transcript: info?.transcript ?? '' }, before);
    schedule();
    broadcast();
  }, Math.max(0, p.until - Date.now()));
  const due = nextTick(state);
  if (due !== null) tickTimer = setTimeout(() => {
    const before = state;
    step({ type: 'TICK', at: Date.now() });
    if (state !== before) record({ event: 'tick', source: 'system', requested: 'TICK' }, before);
    schedule();
    broadcast();
  }, Math.max(0, due - Date.now()));
}

function control(action: string, v: string) {
  const ctl = (what: string, extra: Partial<LogEntry> = {}) => record({ event: 'control', source: 'wizard', requested: what, arg: v, ...extra });
  switch (action) {
    case 'inject': meta.injectArmed = !meta.injectArmed; ctl(meta.injectArmed ? 'INJECT_ARMED' : 'INJECT_DISARMED'); break;
    case 'noise': meta.noiseLeft = meta.noiseLeft ? 0 : NOISE_INPUTS; ctl(meta.noiseLeft ? 'NOISE_ON' : 'NOISE_OFF'); break;
    case 'slow': meta.slowNext = !meta.slowNext; ctl(meta.slowNext ? 'SLOW_ON' : 'SLOW_OFF'); break;
    case 'participant':
      if (!/^P[0-5]$/.test(v)) return false;
      meta.participant = v; newSession(); ctl('SESSION_START'); break;
    case 'task':
      if (v && !/^T[1-6]$/.test(v)) return false;
      if (v) { meta.task = v; ctl('TASK_START'); } else { ctl('TASK_END'); meta.task = ''; } // beide Zeilen tragen die Aufgabe
      break;
    case 'note': {
      const text = v.trim();
      if (!text || text.length > 500) return false;
      // Notiz hängt am letzten Eintrag der Sitzung; ohne Eintrag ein eigener (Plan #10)
      const last = log.length > session.start ? log[log.length - 1] : undefined;
      if (last) { last.note = last.note ? `${last.note} | ${text}` : text; save(); }
      else record({ event: 'note', source: 'wizard', requested: 'NOTE', note: text });
      break;
    }
    case 'recipe': { // Wizard wählt das Rezept vor der Sitzung (beginnt in der Übersicht)
      const r = getRecipe(v);
      if (!r) return false;
      const before = state;
      state = initialState(r); pendingInfo = null;
      schedule();
      record({ event: 'control', source: 'wizard', requested: 'RECIPE' }, before);
      break;
    }
    case 'reset': {
      const before = state;
      state = initialState(state.recipe); pendingInfo = null;
      meta.injectArmed = false; meta.noiseLeft = 0; meta.slowNext = false;
      schedule();
      record({ event: 'control', source: 'wizard', requested: 'RESET' }, before);
      break;
    }
    default: return false;
  }
  return true;
}

// Prüft eine Eingabe gegen Plan 4 (Vertrauensgrenze: alles aus dem Netz)
function validInput(m: { intent?: unknown; arg?: unknown; source?: unknown; transcript?: unknown }): boolean {
  if (!INTENTS.includes(m.intent as Intent) || !SOURCES.includes(m.source as InputSource)) return false;
  if (m.intent === 'UNKNOWN' && !isVoice(m.source as InputSource)) return false;
  // Erkannter Wortlaut nur vom Mikrofon, kurz
  if (m.transcript !== undefined && (m.source !== 'mic-voice' || typeof m.transcript !== 'string' || m.transcript.length > 200)) return false;
  const int = (max: number) => Number.isInteger(m.arg) && (m.arg as number) >= 1 && (m.arg as number) <= max;
  if (m.intent === 'GOTO') return int(state.recipe.steps.length);
  if (m.intent === 'QUANTITY') return typeof m.arg === 'string' && !!ingredient(m.arg, state.recipe);
  if (m.intent === 'SELECT_RECIPE') return int(catalog().length) || (typeof m.arg === 'string' && !!getRecipe(m.arg));
  if (m.intent === 'TIMER') return m.arg === undefined || int(TIMER_MAX_MIN);
  if (m.intent === 'TIMER_STOP') return m.arg === undefined || m.arg === 'alle' || int(TIMER_MAX_COUNT);
  return m.arg === undefined;
}

// ---------- WebSocket ----------
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
const message = () => JSON.stringify({ type: 'state', state, meta, catalog: catalog(), now: Date.now(), logCount: log.length });
function broadcast() { const m = message(); for (const c of wss.clients) c.send(m); }

wss.on('connection', (ws: WebSocket) => {
  ws.send(message());
  ws.on('error', (err) => console.warn('WebSocket-Fehler:', err.message)); // z. B. Nachricht > maxPayload; ohne Handler stürzt der Server ab
  ws.on('message', (raw) => {
    let msg: { type?: unknown; intent?: unknown; arg?: unknown; source?: unknown; transcript?: unknown; action?: unknown; value?: unknown };
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'input' && validInput(msg)) {
      input(msg.intent as Intent, msg.arg as string | number | undefined, msg.source as InputSource, (msg.transcript as string | undefined) ?? '');
    } else if (msg.type === 'control' && typeof msg.action === 'string' && (msg.value === undefined || typeof msg.value === 'string')) {
      if (!control(msg.action, msg.value ?? '')) return;
    } else return;
    broadcast();
  });
});

// ---------- HTTP ----------
const certDir = path.join(ROOT, 'certs');
const tls = !NO_STATIC && fs.existsSync(path.join(certDir, 'cert.pem')) && fs.existsSync(path.join(certDir, 'key.pem'))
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

// Rezept-Import (Wizard): nur JSON-Body – ein Formular einer fremden Seite kann so nicht ohne CORS-Freigabe posten.
const IMPORT_MAX_BYTES = 4_000_000;
function postRecipe(req: http.IncomingMessage, res: http.ServerResponse) {
  const reply = (status: number, body: object) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body)); };
  if (!String(req.headers['content-type']).startsWith('application/json')) { reply(415, { error: 'Nur JSON.' }); return; }
  let size = 0;
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => { size += c.length; if (size > IMPORT_MAX_BYTES) { reply(413, { error: 'Zu gross.' }); req.destroy(); } else chunks.push(c); });
  req.on('end', async () => {
    if (size > IMPORT_MAX_BYTES) return;
    let body: { text?: unknown; url?: unknown };
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {}; } catch { reply(400, { error: 'Kein gültiges JSON.' }); return; }
    try {
      const r = await importRecipe(RECIPE_DIR, body);
      if (typeof r === 'string') { reply(400, { error: r }); return; }
      record({ event: 'control', source: 'wizard', requested: 'IMPORT', arg: r.id });
      broadcast();
      reply(200, { id: r.id, title: r.title, steps: r.steps.length, ingredients: r.ingredients.length });
    } catch (err) { console.error('Import fehlgeschlagen:', err); reply(500, { error: 'Speichern fehlgeschlagen.' }); }
  });
}

let vite: { middlewares: (req: http.IncomingMessage, res: http.ServerResponse) => void } | undefined;
const handler = (req: http.IncomingMessage, res: http.ServerResponse) => {
  if (req.url?.startsWith('/api/log.csv')) {
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="kochassistent-log.csv"` });
    res.end('﻿' + csv()); // BOM, damit Excel Umlaute richtig liest
    return;
  }
  if (req.url === '/api/recipes' && req.method === 'POST') { postRecipe(req, res); return; }
  if (vite) vite.middlewares(req, res); else if (NO_STATIC) res.writeHead(404).end(); else serveStatic(req, res);
};
const server = tls ? https.createServer(tls, handler) : http.createServer(handler);

server.on('upgrade', (req, socket, head) => {
  if (req.url?.startsWith('/ws')) wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  else if (!DEV) socket.destroy(); // im Dev-Modus übernimmt Vite (HMR)
});

if (DEV) {
  const { createServer } = await import('vite');
  vite = await createServer({ root: ROOT, server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
} else if (!NO_STATIC && !fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('dist/ fehlt – bitte «npm start» verwenden (baut zuerst).');
  process.exit(1);
}

server.listen(PORT, NO_STATIC ? '127.0.0.1' : '0.0.0.0', () => {
  const proto = tls ? 'https' : 'http';
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address);
  console.log(`\nKochassistent läuft (${DEV ? 'Entwicklung' : 'Testbetrieb'}, ${tls ? 'HTTPS' : 'HTTP – ohne PWA/Wake Lock auf dem iPad'})`);
  const port = (server.address() as { port: number }).port; // PORT=0 → freier Port (Tests)
  console.log(`  Wizard (Laptop):  ${proto}://localhost:${port}/wizard`);
  for (const ip of ips) console.log(`  Tablet:           ${proto}://${ip}:${port}/tablet`);
  console.log(`  Log-Datei:        ${session.file}\n`);
});

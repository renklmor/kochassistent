// End-to-End: T1–T6 je dreimal (Wizard-Sprache, nur Touch, nur Tastatur) gegen einen laufenden Server.
// Tablet = headless Chrome (DevTools-Protokoll), Wizard = WebSocket-Client mit denselben Nachrichten wie /wizard.
// Aufruf: npm run dev (anderes Terminal), dann  node scripts/e2e.mjs [http://localhost:5173]
// Chrome-Pfad: Umgebungsvariable CHROME (Standard: macOS-Installation).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const BASE = (process.argv[2] ?? 'http://localhost:5173').replace(/\/$/, '');
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEBUG_PORT = 9400 + Math.floor(Math.random() * 500);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Tablet: minimaler CDP-Treiber ----------
async function openTablet() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'koch-e2e-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, '--autoplay-policy=no-user-gesture-required'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    try { target = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?about:blank`, { method: 'PUT' })).json(); } catch { await wait(200); }
  }
  if (!target) throw new Error(`Chrome nicht gestartet (${CHROME})`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.on('message', (m) => {
    const d = JSON.parse(m);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description);
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${BASE}/tablet` });
  await wait(1500);
  const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.result?.value;
  const KEYS = { ArrowRight: ['ArrowRight', 39], ArrowLeft: ['ArrowLeft', 37], ' ': ['Space', 32], Escape: ['Escape', 27], Enter: ['Enter', 13], Tab: ['Tab', 9] };
  const t = {
    errors,
    eval: evaluate,
    text: (sel) => evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.innerText.replace(/\\s+/g, ' ').trim()).join(' | ')`),
    has: (sel) => evaluate(`!!document.querySelector(${JSON.stringify(sel)})`),
    // Klick wie ein Finger (Maus-Ereignis an der Button-Position, detail = 1 → Quelle «touch»)
    click: async (label, exact = true) => {
      const pos = await evaluate(`(() => { const want = ${JSON.stringify(label)};
        const b = [...document.querySelectorAll('button')].find((b) => { const l = (b.querySelector('.btn-label') ?? b).textContent.trim(); return ${exact} ? l === want : l.startsWith(want); });
        if (!b) return null; const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      if (!pos) throw new Error(`Button «${label}» nicht gefunden`);
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: pos[0], y: pos[1], button: 'left', clickCount: 1 });
      await wait(250);
    },
    key: async (key) => {
      const [code, keyCode] = KEYS[key] ?? [`Key${key.toUpperCase()}`, key.toUpperCase().charCodeAt(0)];
      const text = key === 'Enter' ? '\r' : key.length === 1 ? key : undefined;
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, text });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
      await wait(250);
    },
    close: () => { ws.close(); chrome.kill(); },
  };
  return t;
}

// ---------- Wizard: dieselben Nachrichten wie /wizard ----------
async function openWizard() {
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws`);
  let last;
  ws.on('message', (d) => { last = JSON.parse(String(d)); });
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
  const send = (m) => ws.send(JSON.stringify(m));
  const w = {
    state: () => last.state,
    voice: async (intent, arg) => { send({ type: 'input', intent, arg, source: 'wizard-voice' }); await wait(150); },
    ctl: async (action, value) => { send({ type: 'control', action, value }); await wait(100); },
    // bis die simulierte Verarbeitung (1 s) vorbei ist
    idle: async () => { const end = Date.now() + 5000; do await wait(100); while (last.state.pending && Date.now() < end); await wait(300); },
    say: async (intent, arg) => { await w.voice(intent, arg); await w.idle(); },
    close: () => ws.close(),
  };
  return w;
}

// ---------- Prüfungen ----------
let failures = 0;
let checks = 0;
const results = [];
function check(ok, what) {
  checks++;
  if (!ok) { failures++; console.log(`    ✗ ${what}`); }
  return ok;
}
async function rowsSinceReset() {
  const csv = await (await fetch(`${BASE}/api/log.csv`)).text();
  const [head, ...lines] = csv.replace(/^﻿/, '').split('\n');
  const cols = head.split(',');
  const rows = lines.map((l) => Object.fromEntries((l.match(/"(?:[^"]|"")*"/g) ?? []).map((c, i) => [cols[i], c.slice(1, -1).replace(/""/g, '"')])));
  return rows.slice(rows.map((r) => r.requested).lastIndexOf('RESET') + 1);
}

const t = await openTablet();
const w = await openWizard();
const step = async () => Number((await t.text('.step-no')).match(/Schritt (\d+)/i)?.[1] ?? 0);
const mode = () => w.state().mode;

try {
  await t.click('Tippe hier, um zu beginnen');

  // Je Modalität: wie die Testperson Start, Weiter usw. auslöst
  const M = {
    voice: { start: () => w.say('START'), next: () => w.say('NEXT'), source: 'wizard-voice' },
    touch: { start: () => t.click('Start'), next: () => t.click('Weiter ›'), source: 'touch' },
    keyboard: { start: () => t.key('ArrowRight'), next: () => t.key('ArrowRight'), source: 'keyboard' },
  };

  const TASKS = {
    async T1(m, how) {
      await how.start();
      await w.ctl('inject');
      await w.voice('NEXT');
      check((await t.text('.feedback')).includes('«wiederholen»'), 'Erkennungsfehler: «Gehört: «wiederholen»» sichtbar');
      await w.idle();
      check((await step()) === 1, 'nach Erkennungsfehler weiterhin Schritt 1');
      for (let i = 0; i < 3; i++) await how.next();
      check((await step()) === 4, 'Korrektur bis Schritt 4');
      // Falscher Schrittwechsel per Sprache → Rückgängig in der jeweiligen Modalität
      await w.say('NEXT');
      check((await step()) === 5, 'Wizard «weiter» → Schritt 5');
      if (m === 'voice') await w.say('UNDO');
      else if (m === 'touch') await t.click('Rückgängig', false);
      else await t.key('u');
      check((await step()) === 4, 'Rückgängig → zurück zu Schritt 4');
    },
    async T2(m, how) {
      // «Wie viel davon?» schon in der Übersicht
      await w.say('QUANTITY_AMBIGUOUS');
      check(await t.has('[role=alertdialog]'), 'Rückfrage in der Übersicht');
      if (m === 'voice') await w.say('QUANTITY', 'kokosmilch');
      else if (m === 'touch') await t.click('Kokosmilch');
      else await t.key('Enter'); // erste Option hat den Fokus
      check(!(await t.has('[role=alertdialog]')) && (await t.text('.quantity')).includes('Kokosmilch'), 'Kokosmilch gewählt und eingeblendet');
      await how.start();
      if (m === 'voice') { await w.say('QUANTITY', 'currypaste'); }
      else if (m === 'touch') { await t.click('Zutaten'); await t.click('2 Esslöffel rote Currypaste'); await t.click('Schliessen', false); }
      else { await t.key('z'); await t.key('Tab'); await t.key('Enter'); await t.key('z'); } // Kokosmilch hat den Fokus, Tab → Currypaste
      check((await t.text('.quantity')).includes('Currypaste'), 'Currypaste-Menge eingeblendet');
      // Rückfrage bei Schritt 6 bietet die Zutaten des Schritts an
      await w.say('GOTO', 6);
      await w.say('QUANTITY_AMBIGUOUS');
      check((await t.text('[role=alertdialog]')).includes('Zwiebel'), 'Rückfrage bei Schritt 6 nennt Zwiebel');
      if (m === 'voice') await w.say('NO');
      else if (m === 'touch') await t.click('Nein');
      else await t.key('Escape');
      check(!(await t.has('[role=alertdialog]')) && (await step()) === 6, '«Nein» schliesst die Rückfrage, Schritt 6 bleibt');
    },
    async T3(m, how) {
      await how.start();
      await w.ctl('noise');
      await w.say('NEXT');
      await w.say('NEXT');
      check((await t.text('.feedback.error')).includes('schlecht'), 'Touch-Hinweis nach 2× nicht verstanden');
      check(await t.has('.touchbar.highlight'), 'Touch-Leiste hervorgehoben');
      check((await step()) === 1, 'Lärm ändert den Schritt nicht');
      await how.next();
      check((await step()) === 2, 'danach Weiter → Schritt 2');
    },
    async T4(m, how) {
      await how.start();
      await how.next();
      if (m === 'voice') await w.say('PAUSE');
      else if (m === 'touch') await t.click('Pause');
      else await t.key(' ');
      check(await t.has('.mode-paused'), 'Pause sichtbar');
      if (m === 'voice') await w.say('RESUME');
      else if (m === 'touch') await t.click('Fortsetzen');
      else await t.key(' ');
      check(!(await t.has('.mode-paused')) && (await step()) === 2 && mode().kind === 'self', 'Fortsetzen → gleicher Schritt, Selbststeuerung');
      if (m === 'voice') {
        await w.say('GUIDE_ON');
        await w.say('PAUSE');
        await wait(1500);
        await w.say('RESUME');
        check(mode().kind === 'guided' && (await step()) === 2, 'Pause im Führungsmodus → zurück in den Führungsmodus');
      }
    },
    async T5(m, how) {
      await how.start();
      await w.say('GOTO', 4); // kurzer Schritt: wenig Wartezeit bis «Bereit für Schritt 5?»
      if (m === 'voice') await w.say('GUIDE_ON');
      else if (m === 'touch') await t.click('Automatisch');
      else await t.key('f');
      check((await t.text('.mode')).includes('Ich führe dich'), 'Modus-Anzeige: Führungsmodus');
      const end = Date.now() + 30_000;
      while (!(mode().kind === 'guided' && mode().phase === 'proposing') && Date.now() < end) await wait(250);
      await wait(300);
      check((await t.text('.guide-panel')).includes('Bereit für Schritt 5'), '«Bereit für Schritt 5?» erscheint');
      check((await t.text('.mode')).includes('Bestätigung'), 'Modus-Anzeige: wartet auf Bestätigung');
      if (m === 'voice') await w.say('YES');
      else if (m === 'touch') await t.click('Ja, weiter');
      else await t.key('j');
      check((await step()) === 5 && mode().kind === 'guided', '«Ja» → Schritt 5, Führungsmodus bleibt');
      if (m === 'voice') await w.say('GUIDE_OFF');
      else if (m === 'touch') await t.click('Selbst steuern');
      else await t.key('f');
      check((await t.text('.mode')).includes('Du steuerst selbst') && (await step()) === 5, 'Selbst steuern bei Schritt 5');
    },
    async T6(m, how) {
      await how.start();
      await how.next();
      const cancel = () => (m === 'voice' ? w.say('CANCEL') : m === 'touch' ? t.click('Beenden') : t.key('Escape'));
      await cancel();
      check((await t.text('[role=alertdialog]')).includes('wirklich beenden'), 'Beenden-Rückfrage');
      if (m === 'voice') await w.say('NO');
      else if (m === 'touch') await t.click('Nein, weiterkochen');
      else await t.key('n');
      check(!(await t.has('[role=alertdialog]')) && (await step()) === 2, '«Nein» → weiter bei Schritt 2');
      await cancel();
      if (m === 'voice') await w.say('YES');
      else if (m === 'touch') await t.click('Ja, beenden');
      else await t.key('j');
      check((await t.text('.content')).includes('Kochen beendet'), '«Ja» → Kochen beendet');
    },
  };

  for (const [task, run] of Object.entries(TASKS)) {
    for (const [m, how] of Object.entries(M)) {
      await w.ctl('reset');
      await wait(300);
      const before = failures;
      console.log(`${task} · ${m}`);
      try { await run(m, how); } catch (e) { check(false, `Abbruch: ${e.message}`); }
      // Log: jede Eingabe der Testperson trägt die Quelle dieser Modalität
      const rows = await rowsSinceReset();
      const own = rows.filter((r) => r.event === 'input');
      if (m === 'voice') check(own.length === 0 && rows.some((r) => r.event === 'executed' && r.source === 'wizard-voice'), 'Log: nur wizard-voice');
      else check(own.length > 0 && own.every((r) => r.source === how.source), `Log: alle Eingaben mit source=${how.source} (${own.map((r) => r.source).join(',')})`);
      results.push([task, m, failures === before]);
    }
  }
  check(t.errors.length === 0, `keine Fehler in der Browser-Konsole (${t.errors.join(' / ')})`);
} finally {
  await w.ctl('reset');
  w.close();
  t.close();
}

console.log('\n        voice  touch  keyboard');
for (const task of ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']) {
  console.log(`  ${task}    ${['voice', 'touch', 'keyboard'].map((m) => (results.find((r) => r[0] === task && r[1] === m)?.[2] ? '✓' : '✗').padEnd(7)).join('')}`);
}
console.log(`\n${checks - failures}/${checks} Prüfungen bestanden`);
process.exit(failures ? 1 : 0);

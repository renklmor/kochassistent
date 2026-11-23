// Startet den echten Server (Testbetrieb, freier Port, eigenes Log-Verzeichnis) und steuert ihn per WebSocket.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

let proc: ChildProcess;
let port = 0;
let ws: WebSocket;
let last: any; // letzte Zustandsnachricht
const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koch-log-'));

const send = (m: object) => ws.send(JSON.stringify(m));
const voice = (intent: string, arg?: unknown) => send({ type: 'input', intent, arg, source: 'wizard-voice' });
const mic = (intent: string, transcript: string, arg?: unknown) => send({ type: 'input', intent, arg, source: 'mic-voice', transcript });
const touch = (intent: string, arg?: unknown) => send({ type: 'input', intent, arg, source: 'touch' });
const ctl = (action: string, value?: string) => send({ type: 'control', action, value });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Wartet, bis die Wizard-Eingabe verarbeitet ist (statt knapper fester Pausen)
const processed = async (max = 4000) => { const end = Date.now() + max; await sleep(50); while (last.state.pending && Date.now() < end) await sleep(25); await sleep(50); };
const csv = async () => (await fetch(`http://localhost:${port}/api/log.csv`)).text();
const rows = async () => {
  const [head, ...lines] = (await csv()).split('\n'); // fetch().text() entfernt das BOM
  const cols = head.split(',');
  return lines.map((l) => Object.fromEntries((l.match(/"(?:[^"]|"")*"/g) ?? []).map((c, i) => [cols[i], c.slice(1, -1).replace(/""/g, '"')])));
};
// Nur die Einträge seit dem letzten Reset
const since = async () => { const r = await rows(); return r.slice(r.map((x) => x.requested).lastIndexOf('RESET') + 1); };

beforeAll(async () => {
  proc = spawn(process.execPath, ['server/index.ts', '--no-static'], { env: { ...process.env, PORT: '0', LOG_DIR: logDir }, cwd: path.resolve(import.meta.dirname, '..') });
  port = await new Promise<number>((resolve, reject) => {
    proc.stdout!.on('data', (d) => { const m = /localhost:(\d+)/.exec(String(d)); if (m) resolve(Number(m[1])); });
    proc.on('exit', (c) => reject(new Error(`Server beendet (${c})`)));
  });
  ws = new WebSocket(`ws://localhost:${port}/ws`);
  ws.on('message', (d) => { last = JSON.parse(String(d)); });
  await new Promise((r) => ws.once('open', r));
}, 15_000);
afterAll(() => { ws?.close(); proc?.kill(); fs.rmSync(logDir, { recursive: true, force: true }); });
beforeEach(async () => { ctl('reset'); await sleep(50); touch('START'); await sleep(50); });

describe('Server', () => {
  it('Wizard-Eingabe: erst «verarbeitet» (pending), nach 1 s ausgeführt', async () => {
    voice('NEXT');
    await sleep(100);
    expect(last.state.pending?.intent).toBe('NEXT');
    expect(last.state.mode).toMatchObject({ kind: 'self', step: 1 });
    await processed();
    expect(last.state.pending).toBeNull();
    expect(last.state.mode).toMatchObject({ kind: 'self', step: 2 });
    const r = await since();
    expect(r.map((x) => x.event)).toEqual(['input', 'heard', 'executed']);
    expect(r[2]).toMatchObject({ source: 'wizard-voice', requested: 'NEXT', delayMs: '1000', before: expect.stringContaining('1'), after: expect.stringContaining('2') });
  });

  it('langsam: nächste Eingabe 3 s, danach wieder 1 s', async () => {
    ctl('slow');
    await sleep(50);
    expect(last.meta.slowNext).toBe(true);
    voice('NEXT');
    await sleep(1500);
    expect(last.state.pending).not.toBeNull();
    await processed();
    expect(last.state.mode.step).toBe(2);
    expect(last.meta.slowNext).toBe(false);
    expect((await since()).find((x) => x.event === 'executed')?.delayMs).toBe('3000');
  });

  it('zweite Wizard-Eingabe während Verarbeitung: dropped', async () => {
    voice('NEXT');
    await sleep(50);
    voice('BACK');
    await processed();
    expect(last.state.mode.step).toBe(2);
    expect((await since()).map((x) => x.event)).toEqual(['input', 'heard', 'dropped', 'executed']);
  });

  it('Touch verwirft wartende Wizard-Eingabe (discarded) und gibt ihre Störung zurück', async () => {
    ctl('inject');
    await sleep(50);
    voice('NEXT');
    await sleep(50);
    expect(last.meta.injectArmed).toBe(false);
    touch('REPEAT');
    await sleep(1300); // verworfene Eingabe darf auch später nicht mehr ausgeführt werden
    expect(last.meta.injectArmed).toBe(true);
    expect(last.state.mode.step).toBe(1);
    const r = await since();
    expect(r.map((x) => x.event)).toEqual(['input', 'control', 'heard', 'discarded', 'input']);
    expect(r[3]).toMatchObject({ requested: 'NEXT', intent: 'REPEAT', injected: 'true' });
  });

  it('falsch erkannt: «weiter» wird einmal zu «wiederholen»', async () => {
    ctl('inject');
    voice('NEXT');
    await processed();
    expect(last.state.mode.step).toBe(1);
    expect((await since()).find((x) => x.event === 'executed')).toMatchObject({ requested: 'NEXT', intent: 'REPEAT', injected: 'true' });
  });

  it('Lärm trifft nur Wizard-Eingaben, genau 2', async () => {
    ctl('noise');
    await sleep(50);
    touch('NEXT');
    await sleep(50);
    expect(last.state.mode.step).toBe(2);
    expect(last.meta.noiseLeft).toBe(2);
    voice('NEXT'); await processed();
    voice('NEXT'); await processed();
    expect(last.state.mode.step).toBe(2);
    expect(last.meta.noiseLeft).toBe(0);
    voice('NEXT'); await processed();
    expect(last.state.mode.step).toBe(3);
    const exec = (await since()).filter((x) => x.event === 'executed');
    expect(exec.map((x) => [x.intent, x.noiseMode])).toEqual([['UNKNOWN', 'true'], ['UNKNOWN', 'true'], ['NEXT', 'false']]);
  }, 10_000);

  it('Mikrofon: wie Sprache (UNKNOWN erlaubt, Störungen wirken), kurze Verarbeitung, Wortlaut im Log', async () => {
    mic('UNKNOWN', 'äh was');
    await sleep(600);
    ctl('inject');
    mic('NEXT', 'weiter bitte');
    await sleep(100);
    expect(last.state.pending?.intent).toBe('REPEAT');
    await processed();
    const exec = (await since()).filter((x) => x.event === 'executed');
    expect(exec.map((x) => [x.source, x.intent, x.transcript, x.delayMs])).toEqual([['mic-voice', 'UNKNOWN', 'äh was', '300'], ['mic-voice', 'REPEAT', 'weiter bitte', '300']]);
    const n = (await rows()).length;
    send({ type: 'input', intent: 'NEXT', source: 'touch', transcript: 'x' }); // Wortlaut nur vom Mikrofon
    mic('NEXT', 'x'.repeat(201));
    await sleep(100);
    expect((await rows()).length).toBe(n);
  });

  it('verwirft ungültige Nachrichten', async () => {
    const n = (await rows()).length;
    touch('UNKNOWN');
    voice('GOTO', 99);
    voice('QUANTITY', 'gibtsnicht');
    touch('NEXT', 'x');
    send({ type: 'input', intent: 'NEXT', source: 'hacker' });
    ctl('participant', 'P9');
    ctl('task', 'T7');
    ws.send('kein json');
    await sleep(100);
    expect((await rows()).length).toBe(n);
  });

  it('Lärm und langsam gehen bei discarded ebenfalls zurück', async () => {
    ctl('noise'); ctl('slow');
    await sleep(50);
    voice('NEXT');
    await sleep(100);
    expect([last.meta.noiseLeft, last.meta.slowNext]).toEqual([1, false]);
    touch('REPEAT');
    await sleep(100);
    expect([last.meta.noiseLeft, last.meta.slowNext]).toEqual([2, true]);
  });

  it('Reset während Verarbeitung: keine spätere Ausführung', async () => {
    voice('NEXT');
    await sleep(100);
    ctl('reset');
    await sleep(1300);
    expect(last.state.mode.kind).toBe('start');
    expect((await since()).filter((x) => x.event === 'executed')).toEqual([]);
  });

  it('Führungsmodus: TICK-Timer läuft und wird geloggt', async () => {
    touch('GUIDE_ON');
    await sleep(50);
    const until = last.state.mode.until;
    expect(last.state.mode).toMatchObject({ kind: 'guided', phase: 'reading' });
    await sleep(Math.max(0, until - last.now) + 300); // Vorlesezeit des Schritts
    expect(last.state.mode.phase).toBe('working');
    expect((await since()).at(-1)).toMatchObject({ event: 'tick', source: 'system' });
  }, 15_000);

  it('Nachricht > 4 KB bringt den Server nicht zum Absturz', async () => {
    const big = new WebSocket(`ws://localhost:${port}/ws`);
    await new Promise((r) => big.once('open', r));
    big.send('x'.repeat(5000));
    await new Promise((r) => big.once('close', r));
    expect(proc.exitCode).toBeNull();
    expect((await fetch(`http://localhost:${port}/api/log.csv`)).ok).toBe(true);
  });

  // läuft zuletzt: setzt Teilnehmer und Aufgabe (Reset setzt die bewusst nicht zurück)
  it('Notiz hängt am letzten Eintrag; CSV-Kopf und Formel-Schutz', async () => {
    ctl('participant', 'P3');
    ctl('task', 'T1');
    touch('NEXT');
    ctl('note', '=sagte «nächste»');
    ctl('note', 'x'.repeat(501)); // zu lang: verworfen
    await sleep(100);
    const bytes = new Uint8Array(await (await fetch(`http://localhost:${port}/api/log.csv`)).arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM für Excel
    expect((await csv()).startsWith('time,participant,task,event,source,requested,intent,arg,before,after,injected,noiseMode,delayMs,note')).toBe(true);
    const r = (await rows()).at(-1)!;
    const task = (await rows()).find((x) => x.requested === 'TASK_START');
    expect(task).toMatchObject({ task: 'T1', note: '' }); // Aufgabe nicht als Notiz verschluckt
    expect(last.meta.task).toBe('T1');
    expect(r).toMatchObject({ participant: 'P3', task: 'T1', event: 'input', source: 'touch', note: "'=sagte «nächste»" });
    const files = fs.readdirSync(logDir).filter((f) => f.startsWith('P3_'));
    expect(files.length).toBe(1);
    expect(JSON.parse(fs.readFileSync(path.join(logDir, files[0]), 'utf8')).at(-1).note).toBe('=sagte «nächste»');
  });
});

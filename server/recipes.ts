// Rezepte auf der Festplatte (Ordner recipes/) und Import per URL.
// Vertrauensgrenze: Dateien und Netz-Inhalte gehen immer durch validateRecipe/parseImport.
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { addRecipe, parseImport, slug, getRecipe, validateRecipe, type Recipe } from '../src/logic/recipe.ts';

export const FETCH_LIMITS = { bytes: 3_000_000, timeoutMs: 8000, redirects: 3 };

// Lädt alle recipes/*.json; ungültige Dateien werden gemeldet und übersprungen (der Server startet trotzdem).
export function loadRecipes(dir: string): string[] {
  const problems: string[] = [];
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const id = slug(f.replace(/\.json$/, ''));
    try {
      const r = validateRecipe(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), id);
      if (typeof r === 'string') problems.push(`${f}: ${r}`); else addRecipe(r);
    } catch (e) { problems.push(`${f}: ${(e as Error).message}`); }
  }
  return problems;
}

// Speichert ein importiertes Rezept als neue Datei: ID nur [a-z0-9-] (kein Pfad), nie überschreiben.
export function saveRecipe(dir: string, r: Recipe): Recipe {
  let id = r.id;
  for (let k = 2; getRecipe(id) || fs.existsSync(path.join(dir, `${id}.json`)); k++) id = `${r.id}-${k}`;
  const saved = { ...r, id };
  const { id: _omit, ...data } = saved; // ID = Dateiname
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(data, null, 2), { flag: 'wx' });
  addRecipe(saved);
  return saved;
}

// ---------- SSRF-Schutz ----------
// Geprüft wird die Adresse, mit der wirklich verbunden wird (lookup-Hook) – so helfen weder
// DNS-Rebinding noch Weiterleitungen auf interne Adressen.
const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]] as const) blocked.addSubnet(a, p, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const v4mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4mapped) return isPublicAddress(v4mapped[1]);
  const fam = net.isIP(ip);
  return fam !== 0 && !blocked.check(ip, fam === 4 ? 'ipv4' : 'ipv6');
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;
function safeLookup(host: string, opts: dns.LookupOptions, cb: LookupCb) {
  dns.lookup(host, { ...opts, all: true }, (err, addrs) => {
    if (err) return cb(err, '');
    const list = (addrs as dns.LookupAddress[]).filter((a) => isPublicAddress(a.address));
    if (!list.length) return cb(Object.assign(new Error('Adresse im lokalen Netz – nicht erlaubt'), { code: 'EBLOCKED' }), '');
    if (opts.all) cb(null, list); else cb(null, list[0].address, list[0].family);
  });
}

export function fetchPage(url: string, redirects = FETCH_LIMITS.redirects): Promise<string> {
  return new Promise((resolve, reject) => {
    let u: URL;
    try { u = new URL(url); } catch { return reject(new Error('Ungültige Adresse.')); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return reject(new Error('Nur http(s)-Adressen.'));
    if (u.username || u.password) return reject(new Error('Adressen mit Zugangsdaten sind nicht erlaubt.'));
    if (net.isIP(u.hostname.replace(/^\[|\]$/g, '')) && !isPublicAddress(u.hostname.replace(/^\[|\]$/g, ''))) return reject(new Error('Adresse im lokalen Netz – nicht erlaubt.'));
    const get = u.protocol === 'https:' ? https.get : http.get;
    const req = get(u, {
      lookup: safeLookup as unknown as typeof dns.lookup,
      timeout: FETCH_LIMITS.timeoutMs,
      headers: { 'User-Agent': 'Mozilla/5.0 (Kochassistent-Prototyp)', Accept: 'text/html,application/json,application/ld+json' },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error('Zu viele Weiterleitungen.'));
        return fetchPage(new URL(res.headers.location, u).href, redirects - 1).then(resolve, reject);
      }
      if (status !== 200) { res.resume(); return reject(new Error(`Seite antwortet mit Status ${status}.`)); }
      let size = 0;
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > FETCH_LIMITS.bytes) { req.destroy(); reject(new Error('Seite ist zu gross.')); } else chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung beim Laden.')));
    req.on('error', (e) => reject((e as NodeJS.ErrnoException).code === 'EBLOCKED' ? new Error('Adresse im lokalen Netz – nicht erlaubt.') : e));
  });
}

// Import: entweder Text (JSON / JSON-LD / Seitenquelltext) oder eine URL. Gibt das gespeicherte Rezept oder einen Fehler zurück.
export async function importRecipe(dir: string, body: { text?: unknown; url?: unknown }): Promise<Recipe | string> {
  let text: string, source = '';
  if (typeof body.url === 'string' && body.url.trim()) {
    source = body.url.trim().slice(0, 300);
    try { text = await fetchPage(source); } catch (e) {
      return `${(e as Error).message} Tipp: Seite im Browser öffnen, Quelltext (Cmd+Alt+U) kopieren und unten einfügen.`;
    }
  } else if (typeof body.text === 'string') text = body.text;
  else return 'Link oder Text fehlt.';
  const probe = parseImport(text, 'probe', source);
  if (typeof probe === 'string') return probe;
  return saveRecipe(dir, { ...probe, id: slug(probe.title) });
}

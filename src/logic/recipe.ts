// Rezepte: Typ, Prüfung (Vertrauensgrenze für Dateien und Importe), Bibliothek und Import
// aus eigenem JSON, schema.org/Recipe (JSON-LD) oder dem Quelltext einer Rezeptseite.
// Rein (kein fs, kein Netz) – der Server liest Dateien und lädt URLs, siehe server/recipes.ts.
import curry from '../data/recipe.json' with { type: 'json' };

export type Ingredient = { id: string; name: string; amount: number | null; unit: string };
export type Step = { text: string; durationSec: number; ingredients: string[] };
export type Recipe = {
  id: string; title: string; servings: number; source?: string;
  clarifyFallback: string[]; ingredients: Ingredient[]; steps: Step[];
};
export type CatalogEntry = { id: string; title: string };

export const LIMITS = { title: 120, text: 600, name: 80, unit: 30, steps: 60, ingredients: 80, stepSec: 6 * 3600 };
const DEFAULT_STEP_SEC = 120; // Importe ohne Zeitangabe im Schritt

export const fold = (t: string) => t.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
export const slug = (t: string) => fold(t).normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'rezept';

// Ganze Wörter (Mehrzahl erlaubt), Umlaute gefaltet: «reis» trifft nicht «Preis», «oel» nicht «Joel».
// Gemeinsam genutzt von der Spracherkennung (keywords.ts) und der Zuordnung Zutat ↔ Schritt beim Import.
// `exact` (z. B. die ID «oel») zählt auch kurz; sonstige Wörter erst ab 4 Buchstaben.
export function wordsRe(words: string[], exact: string[] = []): RegExp | null {
  const clean = (x: string) => fold(x).replace(/[^a-z0-9]/g, '');
  const w = [...new Set([...exact.map(clean).filter((x) => x.length > 1), ...words.map(clean).filter((x) => x.length > 3)])];
  return w.length ? new RegExp(`\\b(${w.join('|')})(e|en|n|s)?\\b`) : null;
}
export const ingredientRe = (i: Ingredient) => wordsRe(i.name.split(/[\s-]+/), i.id.replace(/-\d+$/, '').split('-'));

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

// Prüft und normalisiert ein Rezept aus unsicherer Quelle. Gibt das Rezept oder eine Fehlermeldung (Deutsch) zurück.
export function validateRecipe(raw: unknown, id: string): Recipe | string {
  if (!raw || typeof raw !== 'object') return 'Kein Rezept-Objekt.';
  const r = raw as Record<string, unknown>;
  const title = str(r.title, LIMITS.title);
  if (!title) return 'Titel fehlt.';
  if (!Array.isArray(r.ingredients) || r.ingredients.length < 2) return 'Mindestens 2 Zutaten nötig.';
  if (r.ingredients.length > LIMITS.ingredients) return `Höchstens ${LIMITS.ingredients} Zutaten.`;
  if (!Array.isArray(r.steps) || r.steps.length < 1) return 'Mindestens 1 Schritt nötig.';
  if (r.steps.length > LIMITS.steps) return `Höchstens ${LIMITS.steps} Schritte.`;

  const ingredients: Ingredient[] = [];
  for (const [n, x] of (r.ingredients as unknown[]).entries()) {
    const i = (x ?? {}) as Record<string, unknown>;
    const name = str(i.name, LIMITS.name);
    if (!name) return `Zutat ${n + 1}: Name fehlt.`;
    const amount = i.amount === null || i.amount === undefined ? null : Number(i.amount);
    if (amount !== null && !(Number.isFinite(amount) && amount > 0 && amount < 100_000)) return `Zutat ${n + 1}: Menge ungültig.`;
    let iid = typeof i.id === 'string' && /^[a-z0-9-]{1,40}$/.test(i.id) ? i.id : slug(name);
    for (let k = 2; ingredients.some((o) => o.id === iid); k++) iid = `${slug(name)}-${k}`;
    ingredients.push({ id: iid, name, amount, unit: str(i.unit, LIMITS.unit) });
  }
  const ids = new Set(ingredients.map((i) => i.id));

  const steps: Step[] = [];
  for (const [n, x] of (r.steps as unknown[]).entries()) {
    const s = (x ?? {}) as Record<string, unknown>;
    const text = str(s.text, LIMITS.text);
    if (!text) return `Schritt ${n + 1}: Text fehlt.`;
    const durationSec = Number(s.durationSec ?? DEFAULT_STEP_SEC);
    if (!(Number.isFinite(durationSec) && durationSec > 0 && durationSec <= LIMITS.stepSec)) return `Schritt ${n + 1}: Dauer ungültig.`;
    const ing = Array.isArray(s.ingredients) ? s.ingredients : [];
    const bad = ing.find((v) => typeof v !== 'string' || !ids.has(v));
    if (bad !== undefined) return `Schritt ${n + 1}: unbekannte Zutat «${String(bad).slice(0, 40)}».`;
    steps.push({ text, durationSec: Math.round(durationSec), ingredients: [...new Set(ing as string[])] });
  }

  // Rückfrage «Wie viel davon?» braucht mindestens 2 Optionen
  const fb = Array.isArray(r.clarifyFallback) ? (r.clarifyFallback as unknown[]).filter((v): v is string => typeof v === 'string' && ids.has(v)) : [];
  const clarifyFallback = fb.length >= 2 ? [...new Set(fb)].slice(0, 4) : ingredients.slice(0, 3).map((i) => i.id);
  const servings = Number(r.servings);
  const source = str(r.source, 300);
  return {
    id, title, servings: Number.isInteger(servings) && servings > 0 && servings < 100 ? servings : 4,
    ...(source && { source }), clarifyFallback, ingredients, steps,
  };
}

// ---------- Bibliothek ----------
// Das Standardrezept (Testaufgaben T1–T6) ist eingebaut; weitere kommen vom Server (Ordner recipes/).
export const DEFAULT_RECIPE = validateRecipe(curry, 'rotes-curry') as Recipe;
const library = new Map<string, Recipe>([[DEFAULT_RECIPE.id, DEFAULT_RECIPE]]);
export const addRecipe = (r: Recipe) => { if (r.id !== DEFAULT_RECIPE.id) library.set(r.id, r); };
export const getRecipe = (id: string) => library.get(id);
export const catalog = (): CatalogEntry[] => [...library.values()].map((r) => ({ id: r.id, title: r.title }));

// ---------- Import ----------
const UNITS = ['g', 'kg', 'mg', 'ml', 'cl', 'dl', 'l', 'el', 'tl', 'msp', 'prise', 'prisen', 'stück', 'stk', 'bund', 'becher', 'dose', 'dosen',
  'pck', 'päckchen', 'packung', 'zehe', 'zehen', 'scheibe', 'scheiben', 'tasse', 'tassen', 'handvoll', 'esslöffel', 'teelöffel', 'zweig', 'zweige', 'blatt', 'blätter'];
const FRACTIONS: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
const decode = (t: string) => t.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));

// «400 ml Kokosmilch», «1 1/2 EL Öl», «½ TL Salz», «2-3 Zwiebeln, gehackt», «Salz»
export function parseIngredientLine(line: string): { name: string; amount: number | null; unit: string } {
  let t = decode(line).replace(/\s+/g, ' ').trim();
  let amount: number | null = null;
  const num = t.match(/^(\d+(?:[.,]\d+)?)?\s*(\d+\/\d+|[½¼¾⅓⅔])?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*/);
  if (num && (num[1] || num[2])) {
    const whole = num[1] ? Number(num[1].replace(',', '.')) : 0;
    const frac = num[2] ? (FRACTIONS[num[2]] ?? Number(num[2].split('/')[0]) / Number(num[2].split('/')[1])) : 0;
    amount = Math.round((whole + frac) * 100) / 100 || null;
    t = t.slice(num[0].length);
  }
  let unit = '';
  const u = t.match(/^([A-Za-zÄÖÜäöü]+)\.?(\s+|$)/);
  if (u && UNITS.includes(u[1].toLowerCase())) { unit = u[1]; t = t.slice(u[0].length); }
  const name = t.split(/,|\(/)[0].trim() || t.trim();
  return { name: name || line.trim(), amount, unit };
}

// «10 Minuten», «ca. 1 Std.», «2–3 Min.» im Schritttext → Sekunden
export function durationFromText(text: string): number | null {
  const m = text.match(/(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*(\d+(?:[.,]\d+)?))?\s*(std|stunde|stunden|min|minute|minuten|sek|sekunden)\b/i);
  if (!m) return null;
  const n = Number((m[2] ?? m[1]).replace(',', '.'));
  const unit = m[3].toLowerCase();
  return Math.round(n * (unit.startsWith('std') || unit.startsWith('stunde') ? 3600 : unit.startsWith('sek') ? 1 : 60));
}

function findRecipeNode(node: unknown, depth = 0): Record<string, unknown> | null {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  if (Array.isArray(node)) { for (const n of node) { const f = findRecipeNode(n, depth + 1); if (f) return f; } return null; }
  const o = node as Record<string, unknown>;
  const type = o['@type'];
  if (type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'))) return o;
  return findRecipeNode(o['@graph'], depth + 1) ?? findRecipeNode(o.mainEntity, depth + 1);
}

function instructionTexts(v: unknown, depth = 0): string[] {
  if (depth > 4 || v === null || v === undefined) return [];
  if (typeof v === 'string') return decode(v).split(/\n+|(?<=\.)\s+(?=\d+\.\s)/).map((s) => s.replace(/^\d+\.\s*/, '').trim()).filter(Boolean);
  if (Array.isArray(v)) return v.flatMap((x) => instructionTexts(x, depth + 1));
  const o = v as Record<string, unknown>;
  if (o.itemListElement) return instructionTexts(o.itemListElement, depth + 1); // HowToSection
  return instructionTexts(o.text ?? o.name, depth + 1);
}

// schema.org/Recipe → eigenes Format. Zutaten-Bezug pro Schritt und Dauer werden aus dem Schritttext geschätzt.
export function fromJsonLd(node: Record<string, unknown>, source = ''): unknown {
  const lines = (Array.isArray(node.recipeIngredient) ? node.recipeIngredient : Array.isArray(node.ingredients) ? node.ingredients : [])
    .filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, LIMITS.ingredients);
  const ingredients = lines.map(parseIngredientLine);
  // IDs vergeben wie bei der Prüfung (Schritte brauchen sie für den Zutaten-Bezug)
  const draft = validateRecipe({ title: 'x', ingredients, steps: [{ text: 'x' }] }, 'x');
  const withIds = typeof draft === 'string' ? [] : draft.ingredients;
  const texts = instructionTexts(node.recipeInstructions).slice(0, LIMITS.steps);
  const yieldNum = Number(String(Array.isArray(node.recipeYield) ? node.recipeYield[0] : node.recipeYield ?? '').match(/\d+/)?.[0]);
  return {
    title: decode(String(node.name ?? '')),
    servings: yieldNum,
    source,
    ingredients: withIds.length ? withIds : ingredients, // zu wenige: die Prüfung meldet den Fehler
    steps: texts.map((text) => ({
      text,
      durationSec: durationFromText(text) ?? DEFAULT_STEP_SEC,
      ingredients: withIds.filter((i) => ingredientRe(i)?.test(fold(text))).map((i) => i.id),
    })),
  };
}

// Eingefügter Text: eigenes JSON, JSON-LD oder HTML-Quelltext einer Rezeptseite.
export function parseImport(text: string, id: string, source = ''): Recipe | string {
  const t = text.trim();
  if (!t) return 'Nichts eingefügt.';
  let data: unknown;
  if (t.startsWith('{') || t.startsWith('[')) {
    try { data = JSON.parse(t); } catch { return 'Kein gültiges JSON.'; }
    const own = !Array.isArray(data) && data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).steps);
    if (own) return validateRecipe({ ...(data as object), source: source || (data as Record<string, unknown>).source }, id);
  } else {
    const blocks = [...t.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)];
    data = blocks.map((b) => { try { return JSON.parse(b[1]); } catch { return null; } });
  }
  const node = findRecipeNode(data);
  if (!node) return 'Kein Rezept gefunden. Unterstützt: eigenes JSON, schema.org/Recipe (JSON-LD) oder der Quelltext einer Rezeptseite.';
  return validateRecipe(fromJsonLd(node, source), id);
}

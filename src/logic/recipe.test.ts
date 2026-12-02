// Rezept-Prüfung und Import (eigenes JSON, schema.org/Recipe als JSON-LD, Seitenquelltext).
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { durationFromText, parseImport, parseIngredientLine, slug, validateRecipe, type Recipe } from './recipe.ts';

const LD = {
  '@context': 'https://schema.org', '@type': 'Recipe', name: 'Risotto &amp; Pilze', recipeYield: '4 Portionen',
  recipeIngredient: ['300 g Risottoreis', '1 Zwiebel, fein gehackt', '2 dl Weisswein', '1 l Gemüsebouillon', '200 g Champignons', 'Salz'],
  recipeInstructions: [
    { '@type': 'HowToSection', name: 'Vorbereiten', itemListElement: [{ '@type': 'HowToStep', text: 'Zwiebel und Champignons schneiden.' }] },
    { '@type': 'HowToStep', text: '<p>Risottoreis mit der Zwiebel andünsten, mit Weisswein ablöschen.</p>' },
    { '@type': 'HowToStep', text: 'Bouillon nach und nach zugeben, ca. 18 Minuten köcheln.' },
  ],
};

describe('Import', () => {
  it('Zutatenzeilen: Menge, Bruch, Spanne, Einheit, Zusatz nach Komma', () => {
    expect(parseIngredientLine('400 ml Kokosmilch')).toEqual({ name: 'Kokosmilch', amount: 400, unit: 'ml' });
    expect(parseIngredientLine('1 1/2 EL Öl')).toEqual({ name: 'Öl', amount: 1.5, unit: 'EL' });
    expect(parseIngredientLine('½ TL Salz')).toEqual({ name: 'Salz', amount: 0.5, unit: 'TL' });
    expect(parseIngredientLine('2-3 Zwiebeln, gehackt')).toEqual({ name: 'Zwiebeln', amount: 2, unit: '' });
    expect(parseIngredientLine('1,5 kg Mehl')).toEqual({ name: 'Mehl', amount: 1.5, unit: 'kg' });
    expect(parseIngredientLine('Pfeffer')).toEqual({ name: 'Pfeffer', amount: null, unit: '' });
  });
  it('Dauer aus dem Schritttext', () => {
    expect(durationFromText('ca. 18 Minuten köcheln')).toBe(1080);
    expect(durationFromText('2–3 Min. braten')).toBe(180);
    expect(durationFromText('1 Std. ruhen lassen')).toBe(3600);
    expect(durationFromText('kurz umrühren')).toBeNull();
  });
  it('JSON-LD: Abschnitte, HTML, Entities, Zutaten-Bezug pro Schritt', () => {
    const r = parseImport(JSON.stringify(LD), 'x', 'https://example.org/r') as Recipe;
    expect(typeof r).toBe('object');
    expect(r.title).toBe('Risotto & Pilze');
    expect(r.servings).toBe(4);
    expect(r.source).toBe('https://example.org/r');
    expect(r.steps.map((s) => s.text)).toEqual(['Zwiebel und Champignons schneiden.', 'Risottoreis mit der Zwiebel andünsten, mit Weisswein ablöschen.', 'Bouillon nach und nach zugeben, ca. 18 Minuten köcheln.']);
    expect(r.steps[0].ingredients).toEqual(['zwiebel', 'champignons']);
    expect(r.steps[1].ingredients).toEqual(['risottoreis', 'zwiebel', 'weisswein']);
    expect(r.steps[2].durationSec).toBe(1080);
    expect(r.ingredients.find((i) => i.id === 'salz')).toEqual({ id: 'salz', name: 'Salz', amount: null, unit: '' });
    expect(r.clarifyFallback).toHaveLength(3);
  });
  it('Seitenquelltext mit @graph; eigenes JSON; Fehlermeldungen', () => {
    const html = `<html><script type="application/ld+json">{"@graph":[{"@type":"WebPage"},${JSON.stringify(LD)}]}</script></html>`;
    expect((parseImport(html, 'x') as Recipe).title).toBe('Risotto & Pilze');
    const own = { title: 'Eigen', ingredients: [{ name: 'A' }, { name: 'B' }], steps: [{ text: 'Mach', ingredients: ['a'] }] };
    expect((parseImport(JSON.stringify(own), 'eigen') as Recipe).steps[0]).toEqual({ text: 'Mach', durationSec: 120, ingredients: ['a'] });
    expect(parseImport('Hallo Welt', 'x')).toMatch(/Kein Rezept gefunden/);
    expect(parseImport('{kaputt', 'x')).toBe('Kein gültiges JSON.');
    expect(parseImport(JSON.stringify({ ...LD, recipeIngredient: ['1 Ei'] }), 'x')).toBe('Mindestens 2 Zutaten nötig.');
  });
  it('Prüfung: Grenzen, unbekannte Zutaten, doppelte IDs', () => {
    const base = { title: 'T', ingredients: [{ name: 'A' }, { name: 'A' }], steps: [{ text: 's' }] };
    expect((validateRecipe(base, 't') as Recipe).ingredients.map((i) => i.id)).toEqual(['a', 'a-2']);
    expect(validateRecipe({ ...base, steps: [] }, 't')).toBe('Mindestens 1 Schritt nötig.');
    expect(validateRecipe({ ...base, steps: Array(61).fill({ text: 's' }) }, 't')).toBe('Höchstens 60 Schritte.');
    expect(validateRecipe({ ...base, steps: [{ text: 's', ingredients: ['x'] }] }, 't')).toBe('Schritt 1: unbekannte Zutat «x».');
    expect(validateRecipe({ ...base, steps: [{ text: 's', durationSec: -1 }] }, 't')).toBe('Schritt 1: Dauer ungültig.');
    expect(validateRecipe({ ...base, ingredients: [{ name: 'A', amount: 'viel' }, { name: 'B' }] }, 't')).toBe('Zutat 1: Menge ungültig.');
    expect(slug('Älplermagronen à la Mama!')).toBe('aelplermagronen-a-la-mama');
    expect(slug('../../etc/passwd')).toBe('etc-passwd');
  });
});

// Mitgelieferte Rezepte (Ordner recipes/) müssen die Prüfung bestehen
describe('Rezeptordner', () => {
  const dir = path.resolve(import.meta.dirname, '../../recipes');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    it(f, () => expect(typeof validateRecipe(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), 'x')).toBe('object'));
  }
});

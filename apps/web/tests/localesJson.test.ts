// Les catalogues de traduction sont lus tels quels par le build (web, Worker, site) : un JSON invalide
// (virgule de trop après une résolution de conflit, par ex.) casse toutes les livraisons. Ce test le bloque en CI.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const DIRS = ['apps/web/src/i18n', 'apps/web/src/i18n/locales', 'apps/site/i18n'];

const jsonFiles = DIRS.flatMap((dir) => {
  const abs = join(ROOT, dir);
  let names: string[] = [];
  try { names = readdirSync(abs); } catch { names = []; }
  return names.filter((n) => n.endsWith('.json')).map((n) => join(abs, n));
});

function parseError(file: string): string | null {
  try {
    JSON.parse(readFileSync(file, 'utf8'));
    return null;
  } catch (e) {
    return relative(ROOT, file) + ' : ' + (e instanceof Error ? e.message : String(e));
  }
}

describe('catalogues de traduction', () => {
  it('trouve les catalogues (anglais du web compris)', () => {
    expect(jsonFiles.map((f) => relative(ROOT, f))).toContain('apps/web/src/i18n/locales/en.json');
  });

  it('chaque fichier est un JSON valide', () => {
    expect(jsonFiles.map(parseError).filter(Boolean)).toEqual([]);
  });
});

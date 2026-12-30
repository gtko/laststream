import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(path.resolve(__dirname, '../src/styles/app.css'), 'utf8');

function rulesFor(selector: string): string {
  const out: string[] = [];
  for (const [, sel = '', body = ''] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (sel.trim().endsWith(selector)) out.push(body);
  }
  return out.join(';');
}

describe('badge « Prêt » de la fiche', () => {
  const badge = rulesFor('#f-sticky) .play-ready');

  it('est hors du flux (position absolue), donc sans effet sur la largeur du bouton', () => {
    expect(badge).toMatch(/position:\s*absolute/);
    expect(badge).not.toMatch(/margin-inline-start:\s*[1-9]/);
  });

  it('est positionné par rapport au bouton préparé', () => {
    expect(rulesFor('#f-sticky) .is-prepared')).toMatch(/position:\s*relative/);
  });

  it('ne capte pas les clics du bouton', () => {
    expect(badge).toMatch(/pointer-events:\s*none/);
  });
});

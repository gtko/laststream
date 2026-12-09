/* Barre du haut du lecteur (LAST-1687) : « Infos » et « Signaler un problème ». */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { infoHtml } from '../src/player/panels';
import { OVER_PLAYER } from '../src/player/backdrop';

describe('barre du haut du lecteur', () => {
  it('Infos : la distribution n’emprunte pas la classe de l’écran « Caster » (.lp-cast, plein cadre noir)', () => {
    const html = infoHtml({ title: 'Godzilla', episode: '', rating: '', synopsis: 'Résumé', cast: [{ id: 1, name: 'A', role: 'B', photo: '' }], rows: [['Source', 'x']] });
    const el = document.createElement('div');
    el.innerHTML = html;
    expect(el.querySelector('.lp-cast')).toBeNull();
    expect(el.querySelectorAll('.lp-people-i')).toHaveLength(1);
    expect(el.querySelector('.lp-info-syn')?.textContent).toBe('Résumé');
  });

  it('Signaler un problème : la feuille reste visible au-dessus du lecteur (CSS et inert ont la même liste)', () => {
    const css = readFileSync(path.resolve(__dirname, '../src/styles/player.css'), 'utf8');
    expect(css).toContain('body.lp-covered > :not(' + OVER_PLAYER + ')');
    expect(OVER_PLAYER.split(', ')).toContain('.sh-veil');
  });
});

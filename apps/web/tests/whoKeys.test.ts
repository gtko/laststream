// « Qui est à l'écran ? » : droite / gauche dans une ligne de la filmographie (titre ↔ bouton « plus tard »).
import { describe, expect, it } from 'vitest';
import { worksSideways } from '../src/player/whoKeys';

function row(withLater = true) {
  document.body.innerHTML = '<div class="lp-who-work-row"><button class="lp-who-work">Titre</button>' + (withLater ? '<button class="lp-who-later">+</button>' : '') + '</div>';
  return { work: document.querySelector<HTMLElement>('.lp-who-work')!, later: document.querySelector<HTMLElement>('.lp-who-later') };
}

describe('worksSideways', () => {
  it('droite va du titre au bouton « plus tard », gauche revient', () => {
    const { work, later } = row();
    work.focus();
    expect(worksSideways('ArrowRight')).toBe(true);
    expect(document.activeElement).toBe(later);
    expect(worksSideways('ArrowLeft')).toBe(true);
    expect(document.activeElement).toBe(work);
  });

  it('sans bouton « plus tard », ou hors d’une ligne : la flèche n’est pas prise (elle change de visage)', () => {
    row(false).work.focus();
    expect(worksSideways('ArrowRight')).toBe(false);
    document.body.innerHTML = '<button>autre</button>';
    document.querySelector<HTMLElement>('button')!.focus();
    expect(worksSideways('ArrowLeft')).toBe(false);
  });
});

// Fiche titre : « Ne plus proposer sur l'accueil » est rangé derrière le menu « … » (ODY-182).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

let ctx: typeof import('../src/ui/ctxmenu');
let stateMod: typeof import('../src/ui/state.js');
let homeFilters: typeof import('../src/data/homeFilters');
let icons: typeof import('../src/ui/icons');
let busy: typeof import('../src/ui/busy');

const MODEL = { key: 'movie:77', name: 'Alien', posterPath: '/a.jpg' };

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  ctx = await import('../src/ui/ctxmenu');
  stateMod = await import('../src/ui/state.js');
  homeFilters = await import('../src/data/homeFilters');
  icons = await import('../src/ui/icons');
  busy = await import('../src/ui/busy');
  await import('../src/ui/events');
});

afterEach(() => {
  ctx.closeCtx(false);
  busy.resetBusy(); // le verrou des actions du menu (ODY-257) ne doit pas passer d'un test à l'autre
  document.getElementById('fiche-test')?.remove();
  homeFilters.unhideTitles(['movie:77']);
  (stateMod.state as any).model = null;
});

/** Bouton « … » tel que la fiche le rend : data-fiche-more, replié. */
function moreButton(): HTMLButtonElement {
  document.getElementById('fiche-test')?.remove();
  document.body.insertAdjacentHTML('beforeend', '<div id="fiche-test" class="f-actions"><button type="button" class="btn-round f-more" data-fiche-more aria-haspopup="menu" aria-expanded="false">…</button></div>');
  (stateMod.state as any).model = MODEL;
  return document.querySelector('[data-fiche-more]') as HTMLButtonElement;
}

const menu = () => document.querySelector('.ctxmenu') as HTMLElement | null;
const hideItem = () => menu()?.querySelector('[data-ctx="hide"]') as HTMLButtonElement | null;

describe('fiche : menu « … »', () => {
  it('l’icône « … » existe pour la barre d’actions', () => {
    expect(icons.ICON.dots).toContain('<circle');
  });

  it('le clic ouvre un menu avec « Ne plus jamais proposer », le bouton reflète l’état', () => {
    const btn = moreButton();
    btn.click();
    expect(menu()).not.toBeNull();
    expect(hideItem()?.querySelector('span')?.firstChild?.textContent).toBe('Ne plus jamais proposer');
    expect(hideItem()?.querySelector('.ctx-sub')?.textContent).toBe('Disparaît de l’accueil, des recommandations et de « Ce soir ? »');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(btn.classList.contains('is-open')).toBe(true);
  });

  it('l’entrée masque le titre et referme le menu', () => {
    const btn = moreButton();
    btn.click();
    hideItem()!.click();
    expect(homeFilters.isHiddenKey('movie:77')).toBe(true);
    expect(menu()).toBeNull();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('titre déjà masqué : l’entrée devient « Proposer à nouveau » et le réaffiche', () => {
    homeFilters.hideTitle({ key: 'movie:77', title: 'Alien', poster: '' });
    const btn = moreButton();
    btn.click();
    expect(hideItem()?.querySelector('span')?.firstChild?.textContent).toBe('Proposer à nouveau');
    hideItem()!.click();
    expect(homeFilters.isHiddenKey('movie:77')).toBe(false);
  });

  it('second appui sur « … » referme le menu (ODY-217)', () => {
    const btn = moreButton();
    btn.click();
    btn.click();
    expect(menu()).toBeNull();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(btn.classList.contains('is-open')).toBe(false);
  });

  it('Échap referme le menu et rend le focus au bouton « … »', () => {
    const btn = moreButton();
    btn.focus();
    btn.click();
    expect(document.activeElement).toBe(menu()!.querySelector('[role="menuitem"]'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(btn);
  });
});

describe('fiche : menu « … » en feuille basse sur téléphone (LAST-500)', () => {
  it('feuille nommée, voile, groupes séparés ; fermée avec son voile', () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('640'), media: q })) as unknown as typeof window.matchMedia;
    try {
      moreButton().click();
      const m = menu()!;
      expect(m.classList.contains('is-sheet')).toBe(true);
      expect(m.getAttribute('aria-label')).toBe('Actions : Alien');
      expect(document.querySelector('.ctx-scrim')).not.toBeNull();
      expect(m.querySelectorAll('[role="separator"]').length).toBeGreaterThan(0);
      expect(document.activeElement).toBe(m.querySelector('[role="menuitem"]'));
      ctx.closeCtx(false);
      expect(menu()).toBeNull();
      expect(document.querySelector('.ctx-scrim')).toBeNull();
    } finally {
      window.matchMedia = real;
    }
  });
});

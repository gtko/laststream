// « Reprendre la lecture » : un doublage trouvé pour l'épisode de la carte s'y affiche en grand (bandeau + liseré).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

let cont: typeof import('../src/ui/continue');
let store: typeof import('../src/data/vfWatchStore');
let auth: any;
const PID = (): string => (userStore.currentProfile()?.id || 'default');
let userStore: any;

const P = { key: 'tv:73223', type: 'tv', id: 73223, title: 'Black Clover', poster: '/p.jpg', backdrop: '/b.jpg', position: 60, duration: 1440, season: 2, episode: 8 };
const found = (season: number, episode: number, extra: Record<string, unknown> = {}) => ({ key: 'tv:73223', title: 'Black Clover', poster: '', season, episode, date: '2026-12-13', tag: 'VFF', ...extra });

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  cont = await import('../src/ui/continue');
  store = await import('../src/data/vfWatchStore');
  ({ auth } = await import('../src/data/auth'));
  ({ userStore } = await import('../src/data/userStore'));
});

let card: HTMLElement;
beforeEach(() => {
  localStorage.clear();
  auth.status = 'ready';
  auth.profile = { id: 'p1', name: 'Greg', avatarColor: '#3b82f6', avatar: null, isKid: false, kidMaxAge: null, hasPin: false, allowedCatalogs: [] };
  document.getElementById('cont-slot')?.remove();
  const host = document.createElement('div');
  host.id = 'cont-slot';
  host.innerHTML = cont.continueCardHTML(P);
  document.body.appendChild(host);
  card = host.querySelector('.cont-card') as HTMLElement;
});

describe('bandeau « VF disponible » de la carte Reprendre', () => {
  it('apparaît en tête du bloc de texte quand la VF de cet épisode est trouvée', () => {
    store.saveFound(PID(), [found(2, 8)]);
    cont.paintVf(card);
    const tag = card.querySelector('.cont-info > .cont-vf') as HTMLElement;
    expect(tag.textContent).toBe('VF disponible');
    expect(tag.title).toBe('VF disponible (VFF)');
    expect(card.classList.contains('has-vf')).toBe(true);
    expect(card.getAttribute('aria-label')).toMatch(/, VF disponible$/);
  });

  it('absent pour un autre épisode ; se retire et rend le nom de la carte quand l’épisode change', () => {
    store.saveFound(PID(), [found(2, 7)]);
    cont.paintVf(card);
    expect(card.querySelector('.cont-vf')).toBeNull();
    expect(card.classList.contains('has-vf')).toBe(false);
    const base = card.getAttribute('aria-label');
    store.saveFound(PID(), [found(2, 8)]);
    cont.paintVf(card);
    cont.paintVf(card);
    expect(card.querySelectorAll('.cont-vf')).toHaveLength(1);
    card.dataset.episode = '9';
    cont.paintVf(card);
    expect(card.querySelector('.cont-vf')).toBeNull();
    expect(card.getAttribute('aria-label')).toBe(base);
  });

  it('nomme la langue attendue et se met à jour quand une VF est trouvée pendant que l’accueil est ouvert', async () => {
    const { VF_CHANGED } = await import('../src/ui/vfWatch');
    store.saveFound(PID(), [found(2, 8, { lang: 'en', tag: 'EN' })]);
    document.dispatchEvent(new CustomEvent(VF_CHANGED));
    expect(card.querySelector('.cont-vf')?.textContent).toBe('version anglaise disponible');
  });
});

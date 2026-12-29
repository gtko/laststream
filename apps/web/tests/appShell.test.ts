// Ossature commune (ui/shell.ts, ui/shellRoute.ts) : une seule barre d'onglets, qui reste en place d'une page à l'autre.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '../src/data/auth';
import { isHomeHash, isImmersive, navOf, needsBack, tabOf } from '../src/ui/shellRoute';

const device = vi.hoisted(() => ({ tv: false }));
vi.mock('../src/ui/device', async (orig) => ({ ...(await orig<typeof import('../src/ui/device')>()), isTvDevice: () => device.tv }));

const ADULT = { id: 'p1', name: 'Greg', avatarColor: '', isKid: false, kidMaxAge: null, hasPin: false, allowedCatalogs: [], isAdminProfile: true, createdAt: '2026-01-01T00:00:00Z' };

describe('shellRoute : ce que chaque adresse affiche', () => {
  it('accueil', () => {
    for (const h of ['', '#', '#/']) {
      expect(isHomeHash(h)).toBe(true);
      expect(tabOf(h)).toBe('home');
      expect(needsBack(h)).toBe(false);
    }
  });

  it.each([
    ['#/films', 'films', '', false], ['#/tele/soir', 'tv', '', false], ['#/streaming/live', 'streaming', '', false],
    ['#/library', '', 'library', false], ['#/hidden', '', 'library', true], ['#/retro', '', 'stats', true],
    ['#/settings', '', 'settings', false], ['#/settings/audio', '', 'settings', true], ['#/person/31', '', '', true], ['#/ensemble', 'ensemble', 'ensemble', false],
  ])('%s : menu « %s », onglet « %s », Retour %s', (hash, nav, tab, back) => {
    expect(navOf(hash)).toBe(nav);
    expect(tabOf(hash)).toBe(tab);
    expect(needsBack(hash)).toBe(back);
    expect(isImmersive(hash)).toBe(false);
  });

  it('un début commun ne suffit pas : #/tele n’est pas #/telecommande', () => {
    expect(navOf('#/telecommande/abc')).toBe('');
    expect(tabOf('#/statsx')).toBe('');
  });

  it('pages plein cadre : fiche, salon, duel, administration', () => {
    for (const h of ['#/movie/1', '#/tv/1/s/2', '#/party/ab', '#/choisir/duel', '#/admin', '#/admin/users']) expect(isImmersive(h), h).toBe(true);
    for (const h of ['#/tv-live', '#/choisir', '#/films', '#/friends']) expect(isImmersive(h), h).toBe(false);
  });
});

describe('syncShell : barre d’onglets commune', () => {
  let syncShell: () => void;
  const bars = () => document.querySelectorAll<HTMLElement>('.tabbar');
  const go = (hash: string) => { history.replaceState(null, '', hash); syncShell(); };

  beforeAll(async () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
    ({ syncShell } = await import('../src/ui/shell'));
  });
  beforeEach(() => {
    device.tv = false;
    auth.status = 'ready';
    auth.profile = ADULT as unknown as typeof auth.profile;
  });

  it('garde le même nœud d’une page à l’autre et ne change que l’onglet courant', () => {
    go('#/search');
    const bar = bars()[0]!;
    const home = bar.querySelector('a[href="#/"]');
    go('#/library');
    expect(bars()).toHaveLength(1);
    expect(bars()[0]).toBe(bar);
    expect(bar.querySelector('a[href="#/"]')).toBe(home);
    const current = bar.querySelector('.is-current')!;
    expect(current.getAttribute('href')).toBe('#/library');
    expect(current.getAttribute('aria-current')).toBe('page');
    expect(bar.querySelectorAll('.is-current')).toHaveLength(1);
    expect(bar.style.getPropertyValue('--tab-i')).toBe(String(Array.from(bar.children).indexOf(current)));
    expect(document.documentElement.classList.contains('has-tabbar')).toBe(true);
  });

  it('s’efface sur une fiche, puis revient', () => {
    go('#/movie/1');
    expect(document.documentElement.classList.contains('has-tabbar')).toBe(false);
    expect(bars()[0]!.inert).toBe(true);
    go('#/library');
    expect(bars()[0]!.inert).toBe(false);
  });

  it('jamais sur TV (le rail la remplace)', () => {
    device.tv = true;
    go('#/library');
    expect(document.documentElement.classList.contains('has-tabbar')).toBe(false);
  });

  it('Accueil reste un vrai lien hors de l’accueil', () => {
    go('#/search');
    const home = bars()[0]!.querySelector('a[href="#/"]')!;
    expect(home.hasAttribute('data-noop')).toBe(false);
    expect(home.hasAttribute('data-go')).toBe(true);
  });

  it('profil enfant : les onglets fermés disparaissent, la barre reste la même', () => {
    go('#/search');
    const bar = bars()[0]!;
    expect(bar.querySelector('a[href="#/ensemble"]')).not.toBeNull();
    auth.profile = { ...ADULT, isKid: true } as unknown as typeof auth.profile;
    go('#/search');
    expect(bars()).toHaveLength(1);
    expect(bars()[0]).toBe(bar);
    expect(bar.querySelector('a[href="#/ensemble"]')).toBeNull();
    expect(bar.style.getPropertyValue('--tab-n')).toBe(String(bar.children.length));
  });
});

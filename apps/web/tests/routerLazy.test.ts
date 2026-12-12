// Routeur et vues chargées à la demande (LAST-129) : une vue en retard ne s'affiche pas, un échec de chargement se voit.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let releaseStats!: () => void;
let statsGate: Promise<void>;
const showStats = vi.fn();
const showSearch = vi.fn();

vi.mock('../src/ui/stats', async () => {
  await statsGate;
  return { showStats };
});
vi.mock('../src/ui/search.js', () => ({ showSearch }));
// Module qui n'arrive pas (réseau coupé, fichier retiré après une mise en ligne).
vi.mock('../src/ui/hidden', () => {
  throw new Error('chunk introuvable');
});

type Router = typeof import('../src/ui/router');
let router: Router;

beforeAll(() => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  window.scrollTo = () => undefined;
});

beforeEach(async () => {
  vi.resetModules();
  showStats.mockClear();
  showSearch.mockClear();
  statsGate = new Promise<void>((r) => { releaseStats = r; });
  location.hash = '';
  document.getElementById('detail')!.innerHTML = '';
  router = await import('../src/ui/router');
});

const flush = () => new Promise((r) => setTimeout(r, 20));

describe('routeur : vues chargées à la demande', () => {
  it('vue A en chargement puis navigation vers B : A ne s’affiche pas', async () => {
    location.hash = '#/stats';
    router.route();
    location.hash = '#/calendar';
    router.route();
    releaseStats();
    await flush();
    expect(document.getElementById('detail')!.innerHTML).not.toBe('');
    expect(showSearch).not.toHaveBeenCalled();
    expect(showStats).not.toHaveBeenCalled();
  });

  it('vue A en chargement puis retour à l’accueil : A ne s’affiche pas', async () => {
    location.hash = '#/stats';
    router.route();
    location.hash = '';
    router.route();
    releaseStats();
    await flush();
    expect(showStats).not.toHaveBeenCalled();
  });

  it('sans navigation, la vue chargée s’affiche', async () => {
    location.hash = '#/stats';
    router.route();
    releaseStats();
    await flush();
    expect(showStats).toHaveBeenCalledTimes(1);
  });

  it('échec d’import : état d’erreur avec Réessayer, qui rejoue la route hors ligne', async () => {
    location.hash = '#/hidden';
    router.route();
    await flush();
    const detail = document.getElementById('detail')!;
    expect(detail.textContent).toContain('Impossible de charger cette page.');
    const btn = detail.querySelector('[data-load-retry]') as HTMLButtonElement;
    expect(btn.textContent).toBe('Réessayer');
    detail.insertAdjacentHTML('beforeend', '<i id="marque"></i>');
    // Hors ligne : la route est rejouée (en ligne, la page entière se recharge) ; l'import échoue encore, l'état d'erreur est redessiné.
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    btn.click();
    await flush();
    await flush();
    online.mockRestore();
    expect(detail.querySelector('#marque')).toBeNull();
    expect(detail.querySelector('[data-load-retry]')).not.toBeNull();
  });

  it('échec d’import : le menu du haut et « Retour à l’accueil » ramènent à l’accueil', async () => {
    location.hash = '#/hidden';
    router.route();
    await flush();
    const detail = document.getElementById('detail')!;
    expect(detail.querySelector('.brand')).not.toBeNull();
    const home = detail.querySelector('[data-load-home]') as HTMLButtonElement;
    expect(home.textContent).toBe('Retour à l’accueil');
    home.click();
    expect(location.hash).toBe('#/');
  });

  it('échec d’une vue abandonnée : pas d’état d’erreur sur la page suivante', async () => {
    location.hash = '#/hidden';
    router.route();
    location.hash = '#/search';
    router.route();
    await flush();
    expect(document.getElementById('detail')!.textContent).not.toContain('Impossible de charger');
  });
});

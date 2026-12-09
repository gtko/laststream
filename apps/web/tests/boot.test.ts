/* Entrée de l'interface (boot.ts) : langue chargée et textes figés traduits d'abord, puis l'application,
 * ou la page télécommande du téléphone. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const loaded: string[] = [];
const CATALOG: Record<string, string> = { Bonjour: 'Hello', Fermer: 'Close' };
vi.mock('../src/composition', () => ({ wireNetwork: vi.fn() }));
vi.mock('../src/data/storageMigration', () => ({ migrateLegacyStorage: vi.fn() }));
vi.mock('../src/i18n', () => ({
  SOURCE_LOCALE: 'fr',
  getLocale: () => 'en',
  initI18n: vi.fn(() => Promise.resolve()),
  t: (k: string) => CATALOG[k] ?? k,
}));
vi.mock('../src/main', () => { loaded.push('main'); return {}; });

beforeEach(() => {
  loaded.length = 0;
  vi.resetModules();
  document.body.className = '';
  document.body.replaceChildren();
});

describe('démarrage de l’interface', () => {
  it('traduit les textes figés puis charge l’application', async () => {
    location.hash = '#/';
    const p = document.createElement('p');
    p.textContent = ' Bonjour ';
    const b = document.createElement('button');
    b.setAttribute('aria-label', 'Fermer');
    document.body.append(p, b);
    await import('../src/boot');
    await vi.waitFor(() => expect(loaded).toEqual(['main']));
    expect(p.textContent).toBe(' Hello ');
    expect(b.getAttribute('aria-label')).toBe('Close');
  });

  it('sur un lien de télécommande, affiche la page du téléphone sans charger l’application', async () => {
    location.hash = '#/telecommande/abc';
    await import('../src/boot');
    await vi.waitFor(() => expect(document.body.className).toBe('rp-body'));
    expect(loaded).toEqual([]);
  });
});

// Page Réglages : vérification des sources, test et choix du serveur, enregistrement, mesure du débit, floutage et
// code parental (le contrôle des 4 chiffres refusait tout code avant la migration en TypeScript).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const flags = { choice: false, testFails: false };
const saveProfile = vi.fn(async (..._a: unknown[]) => ({}));
const prefetchSensitiveModel = vi.fn();

vi.mock('../src/data/serverMode', async (orig) => ({
  ...(await orig<typeof import('../src/data/serverMode')>()),
  serverChoiceVisible: () => flags.choice,
}));
vi.mock('../src/data/auth', async (orig) => ({
  ...(await orig<typeof import('../src/data/auth')>()),
  saveProfile: (...a: unknown[]) => saveProfile(...a),
}));
vi.mock('../src/sensitive/bundled', () => ({ prefetchSensitiveModel: () => prefetchSensitiveModel() }));

function mockFetch(url: string): Response {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const u = new URL(url);
  if (u.pathname === '/config/schema') return json({ properties: {} });
  if (u.pathname === '/config/decode') return json({ services: {}, sources: [] });
  if (u.pathname === '/config/encode') return json({ config: 'CFG2' });
  if (u.pathname === '/config/test') {
    return flags.testFails
      ? json({ error: 'boom' }, 500)
      : json({ sources: [{ name: 'Torrentio', ok: true, note: '12 résultats', type: 'upstream' }, { name: 'Panne', ok: false, error: 'injoignable', type: 'upstream' }, { name: 'AD', ok: true, type: 'alldebrid' }] });
  }
  return json({ error: 'not_found' }, 404);
}

const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>('#detail ' + sel);
const click = (sel: string) => $(sel)!.click();
let showSettings: (cat?: string | null, soft?: boolean) => Promise<void>;
let auth: any;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => mockFetch(String(url))));
  window.scrollTo = () => undefined;
  location.hash = '#/settings/sources';
  await import('../src/main');
  ({ showSettings } = await import('../src/ui/settings'));
  ({ auth } = await import('../src/data/auth'));
  await settle(900);
});

describe('sources et serveur', () => {
  it('« Vérifier les sources » liste les résultats, sans le débrideur', async () => {
    click('[data-set-test="sources"]');
    await vi.waitFor(() => expect(document.querySelectorAll('#set-tests-sources .set-test').length).toBe(2));
    const lines = Array.from(document.querySelectorAll('#set-tests-sources .set-test')).map((p) => p.textContent);
    expect(lines).toEqual(['✓ Torrentio 12 résultats', '✕ Panne : injoignable']);
  });

  it('un test refusé par le serveur affiche un message d’échec', async () => {
    flags.testFails = true;
    click('[data-set-test="sources"]');
    await vi.waitFor(() => expect($('#set-tests-sources .is-ko')!.textContent).toMatch(/Test impossible|boom|erreur/i));
    flags.testFails = false;
  });

  it('« Tester l’adresse » interroge le serveur saisi', async () => {
    $<HTMLInputElement>('#set-la [name="base"]')!.value = 'http://localhost:7000';
    click('[data-set-ping]');
    await vi.waitFor(() => expect($('#set-la-msg')!.textContent).toBe('Connecté à ton serveur Laststream.'));
  });

  it('« Enregistrer » chiffre la configuration et confirme', async () => {
    $<HTMLFormElement>('#set-la')!.requestSubmit();
    await vi.waitFor(() => expect($('#set-la-msg')!.textContent).toBe('Configuration enregistrée.'));
  });

  it('choix du serveur : « Mon propre serveur », adresse invalide puis vide', async () => {
    flags.choice = true;
    await showSettings('sources');
    await settle(300);
    click('[data-set-srvmode="custom"]');
    const input = $<HTMLInputElement>('#set-la [name="base"]')!;
    expect(input.type).toBe('url');
    input.value = 'pas une adresse';
    click('[data-set-ping]');
    await vi.waitFor(() => expect($('#set-la-msg')!.textContent).toBe('Adresse lastAddon invalide.'));
    $<HTMLInputElement>('#set-la [name="base"]')!.value = '';
    $<HTMLFormElement>('#set-la')!.requestSubmit();
    await vi.waitFor(() => expect($('#set-la-msg')!.textContent).toBe('Enregistrement refusé : Saisis l’adresse de ton serveur.'));
    flags.choice = false;
  });
});

describe('appareil et famille', () => {
  it('« Tester ma connexion » réactive le bouton et donne le résultat', async () => {
    await showSettings('playback');
    await settle(300);
    const btn = $<HTMLButtonElement>('[data-set-bw]')!;
    btn.click();
    expect(btn.disabled).toBe(true);
    await vi.waitFor(() => expect(btn.disabled).toBe(false));
    expect($('#set-bw-msg')!.textContent).toBe('Mesure impossible : vérifie ta connexion.');
  });

  it('une catégorie de floutage s’ajoute et précharge le modèle', async () => {
    const { getSensitive } = await import('../src/data/sensitivePrefs');
    await showSettings('family');
    await settle(300);
    click('[data-set-pref="sensitive-nudity"]');
    expect(getSensitive().categories).toContain('nudity');
    await vi.waitFor(() => expect(prefetchSensitiveModel).toHaveBeenCalled());
  });

  it('code parental : refuse autre chose que 4 chiffres, enregistre un code valide, affiche une erreur', async () => {
    const main = { id: 'p1', name: 'Greg', isKid: false, isMainProfile: true, hasPin: false, allowedCatalogs: [] };
    auth.status = 'ready';
    auth.profile = main;
    auth.profiles = [main, { id: 'k1', name: 'Léo', isKid: true, kidMaxAge: 10, hasPin: false, allowedCatalogs: [] }];
    await showSettings('family');
    await settle(300);
    const form = () => $<HTMLFormElement>('#set-parental')!;
    const pin = () => form().querySelector<HTMLInputElement>('[name="pin"]')!;
    pin().value = '12a4';
    form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect($('#set-parental-msg')!.textContent).toBe('Le code compte 4 chiffres.');
    expect(saveProfile).not.toHaveBeenCalled();
    saveProfile.mockRejectedValueOnce(new Error('refusé'));
    pin().value = '1234';
    form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(saveProfile).toHaveBeenCalledWith('p1', { pin: '1234' }));
    await vi.waitFor(() => expect($('#set-parental-msg')!.textContent).not.toBe('Le code compte 4 chiffres.'));
    pin().value = '5678';
    form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(saveProfile).toHaveBeenCalledWith('p1', { pin: '5678' }));
  });
});

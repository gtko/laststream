// Réglages > Sources : cartes, manifest, ordre de priorité, activation.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const posts: Array<{ url: string; body: unknown }> = [];
const encodes: Array<{ config?: { sources?: Array<{ name?: string; url?: string }> } }> = [];

function mockFetch(url: string, init?: RequestInit): Response {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const u = new URL(url);
  // Sécurité : flux de test (Matrix) selon l’addon ; à traiter avant les manifests.
  if (u.pathname.includes('/stream/movie/')) {
    if (u.hostname === 'configurable.example' || u.hostname === 'torrentio.example') return json({ streams: [{ infoHash: 'a'.repeat(40), title: 'Matrix' }] });
    if (u.hostname === 'opaque.example') return json({ streams: [{ url: 'https://opaque.example/resolve/abc', title: 'Matrix' }] });
  }
  if (u.hostname === 'addon.example') {
    return json({ name: 'Mon Addon', version: '2.1.0', description: 'Des sources en français', logo: 'https://addon.example/logo.png', types: ['movie', 'series'], resources: ['catalog', { name: 'stream' }] });
  }
  if (u.hostname === 'nostream.example') return json({ name: 'Catalogue seul', version: '1.0.0', resources: ['catalog'], types: ['movie'] });
  if (u.hostname === 'blocked.example') throw new TypeError('Failed to fetch'); // CORS
  if (u.hostname === 'configurable.example') {
    return json({ name: 'Addon configurable', version: '1.0.0', logo: 'https://configurable.example/logo.png', types: ['movie'], resources: ['catalog', 'stream'], behaviorHints: { configurable: true } });
  }
  if (u.hostname === 'torrentio.example') return json({ name: 'Torrentio', version: '0.1.0', resources: ['stream'], types: ['movie'] });
  if (u.hostname === 'opaque.example') return json({ name: 'Opaque', version: '1.0.0', resources: ['stream'], types: ['movie'] });
  if (u.pathname === '/config/schema') return json({ properties: {} });
  if (u.pathname === '/config/decode') {
    return json({
      services: {}, languages: {}, sources: [
        { type: 'upstream', name: 'Addon amont', url: 'https://addon.example/manifest.json' },
        { type: 'torznab', name: 'Prowlarr', baseUrl: 'https://prowlarr.example/api', apiKey: { set: true, last4: '…abcd' } },
        { type: 'upstream', name: 'Bloqué', url: 'https://blocked.example/manifest.json', enabled: false },
      ],
    });
  }
  if (u.pathname === '/config/encode') {
    encodes.push(JSON.parse(String(init?.body ?? '{}')));
    return json({ config: 'CFG2' });
  }
  if (u.pathname === '/config/test') {
    posts.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
    return json({ sources: [{ name: 'Bloqué', type: 'upstream', ok: true, manifest: { name: 'Addon via lastAddon', logo: 'https://x.example/l.png', version: '3.0.0' } }], services: [] });
  }
  return json({ error: 'not_found' }, 404);
}

const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms));
/** « + Ajouter une source » puis la tuile « Extension Stremio » : nouvelle ligne, champ d'adresse ouvert. */
async function addExtension() {
  (document.querySelector('[data-src-add]') as HTMLElement).click();
  await vi.waitFor(() => expect(document.querySelector('[data-ms-add="stremio"]')).not.toBeNull());
  (document.querySelector('[data-ms-add="stremio"]') as HTMLElement).click();
}
const names = () => Array.from(document.querySelectorAll('#detail .src-card .src-name')).map((n) => n.textContent);

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => mockFetch(String(url), init)));
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  location.hash = '#/settings';
  await import('../src/main');
  await vi.waitFor(() => expect(document.querySelector('[data-src-add]')).not.toBeNull(), { timeout: 10000 });
});

describe('manifest', () => {
  it('normalise les adresses (stremio://, sans manifest.json)', async () => {
    const { normalizeManifestUrl, manifestInfo } = await import('../src/ui/settings-sources');
    expect(normalizeManifestUrl('stremio://addon.example/abc/manifest.json')).toBe('https://addon.example/abc/manifest.json');
    expect(normalizeManifestUrl('https://addon.example/abc/')).toBe('https://addon.example/abc/manifest.json');
    expect(normalizeManifestUrl('addon.example')).toBe('https://addon.example/manifest.json');
    expect(normalizeManifestUrl('')).toBe('');
    expect(manifestInfo({ name: 'A', icon: '/i.png', resources: ['stream'] })).toMatchObject({ name: 'A', logo: '/i.png', hasStream: true });
    expect(manifestInfo({ resources: [{ name: 'catalog' }] }).hasStream).toBe(false);
  });
});

describe('cartes de sources', () => {
  it('Sources : une seule liste, la TV et « Préférences de lecture » (qualité maximale) ; plus de débrideurs', () => {
    expect(document.querySelector('[data-set-addsrc]')).toBeNull();
    expect(document.querySelector('[data-src-add]')!.textContent).toContain('Ajouter une source');
    const titles = Array.from(document.querySelectorAll('#set-p-sources h3')).filter((h) => !h.closest('#ms-card, #tv-sources .set-card')).map((h) => h.textContent);
    expect(titles).toEqual(['Mes sources', 'TV et chaînes', 'Préférences de lecture', 'Serveur lastAddon']);
    // Plus de catégorie « TV en direct » à part : tout passe par Sources.
    expect(document.querySelector('#set-p-tv')).toBeNull();
    expect(document.querySelector('#src-summary')!.textContent).toBe('3 source(s) · 2 activée(s)');
    const max = document.querySelector('#set-p-sources select[name="resMax"]') as HTMLSelectElement;
    expect(Array.from(max.options).map((o) => o.textContent)).toEqual(['Aucune limite', '4K', '1080p', '720p']);
    const panel = document.querySelector('#set-p-sources')!.cloneNode(true) as HTMLElement;
    panel.querySelectorAll('.src-card, #ms-card, #tv-sources').forEach((c) => c.remove()); // sources existantes de la configuration, serveurs de médias
    const text = panel.textContent!;
    expect(text).not.toMatch(/Prowlarr|indexeur|AllDebrid|TorBox|Real-Debrid|Débridage|Résolutions|Tailles/i);
    expect(document.querySelector('#detail details.set-adv, #set-debrid, [name="onlyCached"], [name="minGb"], [name="maxResults"]')).toBeNull();
    expect(document.querySelector('#set-h-sources')!.textContent).toBe('Sources');
  });

  it('affiche des cartes compactes avec logo, nom du manifest, version, types et état', async () => {
    // Le test serveur (/config/test) enrichit la 3e carte de façon asynchrone : on attend la condition, pas un délai fixe.
    await vi.waitFor(() => {
      const all = document.querySelectorAll('#detail .src-card');
      expect(all).toHaveLength(3);
      expect(all[2]!.querySelector('.src-logo img')?.getAttribute('src')).toBe('https://x.example/l.png');
    }, { timeout: 5000 });
    const cards = Array.from(document.querySelectorAll('#detail .src-card')) as HTMLElement[];
    expect(cards).toHaveLength(3);
    expect(cards[0]!.querySelector('.src-pos')!.textContent).toBe('1');
    expect(cards[0]!.querySelector('.src-name')!.textContent).toBe('Mon Addon'); // nom pris dans le manifest
    expect(cards[0]!.querySelector('.src-logo img')!.getAttribute('src')).toBe('https://addon.example/logo.png');
    expect(cards[0]!.querySelector('.src-sub')!.textContent).toContain('v2.1.0');
    expect(cards[0]!.querySelector('.src-sub')!.textContent).toContain('Films, Séries');
    expect(cards[0]!.querySelector('.src-dot')!.classList.contains('is-ok')).toBe(true);
    expect(cards[0]!.querySelector('.src-edit')!.hasAttribute('hidden')).toBe(true); // compacte
    // Torznab : icône générique et indexeur.
    expect(cards[1]!.querySelector('.src-logo svg')).not.toBeNull();
    expect(cards[1]!.querySelector('.src-sub')!.textContent).toContain('prowlarr.example');
    // CORS : lastAddon a testé la source à la place du navigateur.
    expect(cards[2]!.querySelector('.src-name')!.textContent).toBe('Bloqué'); // nom choisi par l’utilisateur : conservé
    expect(cards[2]!.querySelector('.src-logo img')!.getAttribute('src')).toBe('https://x.example/l.png');
    expect(cards[2]!.querySelector('.src-sub')!.textContent).toContain('v3.0.0');
    expect(cards[2]!.querySelector('.src-dot')!.classList.contains('is-ok')).toBe(true);
    expect((posts[0]!.body as { config: { sources: Array<{ url: string }> } }).config.sources[0]!.url).toBe('https://blocked.example/manifest.json');
  });

  it('désactive une source (interrupteur et menu) sans la perdre, et enregistre tout seul', async () => {
    const { serializeSources } = await import('../src/ui/settings-sources');
    const cards = () => Array.from(document.querySelectorAll('#detail .src-card')) as HTMLElement[];
    expect(cards()[2]!.classList.contains('is-off')).toBe(true); // enabled:false du serveur
    const sw = cards()[0]!.querySelector('[data-src-enabled]') as HTMLElement;
    expect(sw.getAttribute('role')).toBe('switch');
    encodes.length = 0;
    sw.click();
    expect(cards()[0]!.classList.contains('is-off')).toBe(true);
    expect(cards()[0]!.querySelector('[data-src-enabled]')!.getAttribute('aria-checked')).toBe('false');
    expect(document.querySelector('#src-summary')!.textContent).toBe('3 source(s) · 1 activée(s)');
    await vi.waitFor(() => expect(encodes.length).toBeGreaterThan(0), { timeout: 3000 });
    expect(encodes.at(-1)!.config!.sources!.map((x) => x.name)).toEqual(['Mon Addon', 'Prowlarr', 'Bloqué']);
    await vi.waitFor(() => expect(document.querySelector('#src-saved')!.textContent).toMatch(/^Enregistré à \d\d:\d\d\.$/));
    expect(serializeSources().map((s) => s.enabled)).toEqual([false, undefined, false]);
    // Bouton « Enregistrer » : force l'enregistrement tout de suite et le confirme.
    encodes.length = 0;
    document.querySelector('#src-saved')!.textContent = '';
    const save = document.querySelector('[data-src-save]') as HTMLButtonElement;
    expect(save.textContent).toBe('Enregistrer');
    save.click();
    await vi.waitFor(() => expect(encodes.length).toBe(1));
    await vi.waitFor(() => expect(document.querySelector('#src-saved')!.textContent).toMatch(/^Enregistré à /));
    expect(save.disabled).toBe(false);
    // Menu « … » : Activer.
    (cards()[0]!.querySelector('[data-src-menu]') as HTMLElement).click();
    expect(cards()[0]!.querySelector('.ep-menu')!.hasAttribute('hidden')).toBe(false);
    (cards()[0]!.querySelector('[data-src-toggle]') as HTMLElement).click();
    expect(cards()[0]!.classList.contains('is-off')).toBe(false);
    expect(serializeSources()[0]).not.toHaveProperty('enabled');
  });

  it('réordonne par le menu et au clavier ; l’ordre est enregistré comme priorité', async () => {
    const { serializeSources } = await import('../src/ui/settings-sources');
    const cards = () => Array.from(document.querySelectorAll('#detail .src-card')) as HTMLElement[];
    (cards()[0]!.querySelector('[data-src-menu]') as HTMLElement).click();
    (cards()[0]!.querySelector('[data-src-down]') as HTMLElement).click();
    expect(names()).toEqual(['Prowlarr', 'Mon Addon', 'Bloqué']);
    expect(cards().map((c) => c.querySelector('.src-pos')!.textContent)).toEqual(['1', '2', '3']);
    // Clavier sur la poignée.
    const handle = cards()[2]!.querySelector('[data-src-handle]') as HTMLElement;
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(names()).toEqual(['Prowlarr', 'Bloqué', 'Mon Addon']);
    expect(document.getElementById('src-live')!.textContent).toMatch(/déplacée en position 2 sur 3/);
    const out = serializeSources();
    expect(out.map((s) => s.type)).toEqual(['torznab', 'upstream', 'upstream']);
    expect(out[0]).toMatchObject({ name: 'Prowlarr', apiKey: { set: true } }); // la clé masquée est conservée
    expect(out.every((s) => !('id' in s) && !('open' in s))).toBe(true);
  });

  it('réordonne au glisser-déposer par la poignée', () => {
    const cards = () => Array.from(document.querySelectorAll('#detail .src-card')) as HTMLElement[];
    const before = names();
    const first = cards()[0]!;
    first.querySelector('[data-src-handle]')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(first.draggable).toBe(true);
    first.dispatchEvent(new Event('dragstart', { bubbles: true }));
    expect(first.classList.contains('is-drag')).toBe(true);
    const last = cards()[2]!;
    const over = new Event('dragover', { bubbles: true, cancelable: true });
    last.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(last.classList.contains('is-over')).toBe(true);
    last.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
    expect(names()).toEqual([before[1], before[2], before[0]]);
    document.getElementById('detail')!.dispatchEvent(new Event('dragend'));
    expect(cards().every((c) => !c.draggable && !c.classList.contains('is-drag'))).toBe(true);
  });

  it('« Modifier » du menu ouvre puis referme le panneau d’édition', () => {
    const card = () => document.querySelectorAll('#detail .src-card')[0] as HTMLElement;
    (card().querySelector('[data-src-menu]') as HTMLElement).click();
    (card().querySelector('[data-src-edit]') as HTMLElement).click();
    expect(card().classList.contains('is-open')).toBe(true);
    expect((card().querySelector('.src-edit') as HTMLElement).hidden).toBe(false);
    expect(card().querySelector('.src-edit [data-sf="name"]')).not.toBeNull();
    (card().querySelector('[data-src-menu]') as HTMLElement).click();
    (card().querySelector('[data-src-edit]') as HTMLElement).click();
    expect(card().classList.contains('is-open')).toBe(false);
    expect((card().querySelector('.src-edit') as HTMLElement).hidden).toBe(true);
  });

  it('modifier ouvre l’édition ; une nouvelle URL relit le manifest et préremplit le nom', async () => {
    const cards = () => Array.from(document.querySelectorAll('#detail .src-card')) as HTMLElement[];
    await addExtension();
    expect(cards()).toHaveLength(4);
    const fresh = cards()[3];
    expect(fresh!.querySelector('.src-edit')!.hasAttribute('hidden')).toBe(false);
    const url = fresh!.querySelector('[data-sf="url"]') as HTMLInputElement;
    url.value = 'stremio://nostream.example/manifest.json';
    url.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(200);
    expect(cards()[3]!.querySelector('.src-name')!.textContent).toBe('Catalogue seul');
    expect(cards()[3]!.querySelector('.src-dot')!.classList.contains('is-warn')).toBe(true); // pas de ressource « stream »
    // Retirer.
    (cards()[3]!.querySelector('[data-src-menu]') as HTMLElement).click();
    (cards()[3]!.querySelector('[data-src-remove]') as HTMLElement).click();
    expect(cards()).toHaveLength(3);
  });
});

describe('configuration de l’addon', () => {
  const cards = () => Array.from(document.querySelectorAll('#detail .src-card')) as HTMLElement[];
  const clip = { readText: vi.fn(async () => 'stremio://configurable.example/cfg456/manifest.json'), writeText: vi.fn(async () => undefined) };

  it('calcule la page /configure (préfixe de config et query gardés) et convertit stremio://', async () => {
    const { configureUrl, toHttpsUrl, manifestInfo } = await import('../src/ui/settings-sources');
    expect(configureUrl('https://addon.example/manifest.json')).toBe('https://addon.example/configure');
    expect(configureUrl('stremio://addon.example/eyJhIjoxfQ/manifest.json')).toBe('https://addon.example/eyJhIjoxfQ/configure');
    expect(configureUrl('https://addon.example/eyJhIjoxfQ/manifest.json?lang=fr')).toBe('https://addon.example/eyJhIjoxfQ/configure?lang=fr');
    expect(configureUrl('https://addon.example/x/')).toBe('https://addon.example/x/configure');
    expect(configureUrl('')).toBe('');
    expect(toHttpsUrl(' stremio://a.example/manifest.json ')).toBe('https://a.example/manifest.json');
    expect(toHttpsUrl('https://a.example/manifest.json')).toBe('https://a.example/manifest.json');
    expect(manifestInfo({ behaviorHints: { configurationRequired: true } }).configurable).toBe(true);
    expect(manifestInfo({ resources: ['stream'] }).configurable).toBe(false);
  });

  it('bouton « Configurer » seulement pour un manifest configurable', async () => {
    expect(cards()).toHaveLength(3);
    expect(cards().every((c) => c.querySelector('.src-cfg') === null)).toBe(true); // aucun addon configurable
    await addExtension();
    const url = cards()[3]!.querySelector('[data-sf="url"]') as HTMLInputElement;
    url.value = 'stremio://configurable.example/cfg123/manifest.json';
    url.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(200);
    expect(cards()[3]!.querySelector('.src-name')!.textContent).toBe('Addon configurable');
    expect(cards()[3]!.querySelector('.src-cfg')).not.toBeNull();
    expect(url.value).toBe('https://configurable.example/cfg123/manifest.json'); // stremio:// converti dans le champ
  });

  it('l’engrenage ouvre l’avertissement (aucune page chargée) ; le menu propose ouvrir et copier', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const card = cards()[3];
    (card!.querySelector('.src-cfg') as HTMLElement).click();
    expect(document.querySelector('#modal .addon-cfg-warn')).not.toBeNull();
    expect(document.querySelector('#modal iframe')).toBeNull();
    expect(open).not.toHaveBeenCalled();
    (document.querySelector('[data-acw-cancel]') as HTMLElement).click();
    expect((document.getElementById('modal') as HTMLElement).hidden).toBe(true);
    (card!.querySelector('[data-src-menu]') as HTMLElement).click();
    expect(card!.querySelector('[data-src-open-config]')).not.toBeNull();
    expect(card!.querySelector('[data-src-copy]')).not.toBeNull();
    open.mockRestore();
  });

  it('« Coller » dans la fenêtre remplit le champ de la carte, relit le manifest et ferme ; sans lien, le dit', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clip });
    const card = cards()[3];
    (card!.querySelector('.src-cfg') as HTMLElement).click();
    (document.querySelector('[data-acw-go]') as HTMLElement).click();
    clip.readText.mockResolvedValueOnce('bonjour');
    (document.querySelector('[data-acw-paste]') as HTMLElement).click();
    await settle(50);
    expect(document.querySelector('.addon-cfg-status')!.textContent).toContain('Pas de lien d’installation');
    (document.querySelector('[data-acw-paste]') as HTMLElement).click();
    await settle(200);
    const url = card!.querySelector('[data-sf="url"]') as HTMLInputElement;
    expect(url.value).toBe('https://configurable.example/cfg456/manifest.json');
    expect((document.getElementById('modal') as HTMLElement).hidden).toBe(true);
  });

  it('un clic sur le fond ne ferme pas la fenêtre de configuration', () => {
    (cards()[3]!.querySelector('.src-cfg') as HTMLElement).click();
    (document.querySelector('[data-acw-go]') as HTMLElement).click();
    const m = document.getElementById('modal') as HTMLElement;
    m.click();
    expect(m.hidden).toBe(false);
    (document.getElementById('modal-close') as HTMLElement).click();
    expect(m.hidden).toBe(true);
  });

  it('« Copier l’URL » copie l’adresse du manifest ; retirer ramène à trois sources', async () => {
    const card = cards()[3];
    (card!.querySelector('[data-src-menu]') as HTMLElement).click();
    (card!.querySelector('[data-src-copy]') as HTMLElement).click();
    expect(clip.writeText).toHaveBeenCalledWith('https://configurable.example/cfg456/manifest.json');
    (cards()[3]!.querySelector('[data-src-menu]') as HTMLElement).click();
    (cards()[3]!.querySelector('[data-src-remove]') as HTMLElement).click();
    expect(cards()).toHaveLength(3);
  });
});

describe('avertissement « torrents seulement » (diagnostic quotidien)', () => {
  const cards = () => Array.from(document.querySelectorAll('#set-sources .src-card')) as HTMLElement[];
  const row = (card: HTMLElement) => card.querySelector('.src-safety') as HTMLElement;
  const KEY = 'ABCDEFGH12345678';
  const DAY = 24 * 60 * 60 * 1000;
  // Appels au flux de test d’une adresse (les fetch simulés), pour compter les diagnostics.
  const streamCalls = (marker: string): number =>
    (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter(([u]) => String(u).includes(marker)).length;
  // Ouverture de la page : relit les sources (diagnostic en arrière-plan), puis rend la liste.
  const openPage = async (sources: Array<Record<string, unknown>>): Promise<void> => {
    const { initSources, sourcesHTML } = await import('../src/ui/settings-sources');
    initSources(sources);
    const fresh = new DOMParser().parseFromString(sourcesHTML(), 'text/html').getElementById('set-sources')!;
    document.getElementById('set-sources')!.replaceWith(document.importNode(fresh, true));
    await settle(600);
  };

  it('pas de bouton « Rendre mes addons sûrs » ni de texte d’aide', () => {
    expect(document.querySelector('[data-set-safe]')).toBeNull();
    expect(document.getElementById('src-safe-sum')).toBeNull();
    expect(document.querySelector('#set-p-sources')!.textContent).not.toContain('Rendre mes addons sûrs');
    expect(document.querySelector('#set-p-sources')!.textContent).not.toContain('Vérifie que tes addons');
  });

  it('avertissement seulement pour un addon « torrents seulement » ; rien pour les autres', async () => {
    await openPage([
      { type: 'upstream', name: 'Torrents', url: 'https://configurable.example/cfg123/manifest.json' },
      { type: 'upstream', name: 'Clé', url: `https://torrentio.example/alldebrid=${KEY}|sort=qualitysize/manifest.json` },
      { type: 'upstream', name: 'Lisible', url: 'https://opaque.example/3f2b8c1e-aaaa-4bbb-8ccc-1234567890ab/manifest.json' },
    ]);
    const [torrents, keyed, readable] = cards();
    expect(row(torrents!).hasAttribute('hidden')).toBe(false);
    expect(row(torrents!).textContent).toContain('Ne renvoie que des torrents : aucune source lisible');
    expect(torrents!.querySelector('[data-safe-config]')).not.toBeNull();
    // Une clé dans l’adresse ne prouve rien : c’est la réponse de l’addon qui compte, et la clé n’est jamais affichée.
    expect(row(keyed!).hasAttribute('hidden')).toBe(false);
    expect(row(keyed!).textContent).not.toContain(KEY);
    // Lien lisible : rien d’affiché, pas de badge vert.
    expect(row(readable!).hasAttribute('hidden')).toBe(true);
    expect(row(readable!).textContent).toBe('');
    expect(readable!.querySelector('[data-safe-config]')).toBeNull();
  });

  it('« Configurer » ouvre l’avertissement de configuration, pas le navigateur', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const torrents = cards()[0];
    (torrents!.querySelector('[data-safe-config]') as HTMLElement).click();
    expect(document.querySelector('#modal .addon-cfg-warn')).not.toBeNull();
    expect(document.querySelector('#modal iframe')).toBeNull();
    expect(open).not.toHaveBeenCalled();
    (document.querySelector('[data-acw-cancel]') as HTMLElement).click();
    open.mockRestore();
  });

  it('diagnostic au plus une fois par jour et par addon ; l’avertissement reste affiché entre-temps', async () => {
    const sources = [{ type: 'upstream', name: 'Jour', url: 'https://configurable.example/jour1/manifest.json' }];
    const before = streamCalls('/jour1/stream/');
    await openPage(sources);
    expect(streamCalls('/jour1/stream/') - before).toBe(1);
    expect(row(cards()[0]!).hasAttribute('hidden')).toBe(false);
    await openPage(sources); // même jour : rien relancé, l’avertissement vient du stockage local
    await openPage(sources);
    expect(streamCalls('/jour1/stream/') - before).toBe(1);
    expect(row(cards()[0]!).hasAttribute('hidden')).toBe(false);
    // Le lendemain : un nouveau diagnostic.
    const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + DAY + 60_000);
    await openPage(sources);
    spy.mockRestore();
    expect(streamCalls('/jour1/stream/') - before).toBe(2);
  });
});

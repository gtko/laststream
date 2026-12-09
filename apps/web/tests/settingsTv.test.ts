// Réglages > Sources > « TV et chaînes » : box trouvées sur le réseau, chaînes gratuites, champ IPTV unique.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const M3U = '#EXTM3U url-tvg="http://epg.example/g.xml"\n#EXTINF:-1,TF1\nhttp://iptv.example/1.ts\n#EXTINF:-1,France 2\nhttp://iptv.example/2.ts\n';

function mockFetch(url: string): Response {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const u = new URL(url);
  if (u.pathname === '/config/schema') return json({ properties: {} });
  if (u.pathname === '/config/decode') return json({ services: {}, languages: {}, sources: [] });
  if (u.hostname === 'iptv.example' || u.hostname === 'srv.example') return new Response(M3U, { status: 200 });
  if (u.hostname === 'epg.example') return new Response('<tv></tv>', { status: 200 });
  return json({ error: 'not_found' }, 404);
}

const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const tv = () => document.querySelector('#tv-sources') as HTMLElement;
const click = (sel: string) => (tv().querySelector(sel) as HTMLElement).click();

let openSettings: () => Promise<void>;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => mockFetch(String(url))));
  window.scrollTo = () => undefined;
  location.hash = '#/settings';
  await import('../src/main');
  await settle(900);
  ({ showSettings: openSettings } = await import('../src/ui/settings.js'));
});

describe('TV et chaînes dans Sources', () => {
  it('navigateur : explique que la recherche se fait dans les apps ; Pluto et Samsung sont des interrupteurs', async () => {
    await openSettings();
    await settle(300);
    expect(tv().textContent).toContain('Un navigateur ne peut pas joindre ta box');
    const sw = tv().querySelector('[data-tv-fast="pluto"]') as HTMLElement;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    sw.click();
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(localStorage.getItem('laststream.tvHiddenSources')).toBe('["pluto"]');
    sw.click();
    expect(localStorage.getItem('laststream.tvHiddenSources')).toBe('[]');
  });

  it('un seul champ IPTV : dit ce qu’il a compris, ajoute les chaînes et retrouve le guide', async () => {
    const input = tv().querySelector('[data-box-url]') as HTMLInputElement;
    input.value = 'http://srv.example/get.php?username=a&password=b';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(tv().querySelector('#tv-iptv-kind')!.textContent).toContain('Compte Xtream reconnu');
    input.value = 'pas une adresse';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    click('[data-box-add]');
    expect(tv().querySelector('#tv-box-msg')!.textContent).toContain('Adresse invalide');
    input.value = 'http://iptv.example/list.m3u';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(tv().querySelector('#tv-iptv-kind')!.textContent).toContain('Lien de playlist');
    click('[data-box-add]');
    await vi.waitFor(() => expect(tv().querySelector('[data-box-list]')).not.toBeNull());
    const { getLists } = await import('../src/data/tvSources');
    const list = getLists().find((l) => l.url === 'http://iptv.example/list.m3u')!;
    expect(list.channels).toHaveLength(2);
    expect(list.guideUrl).toBe('http://epg.example/g.xml');
    expect(input.value).toBe('');
    // Désactiver puis retirer.
    click('[data-box-toggle="' + list.id + '"]');
    expect(getLists().find((l) => l.id === list.id)!.enabled).toBe(false);
    click('[data-box-remove="' + list.id + '"]');
    expect(getLists().some((l) => l.id === list.id)).toBe(false);
  });

  it('app : cherche les box du réseau et ajoute celle trouvée en un clic', async () => {
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    const { scanNetwork } = await import('../src/ui/settingsTv');
    await openSettings();
    await settle(300);
    await vi.waitFor(() => expect(tv().querySelector('[data-box-scan]:not([disabled])')).not.toBeNull());
    expect(tv().textContent).toContain('Livebox, Bbox, box SFR');
    await scanNetwork(true, async (c) => {
      if (c.id !== 'hdhomerun') throw new Error('absent');
      return [{ id: 'hdhr:1', list: 'hdhr', name: 'TF1', num: 1, logo: '', group: '', tvgId: '', qualities: [{ key: 'hd', url: 'http://hdhr/1' }] } as never];
    });
    expect(tv().querySelector('[data-box-model="hdhomerun"]')!.textContent).toContain('Trouvée sur ton réseau · 1 chaîne(s)');
    expect(tv().querySelector('[data-box-model="freebox"]')!.textContent).toContain('Rien trouvé');
    click('[data-box-pick="hdhomerun"]');
    const { getLists } = await import('../src/data/tvSources');
    expect(getLists().find((l) => l.id === 'hdhr')).toMatchObject({ kind: 'url', url: 'http://hdhomerun.local/lineup.m3u', synced: false });
    expect(tv().querySelector('[data-box-model="hdhomerun"]')!.textContent).toContain('Ajoutée');
    click('[data-box-remove="hdhr"]');
    delete (globalThis as { Capacitor?: unknown }).Capacitor;
  });
});

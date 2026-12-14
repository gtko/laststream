// @vitest-environment jsdom
/* Box Android TV : la WebView compte en dp (960×540 sur une TV 1080p), la page fixe sa largeur de mise en page (balise
 * viewport), allège son rendu (data-tv-lite) et coupe les bandes-annonces en fond tant qu'on ne les a pas réactivées. */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = { android: true };
vi.mock('../src/data/config', () => ({ isAndroidApp: () => app.android }));

const TV_UA = 'Mozilla/5.0 (Linux; Android 12; BRAVIA 4K VH2 Build/STT1.211025.001.Z4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const realUa = navigator.userAgent;
const setUa = (ua: string) => Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
const viewport = () => document.querySelector('meta[name="viewport"]')?.getAttribute('content');

const device = await import('../src/ui/device');
const { ambientOn } = await import('../src/ui/constants');

beforeEach(() => {
  document.head.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1">';
  localStorage.clear();
  delete document.documentElement.dataset.tvLite;
  delete document.documentElement.dataset.device;
  app.android = true;
  setUa(TV_UA);
});
afterEach(() => setUa(realUa));

describe('box Android TV', () => {
  it('reconnaît l’app Android sur une TV, pas webOS ni un ordinateur', () => {
    expect(device.isAndroidTvApp()).toBe(true);
    setUa('Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0 Safari/537.36');
    expect(device.isAndroidTvApp()).toBe(false);
    setUa(TV_UA);
    app.android = false;
    expect(device.isAndroidTvApp()).toBe(false);
  });

  it('dessine la page sur 1280 px par défaut et allège le rendu', () => {
    device.applyDeviceMode();
    expect(viewport()).toBe('width=1280, user-scalable=no');
    expect(document.documentElement.dataset.device).toBe('tv');
    expect(document.documentElement.dataset.tvLite).toBe('1');
  });

  it('applique tout de suite la taille choisie et la retient', () => {
    device.setTvUiWidth('1920');
    expect(viewport()).toBe('width=1920, user-scalable=no');
    expect(device.tvUiWidth()).toBe('1920');
  });

  it('ignore une taille inconnue', () => {
    localStorage.setItem('laststream.ui.tvWidth', '999');
    expect(device.tvUiWidth()).toBe('1280');
  });

  it('ne touche à rien hors d’une box', () => {
    app.android = false;
    setUa('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36');
    document.documentElement.dataset.tvLite = '1';
    device.applyDeviceMode();
    expect(viewport()).toBe('width=device-width, initial-scale=1');
    expect(document.documentElement.dataset.tvLite).toBeUndefined();
  });
});

describe('bandes-annonces en fond', () => {
  it('fiche active par défaut sur box TV ; aperçus vidéo accueil coupés par défaut et réactivables', () => {
    document.documentElement.dataset.tvLite = '1';
    expect(ambientOn()).toBe(true);
    expect(device.peekVideoOn()).toBe(false);
    device.setPeekVideoOn(true);
    expect(device.peekVideoOn()).toBe(true);
    localStorage.setItem('laststream.ambient', '0');
    expect(ambientOn()).toBe(false);
    expect(device.peekVideoOn()).toBe(false);
  });

  it('actives par défaut ailleurs, coupées à la demande', () => {
    expect(ambientOn()).toBe(true);
    expect(device.peekVideoOn()).toBe(true);
    localStorage.setItem('laststream.ambient', '0');
    expect(ambientOn()).toBe(false);
  });
});

describe('Réglages › Cet appareil', () => {
  it('propose la taille de l’interface sur une box seulement', async () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
    const { devicePanel } = await import('../src/ui/settingsPanels');
    const w = document.createElement('div');
    w.innerHTML = devicePanel();
    const seg = w.querySelector('[data-set-seg="tv-width"]')!;
    expect(Array.from(seg.querySelectorAll('[data-val]')).map((b) => b.getAttribute('data-val'))).toEqual(['1280', '1600', '1920']);
    expect(seg.querySelector('[aria-checked="true"]')!.getAttribute('data-val')).toBe('1280');
    app.android = false;
    w.innerHTML = devicePanel();
    expect(w.querySelector('[data-set-seg="tv-width"]')).toBeNull();
  });
});

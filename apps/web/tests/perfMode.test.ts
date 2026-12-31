import { afterEach, describe, expect, it } from 'vitest';
import { applyPerfMode, deviceIsModest, imgSize, isLite, liteWanted, markSlowDevice, onPerfApply, perfMode, setPerfMode } from '../src/ui/perf';
import { IMG, ambientOn } from '../src/ui/constants';

afterEach(() => { localStorage.clear(); history.replaceState(null, '', '/'); applyPerfMode(); });

describe('détection d’un appareil modeste', () => {
  it('box TV 2 Go, vieux téléphone, réseau lent ou économie de données', () => {
    expect(deviceIsModest({ deviceMemory: 2, hardwareConcurrency: 4 })).toBe(true);
    expect(deviceIsModest({ deviceMemory: 4, hardwareConcurrency: 4 })).toBe(true);
    expect(deviceIsModest({ hardwareConcurrency: 2 })).toBe(true);
    expect(deviceIsModest({ deviceMemory: 8, hardwareConcurrency: 8, connection: { effectiveType: '3g' } })).toBe(true);
    expect(deviceIsModest({ deviceMemory: 8, hardwareConcurrency: 8, connection: { saveData: true } })).toBe(true);
  });
  it('appareil courant ou inconnu : interface complète', () => {
    expect(deviceIsModest({ deviceMemory: 8, hardwareConcurrency: 8, connection: { effectiveType: '4g' } })).toBe(false);
    expect(deviceIsModest({ deviceMemory: 4, hardwareConcurrency: 8 })).toBe(false);
    expect(deviceIsModest({})).toBe(false);
  });
});

describe('forçage', () => {
  it('réglage local puis paramètre d’adresse', () => {
    expect(perfMode()).toBe('auto');
    setPerfMode('lite');
    expect(isLite()).toBe(true);
    expect(document.documentElement.dataset.lite).toBe('1');
    setPerfMode('full');
    expect(isLite()).toBe(false);
    setPerfMode('auto');
    expect(localStorage.getItem('laststream.perf')).toBeNull();
    history.replaceState(null, '', '/?lite=1');
    expect(perfMode()).toBe('lite');
    history.replaceState(null, '', '/?lite=0');
    expect(perfMode()).toBe('full');
    expect(liteWanted('auto', { deviceMemory: 2 })).toBe(true);
    expect(liteWanted('full', { deviceMemory: 2 })).toBe(false);
  });
});

describe('tailles d’images', () => {
  it('l’original seulement sur très grand écran, une taille en dessous en économie', () => {
    expect(imgSize('original', false, 1920)).toBe('w1280');
    expect(imgSize('original', false, 3840)).toBe('original');
    expect(imgSize('original', true, 3840)).toBe('w1280');
    expect(imgSize('w1280', true, 1920)).toBe('w780');
    expect(imgSize('w780', true)).toBe('w500');
    expect(imgSize('w500', true)).toBe('w342');
    expect(imgSize('w342', true, 1920, 2)).toBe('w342');
    expect(imgSize('w342', true, 1920, 1)).toBe('w185');
    expect(imgSize('w342', false, 1920, 1)).toBe('w342');
    expect(imgSize('h632', true)).toBe('h632');
    expect(imgSize('w780', false)).toBe('w780');
  });
  it('IMG suit le mode, les adresses complètes restent telles quelles', () => {
    setPerfMode('lite');
    expect(IMG('w1280', '/a.jpg')).toBe('https://image.tmdb.org/t/p/w780/a.jpg');
    expect(IMG('w1280', 'https://x/y.jpg')).toBe('https://x/y.jpg');
    setPerfMode('full');
    expect(IMG('w1280', '/a.jpg')).toBe('https://image.tmdb.org/t/p/w1280/a.jpg');
  });
});

describe('effets', () => {
  it('bandes-annonces en fond coupées en économie, sauf réactivation explicite', () => {
    setPerfMode('lite');
    expect(ambientOn()).toBe(false);
    localStorage.setItem('laststream.ambient', '1');
    expect(ambientOn()).toBe(true);
    setPerfMode('full');
    localStorage.removeItem('laststream.ambient');
    expect(ambientOn()).toBe(true);
  });
});

describe('appareil vu en difficulté', () => {
  const strong = { deviceMemory: 8, hardwareConcurrency: 8 };
  it('retenu en automatique, oublié quand la personne choisit l’interface complète', () => {
    expect(deviceIsModest(strong)).toBe(false);
    markSlowDevice();
    expect(deviceIsModest(strong)).toBe(true);
    expect(isLite()).toBe(true);
    setPerfMode('full');
    expect(isLite()).toBe(false);
    setPerfMode('auto');
    expect(deviceIsModest(strong)).toBe(false);
  });
  it('oublié après un mois', () => {
    localStorage.setItem('laststream.perf.slow', String(Date.now() - 1));
    expect(deviceIsModest(strong)).toBe(false);
  });
  it('prévient à chaque changement de mode', () => {
    let calls = 0;
    onPerfApply(() => { calls++; });
    setPerfMode('lite');
    expect(calls).toBe(2);
    onPerfApply(() => {});
  });
});

// Repli de langue au lancement : clé retenue, pas de mémorisation pour la relance, passage proposé quand la langue du profil arrive.
import { describe, expect, it } from 'vitest';
import { fallbackKeyOf, isFallbackLaunch, langLabel, langUpgradeOf } from '../src/player/langUpgrade';
import type { Recommendation } from '../src/sources/rank';
import type { SourceView } from '../src/sources/info';

const view = (k: string) => ({ index: k.charCodeAt(0), stream: { infoHash: k } }) as unknown as SourceView;
const keyOf = (v: SourceView) => String((v.stream as { infoHash: string }).infoHash);
const EN = view('en');
const FR = view('fr');
const rec = (v: SourceView, languageFallback: boolean): Recommendation => ({ view: v, languageFallback, reason: '' });

describe('fallbackKeyOf / isFallbackLaunch', () => {
  it('retient la source seulement pour un repli de langue', () => {
    expect(fallbackKeyOf(rec(EN, true), keyOf)).toBe('en');
    expect(fallbackKeyOf(rec(FR, false), keyOf)).toBe('');
    expect(fallbackKeyOf(null, keyOf)).toBe('');
  });
  it('la source en cours est-elle ce repli ?', () => {
    expect(isFallbackLaunch('en', EN, keyOf)).toBe(true);
    expect(isFallbackLaunch('en', FR, keyOf)).toBe(false);
    expect(isFallbackLaunch('', EN, keyOf)).toBe(false);
    expect(isFallbackLaunch(undefined, EN, keyOf)).toBe(false);
    expect(isFallbackLaunch('en', null, keyOf)).toBe(false);
  });
});

describe('langUpgradeOf', () => {
  it('propose la source dans la langue du profil arrivée après le lancement', () => {
    expect(langUpgradeOf({ fallbackKey: 'en', current: EN }, rec(FR, false), keyOf)).toBe(FR);
  });
  it('rien si déjà proposé, plus en repli, ou toujours rien de mieux', () => {
    expect(langUpgradeOf({ fallbackKey: 'en', offered: true, current: EN }, rec(FR, false), keyOf)).toBeNull();
    expect(langUpgradeOf({ fallbackKey: 'en', current: FR }, rec(FR, false), keyOf)).toBeNull();
    expect(langUpgradeOf({ fallbackKey: '', current: EN }, rec(FR, false), keyOf)).toBeNull();
    expect(langUpgradeOf({ fallbackKey: 'en', current: EN }, rec(EN, true), keyOf)).toBeNull();
    expect(langUpgradeOf({ fallbackKey: 'en', current: EN }, rec(EN, false), keyOf)).toBeNull();
    expect(langUpgradeOf({ fallbackKey: 'en', current: EN }, null, keyOf)).toBeNull();
  });
});

describe('langLabel', () => {
  it('nom court de la langue visée', () => {
    expect(langLabel('fr')).toBe('VF');
    expect(langLabel('original')).toBe('VO');
    expect(langLabel('multi')).toBe('multi-audio');
    expect(langLabel('en')).toBe('Anglais');
  });
});

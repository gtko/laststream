// Aperçus en direct des Réglages (Lecture, Langues) et résumés du menu.
import { beforeEach, describe, expect, it } from 'vitest';

import { setAutoplay, setResolutionCap, setSkipPref } from '../src/data/prefs';
import { getLangPrefs, setLangPrefs } from '../src/data/langPrefs';
import { audioSummary, capOfPreset, langPreviewHTML, navSubs, playbackPreviewHTML, qualityLine, qualityPresetOf, refreshPreviews, watchedMinutes } from '../src/ui/settingsPreview';

beforeEach(() => localStorage.clear());

describe('aperçu de Lecture', () => {
  it('minutes regardées selon ce qui est sauté', () => {
    expect(watchedMinutes({ intro: false, recap: false, next: false })).toBe(42);
    expect(watchedMinutes({ intro: true, recap: false, next: false })).toBe(40.5);
    expect(watchedMinutes({ intro: true, recap: true, next: true })).toBe(37.5);
  });

  it('préréglages de qualité et plafond de résolution se correspondent', () => {
    expect(qualityPresetOf('720p')).toBe('eco');
    expect(qualityPresetOf('auto')).toBe('balanced');
    expect(qualityPresetOf('2160p')).toBe('best');
    expect(qualityPresetOf('1080p')).toBe(''); // réglage fin : aucun préréglage coché
    expect(capOfPreset('eco')).toBe('720p');
    expect(capOfPreset('nope')).toBeNull();
  });

  it('légende de qualité en clair', () => {
    expect(qualityLine('720p', 1080)).toBe('Jusqu’en 720p');
    expect(qualityLine('auto', 1080)).toContain('selon ton écran');
    expect(qualityLine('auto', null)).toBe('Meilleure qualité disponible');
  });

  it('frise : les parties sautées sont estompées et nommées', () => {
    setSkipPref('intro', true);
    setSkipPref('recap', false);
    setSkipPref('nextEpisode', true);
    setResolutionCap('720p');
    const w = document.createElement('div');
    w.innerHTML = playbackPreviewHTML();
    expect(w.querySelectorAll('.set-pv-bar i').length).toBe(4);
    expect(w.querySelectorAll('.set-pv-bar i.is-skip').length).toBe(2);
    expect(w.textContent).toContain('Sur un épisode de 42 min, tu regardes 38,5 min');
    expect(w.textContent).toContain('intro passée, générique de fin coupé');
    expect(w.querySelector('strong')!.textContent).toBe('Jusqu’en 720p');
    setSkipPref('intro', false);
    setSkipPref('nextEpisode', false);
    w.innerHTML = playbackPreviewHTML();
    expect(w.querySelector('.set-pv-d')).toBeNull();
  });
});

describe('aperçu de Langues', () => {
  it('résume l’audio et les sous-titres, et se redessine après un changement', () => {
    const lp = getLangPrefs();
    expect(audioSummary({ ...lp, audio: 'fr', audio2: 'vo' })).toBe('Français, sinon Version originale');
    expect(audioSummary({ ...lp, audio: 'fr', audio2: 'none' })).toBe('Français');
    expect(audioSummary({ ...lp, audio: 'en', audio2: 'en' })).toBe('Anglais');
    const w = document.createElement('div');
    w.innerHTML = langPreviewHTML() + '<div data-set-preview="inconnu">x</div>';
    expect(w.querySelector('.set-pv-badge')!.textContent).toBe('Audio : Français, sinon Version originale');
    expect(w.querySelector('.set-pv-sub')!.textContent).toContain('Sous-titres : Français');
    setLangPrefs({ ...lp, subsOn: false, audio: 'ja', audio2: 'none' });
    refreshPreviews(w);
    expect(w.querySelector('.set-pv-badge')!.textContent).toBe('Audio : Japonais');
    expect(w.querySelector('.set-pv-sub')).toBeNull();
    expect(w.querySelector('.set-pv-nosub')!.textContent).toBe('Sans sous-titres');
    expect(w.querySelector('[data-set-preview="inconnu"]')!.textContent).toBe('x');
  });
});

describe('résumés du menu', () => {
  it('reflètent les valeurs du moment, avec une majuscule', () => {
    setSkipPref('intro', true);
    setSkipPref('nextEpisode', true);
    expect(navSubs().playback).toBe('Passe l’intro, enchaîne les épisodes');
    setSkipPref('nextEpisode', false);
    expect(navSubs().playback).toBe('Passe l’intro');
    setSkipPref('intro', false);
    setSkipPref('nextEpisode', true);
    expect(navSubs().playback).toBe('Enchaîne les épisodes');
    setSkipPref('nextEpisode', false);
    setAutoplay(true);
    expect(navSubs().playback).toBe('Démarre avec la meilleure source');
    setAutoplay(false);
    expect(navSubs().playback).toBeUndefined();
    expect(navSubs().audio).toContain('Français');
  });
});

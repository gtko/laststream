import { describe, expect, it } from 'vitest';
import {
  CLIP_MAX, CLIP_MIN, clampRange, clipErrorCode, clipFileName, defaultRange, gifTimes, lengthLabel, outputSize, pickAudioIndex,
  plainCue, timeLabel, windowAround, wrapLines,
} from '../src/clip/plan';

describe('clip : plage', () => {
  it('propose les 12 s avant la position et les 3 s après', () => {
    expect(defaultRange(100, 3600)).toEqual({ start: 88, end: 103 });
  });
  it('reste dans le titre au début et à la fin', () => {
    expect(defaultRange(2, 3600)).toEqual({ start: 0, end: 15 });
    expect(defaultRange(3599, 3600)).toEqual({ start: 3585, end: 3600 });
    expect(defaultRange(1, 8)).toEqual({ start: 0, end: 8 });
  });
  it('ne dépasse jamais 15 s : l’autre bord suit', () => {
    expect(clampRange(10, 40, 3600, 'start')).toEqual({ start: 10, end: 10 + CLIP_MAX });
    expect(clampRange(10, 40, 3600, 'end')).toEqual({ start: 40 - CLIP_MAX, end: 40 });
  });
  it('garde au moins 2 s', () => {
    expect(clampRange(50, 50.5, 3600, 'start')).toEqual({ start: 50, end: 50 + CLIP_MIN });
    expect(clampRange(50, 50.5, 3600, 'end')).toEqual({ start: 48.5, end: 50.5 });
  });
  it('borne à 0 et à la durée', () => {
    expect(clampRange(-5, 5, 3600, 'start')).toEqual({ start: 0, end: 5 });
    expect(clampRange(3590, 3700, 3600, 'end')).toEqual({ start: 3590, end: 3600 });
  });
  it('frise d’une minute autour de la position', () => {
    expect(windowAround(100, 3600)).toEqual({ start: 60, end: 120 });
    expect(windowAround(10, 3600)).toEqual({ start: 0, end: 60 });
    expect(windowAround(3595, 3600)).toEqual({ start: 3540, end: 3600 });
  });
});

describe('clip : sortie', () => {
  it('réduit à 720p sans agrandir, côtés pairs', () => {
    expect(outputSize(1920, 1080, 720)).toEqual({ width: 1280, height: 720 });
    expect(outputSize(640, 360, 720)).toEqual({ width: 640, height: 360 });
    expect(outputSize(1920, 800, 270)).toEqual({ width: 648, height: 270 });
    expect(outputSize(1001, 563, 720).width % 2).toBe(0);
  });
  it('10 images par seconde pour le GIF', () => {
    const t = gifTimes({ start: 10, end: 12 });
    expect(t).toHaveLength(20);
    expect(t[0]).toBe(10);
    expect(t[19]).toBeCloseTo(11.9);
  });
  it('nomme le fichier avec le titre, l’épisode et la position', () => {
    expect(clipFileName('Le Fabuleux Destin d’Amélie Poulain', 3723, 'mp4')).toBe('le-fabuleux-destin-d-amelie-poulain-1h02m03s.mp4');
    expect(clipFileName('Dark', 125, 'gif', { season: 1, episode: 3 })).toBe('dark-s01e03-2m05s.gif');
    expect(clipFileName('', 5, 'gif')).toBe('clip-0m05s.gif');
  });
  it('affiche les temps et les durées', () => {
    expect(timeLabel(65)).toBe('1:05');
    expect(timeLabel(3723)).toBe('1:02:03');
    expect(lengthLabel(15)).toBe('15 s');
    expect(lengthLabel(12.5)).toBe('12,5 s');
  });
});

describe('clip : sous-titres', () => {
  it('retire les balises', () => {
    expect(plainCue('{\\an8}<i>Bonjour</i>\n<font color="red">toi</font>')).toBe('Bonjour\ntoi');
  });
  it('coupe en lignes qui tiennent dans la largeur, 3 au plus', () => {
    const measure = (s: string) => s.length;
    expect(wrapLines('un deux trois quatre', 9, measure)).toEqual(['un deux', 'trois', 'quatre']);
    expect(wrapLines('a b c d e f g h', 1, measure)).toEqual(['a', 'b', '…']);
    expect(wrapLines('ligne un\nligne deux', 100, measure)).toEqual(['ligne un', 'ligne deux']);
  });
});

describe('clip : piste audio et erreurs', () => {
  it('garde la piste de la langue écoutée', () => {
    expect(pickAudioIndex(['eng', 'fre'], 'fr')).toBe(1);
    expect(pickAudioIndex(['en', 'fr'], 'fr')).toBe(1);
    expect(pickAudioIndex(['eng', 'jpn'], 'fr')).toBe(0);
    expect(pickAudioIndex([], 'fr')).toBe(0);
  });
  it('classe les erreurs', () => {
    expect(clipErrorCode(new Error('clip_codec'))).toBe('codec');
    expect(clipErrorCode(new Error('clip_blocked'))).toBe('blocked');
    expect(clipErrorCode(new DOMException('x', 'AbortError'))).toBe('canceled');
    expect(clipErrorCode(new Error('range_http_404'))).toBe('source_unreadable');
    expect(clipErrorCode(new Error('boom'))).toBe('failed');
  });
});

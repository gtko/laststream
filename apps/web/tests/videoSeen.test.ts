// Vidéos YouTube vues (data/videoSeen.ts) : format compact du réglage, coche par profil, synchro du compte,
// import de l'historique Google Takeout (JSON et HTML).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ putSettings: vi.fn(async () => ({ settings: {} })), getSettings: vi.fn(async () => ({ settings: {} as Record<string, unknown> })) }));
const authState = vi.hoisted(() => ({ server: false, profile: { id: 'p1' } as { id: string } | null }));
vi.mock('../src/data/userApi', () => api);
vi.mock('../src/data/auth', () => ({
  auth: { get profile() { return authState.profile; } },
  isServerMode: () => authState.server,
}));

import {
  addSeenVideos, applySeenSetting, decodeSeen, encodeSeen, isVideoSeen, parseWatchHistory, pickWatched, resetSeenForTests,
  SEEN_EVENT, SEEN_MAX, SEEN_SETTING, seenVideos, setVideoSeen,
} from '../src/data/videoSeen';

const A = 'dQw4w9WgXcQ';
const B = 'abcdefghijk';
const C = 'ZZZZZZZZZZ_';
const UC = 'UCsXVk37bltHxD1rDPwtNM8Q';
const UC2 = 'UC0intLFzLaudFG-xAvUEO-A';
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => 'v' + String(i).padStart(10, '0'));

beforeEach(() => {
  localStorage.clear();
  authState.server = false;
  authState.profile = { id: 'p1' };
  api.putSettings.mockClear();
  resetSeenForTests();
});

describe('format compact du réglage', () => {
  it('aller-retour, sans doublon ni identifiant invalide', () => {
    expect(encodeSeen([A, 'court', B, A])).toBe(A + B);
    expect(decodeSeen(A + B)).toEqual([A, B]);
    expect(decodeSeen(A + A)).toEqual([A]);
  });

  it('valeur abîmée : liste vide', () => {
    expect(decodeSeen(A + 'x')).toEqual([]);
    expect(decodeSeen('<script>abc')).toEqual([]);
    expect(decodeSeen(42)).toEqual([]);
    expect(decodeSeen(null)).toEqual([]);
  });

  it('tient dans les 4 Ko d un réglage', () => {
    const packed = encodeSeen(ids(SEEN_MAX + 50));
    expect(packed.length).toBe(SEEN_MAX * 11);
    expect(new TextEncoder().encode(JSON.stringify(packed)).byteLength).toBeLessThanOrEqual(4096);
    expect(decodeSeen(packed)).toHaveLength(SEEN_MAX);
  });
});

describe('coche par profil', () => {
  it('coche, décoche, relu depuis l appareil, annonce le changement', async () => {
    const heard = vi.fn();
    window.addEventListener(SEEN_EVENT, heard);
    await setVideoSeen(A, true);
    await setVideoSeen(B, true);
    expect(seenVideos()).toEqual([B, A]);
    resetSeenForTests();
    expect(isVideoSeen(A)).toBe(true);
    await setVideoSeen(A, false);
    expect(isVideoSeen(A)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(3);
    window.removeEventListener(SEEN_EVENT, heard);
  });

  it('rien ne change : aucune écriture', async () => {
    authState.server = true;
    await setVideoSeen(A, false);
    await setVideoSeen('invalide', true);
    expect(api.putSettings).not.toHaveBeenCalled();
  });

  it('chaque profil a sa liste', async () => {
    await setVideoSeen(A, true);
    authState.profile = { id: 'p2' };
    expect(isVideoSeen(A)).toBe(false);
    authState.profile = null;
    expect(seenVideos()).toEqual([]);
  });

  it('avec un compte : écrit le réglage du profil', async () => {
    authState.server = true;
    await setVideoSeen(A, true);
    expect(api.putSettings).toHaveBeenCalledWith('p1', { [SEEN_SETTING]: A });
  });

  it('valeur du compte : remplace la copie de l appareil', async () => {
    await setVideoSeen(A, true);
    expect(applySeenSetting(B + C)).toBe(true);
    expect(seenVideos()).toEqual([B, C]);
    expect(applySeenSetting(B + C)).toBe(false);
    expect(applySeenSetting(undefined)).toBe(false);
    resetSeenForTests();
    expect(seenVideos()).toEqual([B, C]);
  });

  it('ajout en masse : devant les anciennes, compte les nouvelles', async () => {
    await setVideoSeen(A, true);
    expect(await addSeenVideos([B, A, C])).toBe(2);
    expect(seenVideos()).toEqual([B, A, C]);
    expect(await addSeenVideos([A])).toBe(0);
    expect(await addSeenVideos(ids(SEEN_MAX + 10))).toBe(SEEN_MAX);
    expect(seenVideos()).toHaveLength(SEEN_MAX);
  });
});

describe('historique Google Takeout', () => {
  const json = JSON.stringify([
    { header: 'YouTube', title: 'Watched X', titleUrl: 'https://www.youtube.com/watch?v=' + A, subtitles: [{ name: 'Chaîne', url: 'https://www.youtube.com/channel/' + UC }] },
    { header: 'YouTube Music', title: 'Watched song', titleUrl: 'https://music.youtube.com/watch?v=' + C },
    { header: 'YouTube', title: 'Pub', titleUrl: 'https://www.youtube.com/watch?v=' + C, details: [{ name: 'From Google Ads' }] },
    { header: 'YouTube', title: 'Watched Y', titleUrl: 'https://www.youtube.com/watch?v=' + B },
    { header: 'YouTube', title: 'Watched X again', titleUrl: 'https://www.youtube.com/watch?v=' + A },
    { header: 'YouTube', title: 'Supprimée', titleUrl: 'https://www.youtube.com/watch?v=court' },
    null,
  ]);

  it('JSON : vidéos YouTube seulement, sans pubs ni doublon, dans l ordre', () => {
    expect(parseWatchHistory(json)).toEqual([{ id: A, ch: UC }, { id: B, ch: '' }]);
  });

  it('JSON avec le signe = échappé comme dans l export', () => {
    expect(parseWatchHistory(json.replace(/watch\?v=/g, 'watch?v\\u003d'))).toEqual([{ id: A, ch: UC }, { id: B, ch: '' }]);
  });

  it('HTML : une cellule par visionnage', () => {
    const cell = (v: string, ch: string, extra = ''): string =>
      '<div class="outer-cell mdl-cell"><div class="content-cell">Vous avez regardé <a href="https://www.youtube.com/watch?v&#61;' + v + '">T</a><br>' +
      (ch ? '<a href="https://www.youtube.com/channel/' + ch + '">C</a>' : '') + extra + '</div></div>';
    const html = '<html><body>' + cell(A, UC) + cell(C, '', 'From Google Ads') + cell(B, UC2) + cell(A, UC) +
      '<div class="outer-cell"><a href="https://music.youtube.com/watch?v=' + C + '">M</a></div></body></html>';
    expect(parseWatchHistory(html)).toEqual([{ id: A, ch: UC }, { id: B, ch: UC2 }]);
  });

  it('fichier sans rapport : rien', () => {
    expect(parseWatchHistory('[1, 2')).toEqual([]);
    expect(parseWatchHistory('Channel Id,Channel Url')).toEqual([]);
  });

  it('chaînes suivies d abord, puis le reste, borné', () => {
    const entries = [{ id: A, ch: '' }, { id: B, ch: UC }, { id: C, ch: UC2 }];
    expect(pickWatched(entries, new Set([UC]))).toEqual([B, A, C]);
    expect(pickWatched(ids(SEEN_MAX + 5).map((id) => ({ id, ch: '' })), new Set())).toHaveLength(SEEN_MAX);
  });
});

import { describe, expect, it } from 'vitest';
import { listenLinks, musicHints } from '../src/music/musicView';

describe('listenLinks', () => {
  it('cherche le morceau sur Spotify et Deezer, garde le lien Apple Music', () => {
    const links = listenLinks({ title: 'Nightcall', artist: 'Kavinsky', url: 'https://music.apple.com/fr/album/x/1?i=11' });
    expect(links.map((l) => l.url)).toEqual([
      'https://open.spotify.com/search/Kavinsky%20Nightcall',
      'https://www.deezer.com/search/Kavinsky%20Nightcall',
      'https://music.apple.com/fr/album/x/1?i=11',
    ]);
    expect(listenLinks({ title: 'A', artist: 'B', url: null })[2]?.url).toBe('https://music.apple.com/search?term=B%20A');
  });
});

describe('musicHints', () => {
  const cues = [
    { start: 100, end: 102, text: '♪ Nightcall, Kavinsky ♪' },
    { start: 103, end: 105, text: 'Bonjour.' },
    { start: 106, end: 108, text: '[<i>soft music playing</i>]' },
    { start: 300, end: 302, text: '♪ trop loin ♪' },
    { start: 109, end: 110, text: '(chanson à la radio)' },
  ];
  it('garde les répliques musicales autour de la pause', () => {
    expect(musicHints(cues, 110)).toEqual(['♪ Nightcall, Kavinsky ♪', '[soft music playing]', '(chanson à la radio)']);
  });
});

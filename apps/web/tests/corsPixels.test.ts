// « Qui est à l'écran ? » en mode TV : un flux d'une autre origine est demandé en CORS pour en lire l'image, repli sans CORS,
// et un hôte qui a refusé n'est plus essayé pendant la session.
import { describe, expect, it } from 'vitest';
import { HtmlEngine } from '../src/player/engines';
import { corsRefused, refuseCors } from '../src/player/nightPref';

function engine(wanted: boolean) {
  const v = document.createElement('video');
  v.play = () => Promise.resolve();
  const e = new HtmlEngine(v);
  e.pixelsWanted = () => wanted;
  return { e, v };
}

describe('lecture des pixels en CORS (mode TV)', () => {
  it('sans besoin de pixels : pas de CORS', async () => {
    const { e, v } = engine(false);
    await e.load({ url: 'https://flux-a.example/film.mp4' });
    expect(v.getAttribute('crossorigin')).toBeNull();
  });

  it('CORS demandé, refusé : relance sans CORS, puis l’hôte n’est plus essayé', async () => {
    const { e, v } = engine(true);
    await e.load({ url: 'https://flux-b.example/film.mp4', startAt: 42 });
    expect(v.crossOrigin).toBe('anonymous');
    v.dispatchEvent(new Event('error'));
    expect(v.getAttribute('crossorigin')).toBeNull();
    expect(corsRefused('https://flux-b.example/autre.mp4')).toBe(true);
    await e.load({ url: 'https://flux-b.example/suite.mp4' });
    expect(v.getAttribute('crossorigin')).toBeNull();
  });

  it('adresse illisible : aucun hôte retenu', () => {
    refuseCors('http://[');
    expect(corsRefused('http://[')).toBe(false);
  });
});

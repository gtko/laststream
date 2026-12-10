// Modèle de fiche (ui/ficheModel) construit à partir d'une réponse TMDB complète : équipe, pays, langues, sociétés,
// date de sortie locale, statut traduit.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('hls.js', () => ({ default: class { static isSupported = () => false; } }));

let buildModel: typeof import('../src/ui/ficheModel').buildModel;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  ({ buildModel } = await import('../src/ui/ficheModel'));
});

const RAW = {
  title: 'Dune', original_title: 'Dune', release_date: '2021-09-15', runtime: 155, status: 'Released', original_language: 'en',
  spoken_languages: [{ iso_639_1: 'en' }, { iso_639_1: 'fr' }],
  production_countries: [{ iso_3166_1: 'US' }],
  production_companies: [{ name: 'Legendary' }, { name: 'Villeneuve Films' }],
  credits: {
    cast: [{ id: 1, name: 'Timothée Chalamet', character: 'Paul', profile_path: '/p.jpg' }],
    crew: [{ id: 2, name: 'Denis Villeneuve', job: 'Director' }, { id: 3, name: 'Jon Spaihts', job: 'Screenplay' }, { id: 3, name: 'Jon Spaihts', job: 'Screenplay' }],
  },
  genres: [{ id: 878, name: 'Science-Fiction' }],
  release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [{ release_date: '2021-09-15T00:00:00Z', type: 3 }] }] },
};

describe('buildModel', () => {
  it('reprend l’équipe, les pays, les langues et les sociétés d’un film', () => {
    const m = buildModel('movie', 438631, RAW, null, null);
    expect(m.key).toBe('movie:438631');
    expect(m.directors).toEqual([{ id: 2, name: 'Denis Villeneuve' }]);
    expect(m.cast[0]).toMatchObject({ id: 1, name: 'Timothée Chalamet', role: 'Paul' });
    expect(m.companies).toEqual(['Legendary', 'Villeneuve Films']);
    expect(m.countries).toHaveLength(1);
    expect(m.spoken).toHaveLength(2);
    expect(m.genres).toEqual(['Science-Fiction']);
    expect(m.releaseFR).toBe('2021-09-15');
    expect(m.status).not.toBe('');
  });

  it('série : créateurs, chaînes, pays d’origine', () => {
    const m = buildModel('tv', 1399, {
      name: 'Série', first_air_date: '2011-04-17', created_by: [{ id: 9, name: 'Créateur' }], networks: [{ name: 'HBO' }],
      origin_country: ['US'], episode_run_time: [55],
    }, null, null);
    expect(m.directors).toEqual([{ id: 9, name: 'Créateur' }]);
    expect(m.networks).toEqual(['HBO']);
    expect(m.countries).toHaveLength(1);
    expect(m.minutes).toBe(55);
  });
});

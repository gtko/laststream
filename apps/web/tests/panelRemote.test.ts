// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { episodesHtml } from '../src/player/panels';
import { defaultEpisodeTarget, episodeRows, nextEpisodeTarget, tvEpisodesKey } from '../src/player/panelRemote';

const ep = (n: number) => ({ episode: n, name: 'É' + n, overview: 'Résumé ' + n, airDate: '2020-01-0' + n, runtime: 50, still: '', aired: true, watched: false, progress: 0 });
const data = (season = 2) => ({
  title: 'Spartacus', logo: '', season, seasons: [1, 2, 3].map((s) => ({ season: s, count: 3 })), total: 3, watchedCount: 0, query: '', loading: false, error: false, backdrop: '',
  current: { season: 2, episode: 2 }, episodes: [ep(1), ep(2), ep(3)],
});

function mount(): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'lp-panel is-eps';
  panel.innerHTML = episodesHtml(data() as never); // eslint-disable-line laststream/no-html-sink -- HTML de test
  document.body.appendChild(panel);
  return panel;
}

afterEach(() => { document.body.innerHTML = ''; delete document.documentElement.dataset.device; });

describe('panneau Épisodes en mode TV : rien que des cibles OK', () => {
  it('pastilles de saison au lieu de la liste déroulante ; ni recherche, ni petits boutons, ni pied', () => {
    document.documentElement.dataset.device = 'tv';
    const html = episodesHtml(data() as never);
    expect(html).not.toContain('<select');
    expect(html).toContain('lp-eps-seasons');
    expect(html).toContain('class="lp-chip is-on" data-act="season" data-season="2"'); // saison affichée en pastille active
    expect(html).not.toContain('data-act="ep-search"');
    expect(html).not.toContain('lp-ep-more');
    expect(html).not.toContain('data-act="ep-seen"');
    expect(html).not.toContain('lp-eps-foot');
    expect(html).toContain('data-act="ep-next-unseen"');
  });
  it('hors TV, le panneau garde la liste déroulante et la recherche', () => {
    const html = episodesHtml(data() as never);
    expect(html).toContain('<select');
    expect(html).toContain('data-act="ep-search"');
    expect(html).not.toContain('lp-eps-seasons');
  });
});

describe('navigation en rangées (comme Netflix)', () => {
  it('rangées : Prochain non vu, pastilles, puis un épisode par rangée', () => {
    document.documentElement.dataset.device = 'tv';
    const rows = episodeRows(mount());
    expect(rows.map((r) => r.length)).toEqual([1, 3, 1, 1, 1]);
  });
  it('départ sur l\'épisode en cours', () => {
    document.documentElement.dataset.device = 'tv';
    const panel = mount();
    expect(defaultEpisodeTarget(panel)?.dataset.episode).toBe('2');
  });
  it('haut depuis le 1er épisode : pastille de la saison affichée ; gauche/droite entre pastilles ; rien au bord', () => {
    document.documentElement.dataset.device = 'tv';
    const rows = episodeRows(mount());
    const at = (r: number, c = 0): HTMLElement => rows[r]?.[c] as HTMLElement;
    const pill = nextEpisodeTarget(rows, at(2), 'ArrowUp') as HTMLElement;
    expect(pill.dataset.season).toBe('2');
    expect(nextEpisodeTarget(rows, pill, 'ArrowLeft')?.dataset.season).toBe('1');
    expect(nextEpisodeTarget(rows, at(1, 2), 'ArrowRight')).toBeNull();
    expect(nextEpisodeTarget(rows, at(3), 'ArrowLeft')).toBeNull(); // épisode : pas de déplacement latéral
    expect(nextEpisodeTarget(rows, pill, 'ArrowDown')?.dataset.episode).toBe('1');
    expect(nextEpisodeTarget(rows, at(0), 'ArrowUp')).toBeNull();
  });
  it('tvEpisodesKey : focus hors des rangées → épisode en cours ; puis bas → suivant ; autres touches non prises', () => {
    document.documentElement.dataset.device = 'tv';
    const panel = mount();
    expect(tvEpisodesKey(panel, 'ArrowDown')).toBe(true);
    expect((document.activeElement as HTMLElement).dataset.episode).toBe('2');
    tvEpisodesKey(panel, 'ArrowDown');
    expect((document.activeElement as HTMLElement).dataset.episode).toBe('3');
    tvEpisodesKey(panel, 'ArrowDown'); // dernière rangée : reste
    expect((document.activeElement as HTMLElement).dataset.episode).toBe('3');
    expect(tvEpisodesKey(panel, 'Enter')).toBe(false);
  });
});

/* « Ce soir ? » : en tête de #/choisir, un titre proposé tout de suite pour l'humeur choisie, avec Lire et Un autre.
 * La pile : d'abord les titres trouvés par l'IA (récents, proches des goûts du profil, data/pickAi.ts), puis buildDeck
 * (vus et masqués retirés, récents d'abord). Sans durée choisie, elle est déduite de l'heure (autoLength) pour ne pas
 * finir trop tard. Le titre affiché est complété par sa fiche TMDB (durée, genres) : heure de fin. */
import { autoLength, buildDeck, type PickFilters, type PickTitle } from '../data/pick';
import { clockAt, endsAt } from '../data/endTime';
import { aiDeck, mergeDecks } from '../data/pickAi';
import { tmdb } from '../data/lt';
import { t } from '../i18n';
import { IMG } from './constants';
import { ficheHash } from './ficheRoute';
import { esc } from './util';

/** Sélection telle que la garde pickSel.js (média en texte). */
export interface LooseFilters { media: string; mood?: string; length?: string }

const toFilters = (s: LooseFilters): PickFilters => ({
  media: s.media === 'tv' ? 'tv' : 'movie', ...(s.mood ? { mood: s.mood } : {}), ...(s.length ? { length: s.length } : {}),
});

/** Fiche réduite : durée (minutes, épisode pour une série) et genres. */
export interface TonightDetail {
  minutes: number;
  genres: string[];
}

export interface TonightDeps {
  deck: (f: PickFilters) => Promise<PickTitle[]>;
  detail: (it: PickTitle) => Promise<TonightDetail>;
  play: (key: string, opener: HTMLElement) => void;
  now: () => Date;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const readDetail = (raw: any, tv: boolean): TonightDetail => ({
  minutes: Number(tv ? (raw?.episode_run_time ?? [])[0] : raw?.runtime) || 0,
  genres: Array.isArray(raw?.genres) ? raw.genres.map((g: any) => String(g?.name ?? '')).filter(Boolean).slice(0, 2) : [],
});
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Fiche TMDB d'un titre (durée, genres) ; vide en cas d'échec : la carte s'affiche sans heure de fin. */
export const fetchDetail = (it: PickTitle): Promise<TonightDetail> =>
  tmdb<unknown>(it.type + '/' + it.id).then((raw) => readDetail(raw, it.type === 'tv'), () => ({ minutes: 0, genres: [] }));

/** Filtres effectivement appliqués : la durée choisie, sinon celle de l'heure. */
export function tonightFilters(f: PickFilters, now: Date): PickFilters {
  if (f.length) return f;
  const length = autoLength(f.media, now);
  return length ? { ...f, length } : f;
}

/**
 * Phrase sous les filtres quand la durée vient de l'heure. Honnête sur l'heure de fin : « finir avant minuit » seulement
 * s'il reste assez de temps pour un film de cette durée, sinon « un film court ».
 */
export function tonightNote(sel: LooseFilters, now: Date): string {
  const f = toFilters(sel);
  const auto = f.length ? '' : autoLength(f.media, now);
  if (!auto) return '';
  const time = clockAt(now.getTime());
  const left = 24 * 60 - (now.getHours() * 60 + now.getMinutes());
  if (auto === 'moyen') return t('Il est {time} : un film de moins de 2 h, pour finir avant minuit.', { time });
  if (now.getHours() >= 18 && left >= 95) return t('Il est {time} : un film d’1 h 30 au plus, pour finir avant minuit.', { time });
  return t('Il est {time} : un film court, pour ne pas finir trop tard.', { time });
}

const duration = (min: number): string => (min >= 60 ? Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0') : min + ' min');

/** Ligne d'infos : genres, durée, année, note, heure de fin (film). */
export function metaLine(it: PickTitle, d: TonightDetail, now: Date): string {
  const parts = [...d.genres];
  if (d.minutes) parts.push(it.type === 'tv' ? t('{d} par épisode', { d: duration(d.minutes) }) : duration(d.minutes));
  if (it.year) parts.push(it.year);
  if (it.vote) parts.push((Math.round(it.vote * 10) / 10).toLocaleString() + '/10');
  if (d.minutes && it.type === 'movie') parts.push(t('fini vers {time}', { time: clockAt(endsAt(now.getTime(), d.minutes * 60)) }));
  return parts.join(' · ');
}

/** Tirage suivant montré en vignette : le titre et sa place dans la pile. */
export interface TonightNext { it: PickTitle; at: number }

/** Vignettes des tirages suivants : un clic (ou OK) les affiche en grand. */
function nextHTML(list: readonly TonightNext[]): string {
  if (!list.length) return '';
  return '<div class="pk-tn-next"><p class="pk-tn-next-h">' + esc(t('Tirages suivants')) + '</p><div class="pk-tn-next-l" data-nav>' +
    list.map(({ it, at }) => {
      const img = IMG('w300', it.backdropPath) || IMG('w185', it.posterPath);
      return '<button type="button" class="pk-tn-alt" data-tn-go="' + at + '"><span class="pk-tn-alt-i">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : '') + '</span>' +
        '<span class="pk-tn-alt-t">' + esc(it.name) + '</span>' + (it.year ? '<span class="pk-tn-alt-m">' + esc(it.year) + '</span>' : '') + '</button>';
    }).join('') + '</div></div>';
}

/**
 * Titre proposé en affiche plein écran (pur) : image de fond, titre, infos, Lire / Un autre / Fiche, et les tirages suivants.
 * `pos.n` : rang du tirage, à partir de 1 ; `pos.upcoming` : les tirages suivants. Le titre n'est pas un lien (la télécommande ne doit pas s'y arrêter).
 */
export function cardHTML(it: PickTitle & { ai?: boolean }, d: TonightDetail, now: Date, pos: { n: number; upcoming?: readonly TonightNext[] }): string {
  const { n, upcoming = [] } = pos;
  const img = IMG('w1280', it.backdropPath) || IMG('w780', it.posterPath);
  const fiche = esc(ficheHash(it.type, it.id));
  return '<article class="pk-tn" aria-labelledby="pk-tn-t">' +
    '<a class="pk-tn-media" href="' + fiche + '" data-go tabindex="-1" aria-hidden="true">' +
    (img ? '<img src="' + esc(img) + '" alt="" decoding="async">' : '') + '</a><div class="pk-tn-shade" aria-hidden="true"></div>' +
    '<div class="pk-tn-body"><p class="pk-tn-eyebrow">' + esc(t('Ce soir ?')) + ' · ' + esc(it.ai ? t('Choisi pour toi par l’IA · n° {n}', { n }) : t('Proposition n° {n}', { n })) + '</p>' +
    '<h2 class="pk-tn-title" id="pk-tn-t">' + esc(it.name) + '</h2>' +
    '<p class="pk-tn-meta">' + esc(metaLine(it, d, now)) + '</p>' +
    (it.overview ? '<p class="pk-tn-ov">' + esc(it.overview) + '</p>' : '') +
    actionsHTML(fiche) + '</div>' + nextHTML(upcoming) + '</article>';
}

/** Boutons de l'affiche : Lire maintenant, Un autre, Fiche (`fiche` : adresse déjà échappée). */
function actionsHTML(fiche: string): string {
  return '<div class="pk-tn-actions" data-nav><button type="button" class="btn btn-primary" data-tn-play>' + esc(t('Lire maintenant')) + '</button>' +
    '<button type="button" class="btn btn-ghost" data-tn-next>' + esc(t('Un autre')) + '</button>' +
    '<a class="btn btn-ghost" href="' + fiche + '" data-go>' + esc(t('Fiche')) + '</a></div>';
}

const loadingHTML = (): string => '<div class="pk-tn pk-tn-sk" aria-busy="true"><span class="sk pk-tn-media"></span><div class="pk-tn-body"><span class="sk sk-title"></span></div></div>';
/** Nombre de tirages suivants montrés en vignettes. */
const UPCOMING = 3;
const emptyHTML = (): string => '<p class="row-msg" role="status">' + esc(t('Rien trouvé pour cette humeur. Essaie une autre durée ou « Surprends-moi ».')) + '</p>';

/** Proposition en cours dans `host` : une pile par sélection, « Un autre » passe au titre suivant. */
export class Tonight {
  private deck: PickTitle[] = [];
  private at = 0;
  private run = 0;

  constructor(private readonly host: HTMLElement, private readonly deps: TonightDeps) {
    host.addEventListener('click', (e) => {
      const b = e.target instanceof Element ? e.target.closest('[data-tn-play], [data-tn-next], [data-tn-go]') : null;
      if (!(b instanceof HTMLElement)) return;
      e.preventDefault();
      const cur = this.deck[this.at];
      if (b.dataset.tnGo !== undefined) void this.show(Number(b.dataset.tnGo));
      else if (b.hasAttribute('data-tn-next')) void this.next(true);
      else if (cur) this.deps.play(cur.key, b);
    });
  }

  /** Nouvelle sélection (celle de pickSel.js : média en texte libre) : nouvelle pile, premier titre. */
  async start(sel: LooseFilters): Promise<void> {
    const my = ++this.run;
    this.host.innerHTML = loadingHTML(); // eslint-disable-line laststream/no-html-sink -- gabarit fixe
    let deck: PickTitle[] = [];
    try { deck = await this.deps.deck(tonightFilters(toFilters(sel), this.deps.now())); } catch (_) { deck = []; }
    if (my !== this.run) return;
    this.deck = deck;
    this.at = -1;
    await this.next(false);
  }

  /** Titre suivant (retour au début en fin de pile). `focus` : le bouton « Un autre » garde le focus. */
  async next(focus: boolean): Promise<void> {
    if (!this.deck.length) { this.host.innerHTML = emptyHTML(); return; } // eslint-disable-line laststream/no-html-sink -- gabarit fixe
    await this.show((this.at + 1) % this.deck.length, focus);
  }

  /** Affiche le titre `at` de la pile (vignette choisie ou tirage suivant). */
  async show(at: number, focus = true): Promise<void> {
    const my = this.run;
    const it = this.deck[at];
    if (!it) return;
    this.at = at;
    const d = await this.deps.detail(it);
    if (my !== this.run || this.deck[this.at] !== it) return;
    const upcoming: TonightNext[] = [];
    for (let k = 1; k <= UPCOMING && k < this.deck.length; k++) {
      const j = (at + k) % this.deck.length;
      const x = this.deck[j];
      if (x) upcoming.push({ it: x, at: j });
    }
    // eslint-disable-next-line laststream/no-html-sink -- textes TMDB échappés par esc
    this.host.innerHTML = cardHTML(it, d, this.deps.now(), { n: at + 1, upcoming });
    if (focus) (this.host.querySelector('[data-tn-next]') as HTMLElement | null)?.focus({ preventScroll: true });
  }

  /** Page quittée : les réponses en retard sont ignorées. */
  stop(): void { this.run++; }
}

/** Pose « Ce soir ? » dans `#pk-tn` de `root` et propose un premier titre ; null sans emplacement. */
export function mountTonight(root: ParentNode | null, sel: LooseFilters, deps: TonightDeps = liveDeps()): Tonight | null {
  const host = root?.querySelector('#pk-tn');
  if (!(host instanceof HTMLElement)) return null;
  const tn = new Tonight(host, deps);
  void tn.start(sel);
  return tn;
}

/** Dépendances réelles (playTitle chargé à la demande pour ne pas tirer le menu contextuel avec la page). */
export const liveDeps = (): TonightDeps => ({
  deck: async (f) => {
    const now = new Date();
    const [ai, base] = await Promise.all([aiDeck(f, now), buildDeck(f, 30).catch(() => [])]);
    return mergeDecks(ai, base, now);
  },
  detail: fetchDetail,
  play: (key, opener) => { void import('./ctxmenu.js').then((m) => m.playTitle(key, opener, false)); },
  now: () => new Date(),
});

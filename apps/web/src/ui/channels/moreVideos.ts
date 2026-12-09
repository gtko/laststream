/*
 * Onglet Vidéos de l'espace Streaming : défilement infini. Les nouveautés (flux RSS) s'affichent tout de suite, puis les
 * vidéos plus anciennes des chaînes arrivent par pages quand on approche du bas (souris, doigt ou télécommande).
 */
import { type FeedVideo, loadMoreVideos, type VideosPage } from '../../data/channels';
import { t as tr } from '../../i18n';
import { esc } from '../util.js';

/** Pages vides d'affilée (toutes déjà affichées) lues d'un coup avant d'abandonner pour ce tour. */
const MAX_EMPTY_PAGES = 3;
/** Distance au bas de la page à laquelle la suite se charge. */
export const MORE_MARGIN = '1200px 0px';

export class VideoPager {
  readonly videos: FeedVideo[];
  /** Vidéos du flux affichées d'emblée (les nouveautés). */
  readonly seedCount: number;
  done = false;
  failed = false;
  private offset = 0;
  private busy: Promise<FeedVideo[]> | null = null;
  private readonly seen: Set<string>;

  constructor(seed: FeedVideo[], private readonly load: (offset: number) => Promise<VideosPage> = loadMoreVideos) {
    this.videos = seed.slice();
    this.seedCount = seed.length;
    this.seen = new Set(seed.map((v) => v.id));
  }

  get loading(): boolean {
    return this.busy !== null;
  }

  /** Charge la page suivante ; renvoie les vidéos ajoutées (déjà affichées écartées). Un seul chargement à la fois. */
  next(): Promise<FeedVideo[]> {
    if (this.done) return Promise.resolve([]);
    this.busy ??= this.pull().finally(() => { this.busy = null; });
    return this.busy;
  }

  private async pull(): Promise<FeedVideo[]> {
    this.failed = false;
    for (let i = 0; i < MAX_EMPTY_PAGES; i++) {
      let page: VideosPage;
      try {
        page = await this.load(this.offset);
      } catch {
        this.failed = true;
        return [];
      }
      this.offset += page.videos.length;
      const added = page.videos.filter((v) => !this.seen.has(v.id));
      for (const v of added) this.seen.add(v.id);
      this.videos.push(...added);
      if (!page.more || !page.videos.length) this.done = true;
      if (added.length || this.done) return added;
    }
    return [];
  }
}

/** Appelle `onNear` quand `sentinel` approche de l'écran. Renvoie la fonction qui arrête la surveillance. */
export function watchNearEnd(sentinel: Element, onNear: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => undefined;
  const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) onNear(); }, { rootMargin: MORE_MARGIN });
  io.observe(sentinel);
  return () => io.disconnect();
}

/** Ce que la page Streaming prête au défilement infini. */
export interface MoreVideosView {
  /** Conteneur de la page (la grille `.st-grid-videos` et la ligne `.st-more` y sont cherchées). */
  root: ParentNode;
  /** HTML d'une carte vidéo (échappé). */
  card: (v: FeedVideo) => string;
  /** La grille n'existait pas encore (aucune nouveauté) : tout redessiner. */
  repaint: () => void;
}

/** Relie le pager à la page : message en bas de grille, chargement à l'approche du bas, cartes ajoutées. */
export class MoreVideos {
  private stopWatch: () => void = () => undefined;
  private alive = true;

  constructor(readonly pager: VideoPager, private readonly view: MoreVideosView) {}

  get videos(): FeedVideo[] {
    return this.pager.videos;
  }

  /** À rappeler après chaque dessin de la page. */
  attach(): void {
    this.paintMsg();
    this.watch();
  }

  stop(): void {
    this.alive = false;
    this.stopWatch();
  }

  private line(): HTMLElement | null {
    return this.view.root.querySelector<HTMLElement>('.st-more');
  }

  private watch(): void {
    this.stopWatch();
    this.stopWatch = () => undefined;
    const el = this.line();
    if (el && this.alive && !this.pager.done && !this.pager.failed) this.stopWatch = watchNearEnd(el, () => this.more());
  }

  private paintMsg(): void {
    const el = this.line();
    if (!el) return;
    const p = this.pager;
    if (p.failed) {
      // eslint-disable-next-line laststream/no-html-sink -- texte traduit échappé, sans donnée extérieure
      el.innerHTML = esc(tr('Les vidéos plus anciennes n’ont pas pu être chargées.')) + ' <button type="button" class="btn btn-ghost btn-pill st-more-retry">' + esc(tr('Réessayer')) + '</button>';
      el.querySelector('button')?.addEventListener('click', () => { p.failed = false; this.more(); });
      return;
    }
    el.textContent = p.loading ? tr('Chargement de vidéos plus anciennes…')
      : p.done && p.videos.length > p.seedCount ? tr('Tu as tout vu : ce sont les plus anciennes vidéos de tes chaînes.') : '';
  }

  /** Charge la page suivante et ajoute ses cartes au bas de la grille. */
  more(): Promise<void> {
    if (this.pager.done || this.pager.loading || !this.alive) return Promise.resolve();
    const run = this.pager.next();
    this.paintMsg();
    return run.then((added) => {
      if (!this.alive) return;
      const grid = this.view.root.querySelector('.st-grid-videos');
      if (!grid && added.length) { this.view.repaint(); return; }
      // eslint-disable-next-line laststream/no-html-sink -- cartes échappées par esc() (cards.js)
      if (grid && added.length) grid.insertAdjacentHTML('beforeend', added.map(this.view.card).join(''));
      this.attach(); // observer à nouveau : si le bas est encore visible, la page suivante suit
    });
  }
}

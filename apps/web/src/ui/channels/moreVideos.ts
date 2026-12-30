import { type FeedVideo, loadMoreVideos, type VideosPage } from '../../data/channels';
import { t as tr } from '../../i18n';
import { esc } from '../util';

const MAX_EMPTY_PAGES = 3;
export const MORE_MARGIN = '1200px 0px';

export class VideoPager {
  readonly videos: FeedVideo[];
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

export function watchNearEnd(sentinel: Element, onNear: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => undefined;
  const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) onNear(); }, { rootMargin: MORE_MARGIN });
  io.observe(sentinel);
  return () => io.disconnect();
}

export interface MoreVideosView {
  root: ParentNode;
  card: (v: FeedVideo) => string;
  repaint: () => void;
}

export class MoreVideos {
  private stopWatch: () => void = () => undefined;
  private alive = true;

  constructor(readonly pager: VideoPager, private readonly view: MoreVideosView) {}

  get videos(): FeedVideo[] {
    return this.pager.videos;
  }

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
      // eslint-disable-next-line laststream/no-html-sink
      el.innerHTML = esc(tr('Les vidéos plus anciennes n’ont pas pu être chargées.')) + ' <button type="button" class="btn btn-ghost btn-pill st-more-retry">' + esc(tr('Réessayer')) + '</button>';
      el.querySelector('button')?.addEventListener('click', () => { p.failed = false; this.more(); });
      return;
    }
    el.textContent = p.loading ? tr('Chargement de vidéos plus anciennes…')
      : p.done && p.videos.length > p.seedCount ? tr('Tu as tout vu : ce sont les plus anciennes vidéos de tes chaînes.') : '';
  }

  more(): Promise<void> {
    if (this.pager.done || this.pager.loading || !this.alive) return Promise.resolve();
    const run = this.pager.next();
    this.paintMsg();
    return run.then((added) => {
      if (!this.alive) return;
      const grid = this.view.root.querySelector('.st-grid-videos');
      if (!grid && added.length) { this.view.repaint(); return; }
      // eslint-disable-next-line laststream/no-html-sink
      if (grid && added.length) grid.insertAdjacentHTML('beforeend', added.map(this.view.card).join(''));
      this.attach();
    });
  }
}

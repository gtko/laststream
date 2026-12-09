/* Téléphone télécommande, onglet « Parcourir » : rangées de l'accueil de l'écran, recherche, fiche courte avec
 * bande-annonce lue sur le téléphone. Les données viennent de l'écran (trames « data ») : tout est vérifié ici avant
 * affichage (clés, chemins d'affiches, clés YouTube) et posé en textContent, jamais en HTML. */
import { t, tn } from '../i18n';

interface PhoneItem { k: string; n: string; p: string; y: string }
interface PhoneRow { t: string; items: PhoneItem[] }
interface PhoneTitle { k: string; n: string; y: string; p: string; b: string; o: string; g: string[]; rt: string; s: number; tr: string[] }

const KEY = /^(movie|tv):\d{1,9}$/;
const PATH = /^\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/;
const YT = /^[\w-]{6,20}$/;
const str = (v: unknown, n: number): string => (typeof v === 'string' ? v.slice(0, n) : '');

/** Adresse d'une image TMDB, seulement pour un chemin sûr. */
const tmdbImg = (path: string, size: string): string => (PATH.test(path) ? 'https://image.tmdb.org/t/p/' + size + path : '');

function cleanItems(v: unknown, max = 40): PhoneItem[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => x && typeof x.k === 'string' && KEY.test(x.k)).slice(0, max)
    .map((x) => ({ k: x.k, n: str(x.n, 80), p: PATH.test(x.p) ? x.p : '', y: /^\d{4}$/.test(x.y) ? x.y : '' }));
}

function cleanRows(v: unknown): PhoneRow[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 10).map((r) => ({ t: str(r?.t, 80), items: cleanItems(r?.items, 20) })).filter((r) => r.t && r.items.length);
}

function cleanTitle(v: unknown): PhoneTitle | null {
  if (!v || typeof v !== 'object') return null;
  const x = v as Record<string, unknown>;
  if (typeof x.k !== 'string' || !KEY.test(x.k)) return null;
  const path = (p: unknown): string => (typeof p === 'string' && PATH.test(p) ? p : '');
  return {
    k: x.k, n: str(x.n, 80), y: /^\d{4}$/.test(String(x.y)) ? String(x.y) : '', p: path(x.p), b: path(x.b), o: str(x.o, 700),
    g: Array.isArray(x.g) ? x.g.filter((g) => typeof g === 'string').slice(0, 3).map((g) => g.slice(0, 30)) : [],
    rt: str(x.rt, 20), s: Math.max(0, Math.min(99, Number(x.s) || 0)),
    tr: Array.isArray(x.tr) ? x.tr.filter((k) => typeof k === 'string' && YT.test(k)).slice(0, 3) : [],
  };
}

/** Bouton-affiche : toucher ouvre la fiche courte du titre sur le téléphone. */
function posterBtn(it: PhoneItem): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'rp-poster';
  b.dataset.key = it.k;
  b.dataset.name = it.n;
  b.setAttribute('aria-label', it.y ? it.n + ' (' + it.y + ')' : it.n);
  const src = tmdbImg(it.p, 'w185');
  if (src) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    b.append(img);
  } else {
    const ph = document.createElement('span');
    ph.className = 'rp-poster-ph';
    ph.textContent = it.n;
    b.append(ph);
  }
  return b;
}

/** Rangées de l'accueil de l'écran, en bandes horizontales. */
function renderRows(box: HTMLElement, rows: PhoneRow[]): void {
  box.replaceChildren(...rows.map((r) => {
    const sec = document.createElement('section');
    sec.className = 'rp-row';
    const h = document.createElement('h2');
    h.textContent = r.t;
    const strip = document.createElement('div');
    strip.className = 'rp-strip';
    strip.append(...r.items.map(posterBtn));
    sec.append(h, strip);
    return sec;
  }));
}

/** Résultats d'une recherche, en grille. */
function renderGrid(box: HTMLElement, items: PhoneItem[]): void {
  const grid = document.createElement('div');
  grid.className = 'rp-grid';
  grid.append(...items.map(posterBtn));
  box.replaceChildren(grid);
}

const typeLabel = (key: string): string => (key.startsWith('tv:') ? t('Série') : t('Film'));

/** Fiche courte : visuel, titre, infos, résumé ; `loading` montre le nom connu en attendant le détail. */
function renderTitle(root: ParentNode, x: PhoneTitle | { k: string; n: string }, loading: boolean): void {
  const full = loading ? null : (x as PhoneTitle);
  const img = root.querySelector('[data-hero-img]') as HTMLImageElement;
  const src = full ? tmdbImg(full.b, 'w780') || tmdbImg(full.p, 'w500') : '';
  if (src) img.src = src;
  img.hidden = !src;
  (root.querySelector('[data-hero-video]') as HTMLElement).replaceChildren();
  (root.querySelector('[data-trailer]') as HTMLElement).hidden = !full || !full.tr.length;
  (root.querySelector('[data-t-name]') as HTMLElement).textContent = x.n;
  const meta = full ? [typeLabel(full.k), full.y, full.s ? tn(full.s, '{n} saison', '{n} saisons') : full.rt, ...full.g].filter(Boolean).join(' · ') : t('Chargement…');
  (root.querySelector('[data-t-meta]') as HTMLElement).textContent = meta;
  (root.querySelector('[data-t-ov]') as HTMLElement).textContent = full ? full.o : '';
}

/** Bande-annonce lue sur le téléphone (lecteur YouTube sans cookie), à la place du visuel. */
function playTrailer(root: ParentNode, key: string): void {
  if (!YT.test(key)) return;
  const f = document.createElement('iframe');
  f.src = 'https://www.youtube-nocookie.com/embed/' + key + '?autoplay=1&playsinline=1&rel=0&modestbranding=1';
  f.title = t('Bande-annonce');
  f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  f.allowFullscreen = true;
  (root.querySelector('[data-hero-video]') as HTMLElement).replaceChildren(f);
  (root.querySelector('[data-trailer]') as HTMLElement).hidden = true;
}

type Send = (c: Record<string, unknown> & { a: string }) => void;
export interface BrowseController {
  /** Réponse de l'écran (trame « data »). */
  onData(d: Record<string, unknown>): void;
  /** Onglet Parcourir affiché : l'accueil de l'écran est (re)demandé s'il date de plus d'une minute. */
  shown(): void;
  /** Fiche courte fermée : la bande-annonce s'arrête. */
  closed(): void;
}

const STALE_MS = 60_000;

interface BrowseActions { showTitle(poster: HTMLElement): void; open(play: boolean): void; trailer(): void }

/** Touchers de l'onglet Parcourir et de la fiche courte : affiche, Lire / Ouvrir la fiche, bande-annonce. */
function onBrowseClick(e: Event, act: BrowseActions): void {
  const el = e.target instanceof Element ? e.target : null;
  const poster = el?.closest<HTMLElement>('.rp-poster');
  const open = el?.closest<HTMLElement>('[data-open]');
  if (poster) act.showTitle(poster);
  else if (open) act.open(open.dataset.open === 'play');
  else if (el?.closest('[data-trailer]')) act.trailer();
}

/**
 * Onglet Parcourir : demandes à l'écran (accueil, recherche, détail), réponses affichées si elles sont les plus
 * récentes. `openSheet` ouvre la fiche courte ; `opened` est appelé après « Lire » ou « Ouvrir la fiche ».
 */
export function mountBrowse(root: HTMLElement, send: Send, openSheet: (name: string | null) => void, opened: (play: boolean) => void): BrowseController {
  const list = root.querySelector('[data-blist]') as HTMLElement;
  const status = root.querySelector('[data-bstatus]') as HTMLElement;
  const input = root.querySelector('[data-fq]') as HTMLInputElement;
  const clear = root.querySelector('[data-fq-clear]') as HTMLElement;
  let seq = 0;
  const want = { rows: 0, find: 0, detail: 0 };
  let rows: PhoneRow[] | null = null;
  let rowsAt = 0;
  let title: PhoneTitle | null = null;
  let current = '';
  let timer = 0;

  const say = (text: string): void => { status.textContent = text; status.hidden = !text; };
  const query = (): string => input.value.trim();
  const ask = (kind: keyof typeof want, c: Record<string, unknown> & { a: string }): void => {
    want[kind] = ++seq;
    send({ ...c, r: seq });
  };

  function showRows(): void {
    if (query().length >= 2) return;
    if (!rows) { list.replaceChildren(); say(t('Chargement…')); return; }
    renderRows(list, rows);
    say(rows.length ? '' : t('L’accueil de l’écran est vide pour l’instant.'));
  }

  function find(): void {
    const q = query();
    clear.hidden = !input.value;
    if (q.length < 2) { want.find = 0; showRows(); return; }
    say(t('Recherche…'));
    ask('find', { a: 'find', q });
  }

  const HANDLERS: Record<string, (d: Record<string, unknown>) => void> = {
    rows: (d) => { rows = cleanRows(d.rows); rowsAt = Date.now(); showRows(); },
    find: (d) => {
      const items = cleanItems(d.items);
      renderGrid(list, items);
      say(items.length ? '' : t('Aucun résultat pour « {q} ».', { q: query() }));
    },
    detail: (d) => {
      title = cleanTitle(d.title);
      if (title && title.k === current) renderTitle(root, title, false);
      else if (!title) (root.querySelector('[data-t-meta]') as HTMLElement).textContent = t('Détails indisponibles.');
    },
    error: () => say(t('L’écran n’a pas pu répondre. Réessaie.')),
  };

  input.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(find, 350); });
  (root.querySelector('[data-find]') as HTMLElement).addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(timer); find(); input.blur(); });
  clear.addEventListener('click', () => { input.value = ''; find(); input.focus(); });
  function showTitle(poster: HTMLElement): void {
    current = poster.dataset.key || '';
    title = null;
    renderTitle(root, { k: current, n: poster.dataset.name || '' }, true);
    openSheet('title');
    ask('detail', { a: 'detail', key: current });
  }
  root.addEventListener('click', (e) => onBrowseClick(e, { showTitle, open: (play) => {
    if (!current) return;
    send({ a: 'open', key: current, play });
    openSheet(null);
    opened(play);
  }, trailer: () => { if (title?.tr[0]) playTrailer(root, title.tr[0]); } }));

  return {
    onData(d) {
      const kind = String(d.kind || '');
      const r = Number(d.r);
      const slot = kind === 'error' ? null : (kind as keyof typeof want);
      if (slot && (!(slot in want) || want[slot] !== r)) return;
      HANDLERS[kind]?.(d);
    },
    shown() {
      if (!rows || Date.now() - rowsAt > STALE_MS) ask('rows', { a: 'browse' });
      showRows();
    },
    closed() {
      (root.querySelector('[data-hero-video]') as HTMLElement).replaceChildren();
    },
  };
}

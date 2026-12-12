/*
 * « Qui est à l'écran ? » (LAST-1692) : calque posé sur la vidéo en pause. Il prend l'image affichée, cherche les visages
 * et les compare au casting du titre (voir ../faces/identify.ts). Chaque visage est entouré ; un panneau à gauche montre
 * le visage choisi : l'acteur reconnu (photo, personnage, filmographie), ou, s'il n'est pas sûr (maquillage, profil,
 * pénombre), les acteurs qui lui ressemblent le plus, à choisir. Tout se pilote aussi au clavier et à la télécommande :
 * gauche / droite changent de visage, haut / bas parcourent le panneau, OK valide, Retour ferme.
 * Chargé à la demande avec le lecteur ; le moteur de visages (../faces/recognize.ts et sface.ts, ~25 Mo) seulement au premier usage.
 */
import '../styles/player-who.css';
import { boxOnScreen, likeness, overlapRatio, screenScale, type Candidate, type CastPerson, type FaceMatch, type FaceSpot } from '../faces/match';
import { t as tr, tn } from '../i18n';
import { worksSideways } from './whoKeys';

export interface WhoHandlers {
  /** Ouverture automatique (pause tenue) : sans visage ou sans image lisible, le calque se retire sans rien dire. */
  auto?: boolean;
  /** Acteur choisi par la personne pour un visage : ses empreintes servent de référence pour la suite de la lecture. */
  learn?(person: CastPerson, prints: Float32Array[]): void;
  /** Autres photos d'un acteur, pour départager les visages incertains. */
  morePhotos?(person: CastPerson): Promise<{ photos: string[]; stills?: string[] }>;
  /** Ouvrir la page complète de l'acteur (le lecteur passe en vignette). */
  person(id: string): void;
  /** Filmographie de l'acteur, montrée dans le panneau sans quitter le film. Absente : « Filmographie » ouvre sa page. */
  works?(person: CastPerson): Promise<Work[]>;
  /** « À regarder plus tard » : le titre y est-il, et bascule (renvoie l'état final). */
  later?: { has(key: string): boolean; toggle(work: Work): boolean };
  /** Ouvrir la fiche complète d'un titre (le lecteur passe en vignette, la lecture reprend où elle en était). */
  title?(key: string): void;
  /** Résumé d'un titre de la filmographie, montré dans une fenêtre par-dessus le film en pause (LAST-1718). */
  preview?(work: Work): Promise<TitlePreview>;
  /** Ouvrir le casting complet (panneau Infos). */
  cast(): void;
  /**
   * « Demander à l'IA » (LAST-1733) : l'image en pause part, à la demande seulement, chez un modèle de vision, avec le
   * casting et ce que la reconnaissance locale a vu. Absent : pas de bouton.
   */
  askAi?(q: AskAi): Promise<AiAnswer>;
  /**
   * Titre d'animation (LAST-1719) : les visages dessinés ne ressemblent pas aux photos des comédiens de doublage, la
   * reconnaissance ne servirait qu'à afficher des scores absurdes. Le panneau montre alors les personnages avec leur voix,
   * et « Demander à l'IA ».
   */
  animated?: boolean;
  /**
   * Personnages dessinés ou numériques (LAST-1719, ../faces/characters.ts) : têtes de l'image comparées à des images des
   * personnages. Dessin animé : remplace les visages ; sinon, complète les visages humains (la Chose, un robot…).
   */
  characters?(frame: HTMLCanvasElement, opts: { signal?: AbortSignal; skip?: FaceMatch['box'][]; progress?(done: number, total: number): void }): Promise<{ matches: FaceMatch[]; ranking: CastPerson[] }>;
  /** Le calque s'est fermé ; `byUser` : fermé à la main (bouton, Retour), pas par la reprise de la lecture. */
  closed(byUser: boolean): void;
}

/**
 * Analyse arrêtée au-delà de ce temps (LAST-1709) : avec les empreintes du casting calculées pendant la lecture, une
 * pause répond en quelques secondes ; sinon (appareil lent, premier usage), on ne laisse pas la personne attendre.
 */
const ANALYSIS_TIMEOUT_MS = 45000;
/** Ouverture automatique : pastille « je cherche » si aucun visage n'est encore trouvé après ce délai. */
const PENDING_HINT_MS = 1500;

/** Résumé d'un titre pour la fenêtre posée sur le film : textes déjà traduits, images en adresses complètes. */
interface TitlePreview { name: string; year: string; tagline: string; overview: string; genres: string[]; minutes: number; seasons: number; vote: number; cert: string; poster: string; backdrop: string }

/** Question « Demander à l'IA » : image réduite (JPEG en data URL) et visages vus par l'app, en fractions de l'image. */
interface AskAi {
  image: string;
  local: { x: number; y: number; w: number; h: number; name: string; pct: number }[];
  face: { x: number; y: number; w: number; h: number } | null;
}

/** Réponse du serveur (lt/who-ai.ts). `photo` : portrait TMDB en adresse complète, ajouté par la session. */
interface AiAnswer {
  ok: boolean;
  intro: string;
  actor?: { id: number | null; name: string; note: string; photo: string; birthday: string | null; deathday: string | null; age: number | null };
  character?: { name: string; note: string };
  otherRole?: { title: string; year: number | null } | null;
  trivia?: string[];
  model: string;
}

/** Image envoyée à l'IA : 640 pixels de large au plus, JPEG assez léger pour passer sous la limite du serveur (60 000 caractères). */
const AI_IMAGE_WIDTH = 640;
const AI_IMAGE_CHARS = 58000;
function aiImage(frame: HTMLCanvasElement): string {
  const scale = Math.min(1, AI_IMAGE_WIDTH / frame.width);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(frame.width * scale));
  c.height = Math.max(1, Math.round(frame.height * scale));
  c.getContext('2d')?.drawImage(frame, 0, 0, c.width, c.height);
  let url = '';
  for (const q of [0.72, 0.6, 0.48, 0.36]) {
    url = c.toDataURL('image/jpeg', q);
    if (url.length <= AI_IMAGE_CHARS) break;
  }
  return url;
}

/** Nom lisible d'un modèle OpenRouter : « google/gemini-4-hydrogen » devient « Gemini 4 Hydrogen ». */
function modelName(id: string): string {
  const base = id.split('/').pop() || id;
  return base.split(/[-_:]/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** Année d'une date TMDB (AAAA-MM-JJ), ou vide. */
const yearOf = (d: string | null) => (d && /^\d{4}/.test(d) ? d.slice(0, 4) : '');

/** Titre de la filmographie d'un acteur. */
export interface Work { key: string; id: number; type: 'movie' | 'tv'; title: string; year: string; poster: string; posterPath: string; role: string; current: boolean }

const ICON_LATER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const ICON_DONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

export interface WhoView {
  close(): void;
  readonly open: boolean;
  /** Touche reçue pendant que le calque est ouvert ; vrai si le calque l'a prise. */
  key(e: KeyboardEvent): boolean;
}

/** D'où vient l'image et où elle s'affiche : vidéo de la page, ou mpv sous la page (coque Windows). */
export interface WhoSource {
  /** Copie de l'image affichée, prise tout de suite. Peut lever FrameProtectedError (vidéo d'une autre origine sans CORS). */
  grab(): Promise<HTMLCanvasElement>;
  /** Zone où l'image est affichée (pixels CSS de la page) et son ajustement (`object-fit`). */
  surface(): { left: number; top: number; width: number; height: number; fit: string };
  /** Appelle `close` à la reprise ou à un saut ; renvoie de quoi se désabonner. */
  watch(close: () => void): () => void;
}

/** Source « vidéo de la page » : lecteur web. */
export function videoSource(video: HTMLVideoElement): WhoSource {
  return {
    grab: () => import('../faces/recognize').then((rec) => rec.grabFrame(video)),
    surface: () => ({ left: video.offsetLeft, top: video.offsetTop, width: video.clientWidth, height: video.clientHeight, fit: getComputedStyle(video).objectFit || 'contain' }),
    watch(close) {
      video.addEventListener('play', close);
      video.addEventListener('seeking', close);
      return () => { video.removeEventListener('play', close); video.removeEventListener('seeking', close); };
    },
  };
}

let engineLoaded = false;
const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  return e;
}

/** Traits suivis par les pointillés : contour, sourcils, arête et base du nez, yeux, bouche (fermés ou non). */
const TRAITS: [number, number, boolean][] = [[0, 16, false], [17, 21, false], [22, 26, false], [27, 30, false], [31, 35, false], [36, 41, true], [42, 47, true], [48, 59, true]];

/** Points réguliers le long d'un trait : courbe de Catmull-Rom passant par les repères, un point tous les `step` pixels. */
function along(ps: [number, number][], closed: boolean, step: number): [number, number][] {
  const n = ps.length;
  const at = (i: number): [number, number] => (closed ? ps[(i + n) % n] : ps[Math.max(0, Math.min(n - 1, i))]) ?? [0, 0];
  const dense: [number, number][] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    for (let k = 0; k < 8; k++) {
      const t = k / 8, t2 = t * t, t3 = t2 * t;
      const c = (j: 0 | 1) => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t3);
      dense.push([c(0), c(1)]);
    }
  }
  dense.push(at(closed ? 0 : n - 1));
  const out: [number, number][] = [];
  let acc = 0;
  dense.forEach((p, i) => {
    const prev = dense[i - 1];
    acc += prev ? Math.hypot(p[0] - prev[0], p[1] - prev[1]) : step;
    if (acc >= step) { out.push(p); acc = 0; }
  });
  return out;
}

/**
 * Analyse du visage (LAST-1740, façon iOS / macOS) : de fins pointillés réguliers suivent les traits du visage, et un
 * reflet les parcourt en diagonale du front au menton tant que la comparaison dure. Ni maillage, ni portrait.
 * Tout est en CSS (opacité) : joué par le compositeur pendant que le calcul continue. `pts` : 68 repères, pixels de l'écran.
 */
function traceFace(pts: [number, number][], delay: number): SVGSVGElement | null {
  if (pts.length < 68) return null;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = 4;
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
  const w = Math.max(...xs) + pad - x0, h = Math.max(...ys) + pad - y0;
  // Pas et taille à l'échelle du visage, mais toujours fins : point de 0,5 à 0,9 pixel de rayon.
  const step = Math.max(2.6, w / 44), r = Math.max(0.5, Math.min(0.9, w / 260));
  const svg = svgEl('svg', { class: 'lp-who-dots', viewBox: '0 0 ' + w.toFixed(1) + ' ' + h.toFixed(1), width: w.toFixed(1), height: h.toFixed(1), 'aria-hidden': 'true' });
  Object.assign(svg.style, { left: x0 + 'px', top: y0 + 'px', animationDelay: delay + 'ms' });
  for (const [a, b, closed] of TRAITS) {
    for (const [x, y] of along(pts.slice(a, b + 1), closed, step)) {
      const dot = svgEl('circle', { cx: (x - x0).toFixed(1), cy: (y - y0).toFixed(1), r: r.toFixed(2) });
      dot.style.setProperty('--d', Math.round(delay + 700 * (((x - x0) / w) * 0.35 + ((y - y0) / h) * 0.65)) + 'ms');
      svg.append(dot);
    }
  }
  return svg;
}

/** Durée de la montée du score à la révélation. */
const COUNT_MS = 1400;
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Score qui monte en direct jusqu'à sa valeur, à la révélation. */
function countUp(node: HTMLElement, to: number, text: (v: number) => string) {
  if (reduceMotion() || typeof requestAnimationFrame !== 'function') return;
  const t0 = performance.now();
  const step = (now: number) => {
    if (!node.isConnected) return;
    const k = Math.max(0, Math.min(1, (now - t0) / COUNT_MS));
    node.textContent = text(Math.round(to * (1 - (1 - k) ** 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  node.textContent = text(0);
  requestAnimationFrame(step);
}

/** Durée lisible d'un film : « 1 h 52 », « 48 min ». */
function duration(min: number): string {
  const hh = Math.floor(min / 60), mm = min % 60;
  return hh ? tr('{h} h {m}', { h: hh, m: String(mm).padStart(2, '0') }) : tr('{m} min', { m: mm });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function button(cls: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function photo(person: CastPerson, cls: string): HTMLElement {
  if (!person.photo) return el('span', cls + ' is-empty', (person.name || '?').charAt(0));
  const img = el('img', cls);
  img.src = person.photo;
  img.alt = '';
  img.loading = 'lazy';
  return img;
}

/** « Aang (voice) », « Aang (voix) » : le personnage seul, sans la mention de doublage. */
export function characterName(role: string): string {
  return role.replace(/\s*[([](?:voice|voix|voz|voce|stimme|uncredited|non crédité)[^)\]]*[)\]]/gi, '').trim();
}

/** Un visage affiché : l'acteur retenu (reconnu, ou choisi parmi les ressemblants) et ses ressemblants. */
interface Face { match: FaceMatch; person: CastPerson | null; chosen: boolean }

/** Score du nom affiché quand il est probable sans être sûr (null sinon) : montré à côté du nom. */
function likelyPct(f: Face): number | null {
  if (f.chosen || !f.person || !f.match.likely || f.person !== f.match.person) return null;
  const c = f.match.candidates.find((x) => x.person === f.person);
  return c ? c.likeness : likeness(f.match.distance);
}

export function openWho(root: HTMLElement, source: WhoSource, cast: CastPerson[] | Promise<CastPerson[]>, h: WhoHandlers): WhoView {
  const layer = el('div', 'lp-who');
  const faces = el('div', 'lp-who-faces');
  const side = el('aside', 'lp-who-side');
  side.setAttribute('aria-label', tr('Qui est à l’écran ?'));
  const status = el('div', 'lp-who-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const body = el('div', 'lp-who-body');
  const foot = el('div', 'lp-who-foot');
  side.append(status, body, foot);
  // Filmographie de l'acteur survolé dans la liste du casting, à côté du panneau.
  const fly = el('aside', 'lp-who-fly');
  fly.hidden = true;
  // Tracé du scan, posé dès la détection et effacé à la révélation (LAST-1732).
  const trace = el('div', 'lp-who-trace');
  layer.append(trace, faces, side, fly);
  root.append(layer);
  // Ouverture automatique : rien ne s'affiche tant qu'aucun visage n'est trouvé (sinon le panneau apparaît puis disparaît
  // sur une image sans visage). Ouverture à la main : le calque s'affiche tout de suite.
  let shown = false;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const show = () => {
    if (shown) return;
    shown = true;
    clearTimeout(pending);
    layer.classList.remove('is-pending');
    layer.style.display = '';
    root.classList.add('is-who');
    const pauseScreen = root.querySelector<HTMLElement>('.lp-pause');
    if (pauseScreen) pauseScreen.hidden = true;
  };
  if (h.auto) layer.style.display = 'none';
  else show();
  // Ouverture automatique qui dure (appareil lent, casting pas encore préparé) : une simple pastille « je cherche » apparaît,
  // sans masquer l'écran de pause ; le panneau ne s'ouvre qu'avec un visage trouvé (LAST-1721).
  if (h.auto) pending = setTimeout(() => {
    if (!open || shown) return;
    layer.classList.add('is-pending');
    layer.style.display = '';
  }, PENDING_HINT_MS);

  let open = true;
  let list: Face[] = [];
  let sel = 0;
  let frameSize = { width: 0, height: 0 };
  /** Image analysée, gardée le temps du calque pour « Demander à l'IA » (jamais envoyée sans le bouton). */
  let shot: HTMLCanvasElement | null = null;
  let boxes: HTMLButtonElement[] = [];
  /** Filmographies chargées pendant que le calque est ouvert (par acteur). */
  const filmos = new Map<string, { works: Work[] | null; failed: boolean; wait: Promise<void> }>();
  /** Liste du casting dans le panneau (« Voir tout le casting »), au lieu des visages. */
  let castMode = false;
  let castList: CastPerson[] | null = null;
  let castFailed = false;
  let flyPerson: CastPerson | null = null;

  /** Analyse en cours : arrêtée à la fermeture du calque (Fermer, reprise, saut) ou au délai maximal. */
  const stop = new AbortController();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const finish = (byUser: boolean) => {
    if (!open) return;
    open = false;
    clearTimeout(pending);
    stop.abort();
    clearTimeout(deadline);
    unwatch();
    ro.disconnect();
    layer.remove();
    root.classList.remove('is-who');
    h.closed(byUser);
  };
  const unwatch = source.watch(() => finish(false));
  const close = () => finish(true);

  function setStatus(message: string, busy = false) {
    status.replaceChildren();
    status.classList.toggle('is-busy', busy);
    if (busy) status.append(el('span', 'lp-who-spin'));
    status.append(el('p', 'lp-who-msg', message));
  }

  let footNote = false;
  function setFoot(note: boolean) {
    footNote = note;
    if (castMode) {
      foot.replaceChildren();
      if (list.length) foot.append(button('lp-who-btn', '‹ ' + tr('Visages'), closeCast));
      foot.append(button('lp-who-btn is-ghost', tr('Fermer'), close));
      return;
    }
    foot.replaceChildren(
      button('lp-who-btn', tr('Voir tout le casting'), openCast),
      button('lp-who-btn is-ghost', tr('Fermer'), close),
    );
    if (note) foot.append(el('p', 'lp-who-note', tr('Analyse faite sur ton appareil : l’image n’est ni envoyée ni gardée.')));
  }

  /** « Voir tout le casting » : la liste remplace les visages dans le panneau, le film reste en pause derrière. */
  function openCast() {
    castMode = true;
    flyPerson = null;
    status.hidden = true;
    side.classList.remove('is-right');
    side.classList.add('is-cast');
    if (!castList && !castFailed) {
      Promise.resolve(cast).then((l) => { castList = l; }, () => { castFailed = true; }).then(() => {
        if (!open || !castMode) return;
        const had = side.contains(document.activeElement);
        renderSide();
        if (had) focusSide();
      });
    }
    setFoot(footNote);
    renderSide();
    focusSide();
  }

  function closeCast() {
    castMode = false;
    flyPerson = null;
    fly.hidden = true;
    fly.replaceChildren();
    status.hidden = false;
    side.classList.remove('is-cast');
    setFoot(footNote);
    render();
    (boxes[sel] ?? focusables()[0])?.focus({ preventScroll: true });
  }

  /** Filmographie de l'acteur survolé (ou choisi à la télécommande) dans la liste du casting. */
  function showFly(p: CastPerson) {
    if (flyPerson === p && !fly.hidden) return;
    flyPerson = p;
    side.querySelectorAll('.lp-who-castrow').forEach((r) => r.classList.toggle('is-on', (r as HTMLElement).dataset.id === String(p.id)));
    const head = el('div', 'lp-who-fly-head');
    head.append(button('lp-who-btn is-ghost lp-who-fly-back', '‹ ' + tr('Casting'), hideFly), el('h3', 'lp-who-name', p.name));
    if (p.role) head.append(el('p', 'lp-who-role', roleText(p)));
    fly.replaceChildren(head);
    if (h.works) fly.append(worksSection(p));
    else fly.append(button('lp-who-btn is-accent', tr('Filmographie'), () => { close(); h.person(String(p.id)); }));
    fly.hidden = false;
  }

  function hideFly() {
    const id = flyPerson && String(flyPerson.id);
    fly.hidden = true;
    flyPerson = null;
    side.querySelector<HTMLElement>('.lp-who-castrow[data-id="' + id + '"]')?.focus({ preventScroll: true });
  }

  function renderCast() {
    body.append(el('h3', 'lp-who-name', h.animated ? tr('Personnages') : tr('Casting')));
    if (h.animated) {
      body.append(el('p', 'lp-who-sub', tr('Dessin animé : je ne reconnais pas les visages dessinés. Voici les personnages et leurs voix.')));
      if (h.askAi && shot) body.append(askRow());
    }
    if (!castList) {
      if (castFailed) body.append(el('p', 'lp-who-sub', tr('Casting indisponible pour l’instant.')));
      else {
        const wait = el('div', 'lp-who-status is-busy');
        wait.append(el('span', 'lp-who-spin'), el('p', 'lp-who-msg', tr('Chargement du casting…')));
        body.append(wait);
      }
    } else if (!castList.length) {
      body.append(el('p', 'lp-who-sub', tr('Pas de casting connu pour ce titre.')));
      body.append(button('lp-who-btn', tr('Infos du titre'), () => { close(); h.cast(); }));
    } else {
      const ul = el('div', 'lp-who-cands lp-who-castlist');
      for (const p of castList) {
        const b = el('button', 'lp-who-cand lp-who-castrow' + (flyPerson === p ? ' is-on' : ''));
        b.type = 'button';
        b.dataset.id = String(p.id);
        b.append(photo(p, 'lp-who-cand-img'));
        const txt = el('span', 'lp-who-cand-txt');
        const who = h.animated ? characterName(p.role) : '';
        if (who) txt.append(el('b', '', who), el('em', '', tr('Voix : {name}', { name: p.name })));
        else {
          txt.append(el('b', '', p.name));
          if (p.role) txt.append(el('em', '', p.role));
        }
        b.append(txt);
        b.setAttribute('aria-label', who ? tr('{role}, voix de {name}, voir sa filmographie', { role: who, name: p.name }) : p.role ? tr('{name}, {role}, voir sa filmographie', { name: p.name, role: p.role }) : tr('{name}, voir sa filmographie', { name: p.name }));
        b.addEventListener('mouseenter', () => showFly(p));
        b.addEventListener('focus', () => showFly(p));
        b.addEventListener('click', () => {
          showFly(p);
          fly.querySelector<HTMLElement>('.lp-who-work, .lp-who-btn:not(.lp-who-fly-back)')?.focus({ preventScroll: true });
        });
        ul.append(b);
      }
      body.append(ul);
    }
  }

  const roleText = (p: CastPerson) => (!p.role ? '' : p.charKey ? p.role : h.animated && characterName(p.role)
    ? tr('voix de {role}', { role: characterName(p.role) }) : tr('dans le rôle de {role}', { role: p.role }));

  function candidateButton(f: Face, c: Candidate): HTMLButtonElement {
    const b = el('button', 'lp-who-cand');
    b.type = 'button';
    b.append(photo(c.person, 'lp-who-cand-img'));
    const txt = el('span', 'lp-who-cand-txt');
    txt.append(el('b', '', c.person.name));
    if (c.person.role) txt.append(el('em', '', c.person.role));
    b.append(txt, el('span', 'lp-who-pct', c.likeness + ' %'));
    b.setAttribute('aria-label', tr('{name}, {role}, ressemblance {pct} %', { name: c.person.name, role: c.person.role || '', pct: c.likeness }));
    b.addEventListener('click', () => {
      f.person = c.person;
      f.chosen = f.match.person !== c.person;
      h.learn?.(c.person, f.match.prints);
      render();
      focusSide();
    });
    return b;
  }

  /** Fenêtre ouverte sur un titre de la filmographie, et l'élément qui reprend le focus à sa fermeture. */
  let sheet: { node: HTMLElement; back: HTMLElement | null } | null = null;

  /**
   * Fiche d'un titre de la filmographie, en fenêtre par-dessus le film en pause (LAST-1718) : on la lit sans quitter le
   * film ; « Voir la fiche complète » ouvre la page du titre (lecteur en vignette), Fermer revient au panneau.
   */
  function openSheet(w: Work, back: HTMLElement | null) {
    closeSheet(false);
    const scrim = el('div', 'lp-who-sheet-scrim');
    const box = el('div', 'lp-who-sheet');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', w.title);
    scrim.addEventListener('click', (e) => { if (e.target === scrim) closeSheet(true); });
    const hero = el('div', 'lp-who-sheet-hero');
    const poster = w.poster ? Object.assign(el('img', 'lp-who-sheet-poster'), { src: w.poster, alt: '' }) : el('span', 'lp-who-sheet-poster is-empty');
    const head = el('div', 'lp-who-sheet-head');
    const name = el('h2', 'lp-who-sheet-title', w.title);
    const meta = el('p', 'lp-who-sheet-meta', [w.year, w.type === 'tv' ? tr('Série') : tr('Film')].filter(Boolean).join(' · '));
    const tagline = el('p', 'lp-who-sheet-tagline');
    tagline.hidden = true;
    head.append(name, meta, tagline);
    hero.append(poster, head);
    const text = el('p', 'lp-who-sheet-text is-loading', tr('Chargement…'));
    const acts = el('div', 'lp-who-sheet-acts');
    if (h.title) acts.append(button('lp-who-btn is-accent', tr('Voir la fiche complète'), () => { const k = w.key; close(); h.title!(k); }));
    if (h.later && !w.current) {
      const lb = el('button', 'lp-who-btn is-ghost lp-who-sheet-later');
      lb.type = 'button';
      const paint = (on: boolean) => {
        lb.classList.toggle('is-on', on);
        lb.setAttribute('aria-pressed', String(on));
        lb.textContent = on ? '✓ ' + tr('Dans « À regarder plus tard »') : tr('Regarder plus tard');
      };
      paint(h.later.has(w.key));
      lb.addEventListener('click', () => {
        if (!h.later) return;
        const on = h.later.toggle(w);
        paint(on);
        // La ligne de la filmographie suit.
        const rowBtn = back?.parentElement?.querySelector<HTMLButtonElement>('.lp-who-later');
        if (rowBtn) laterPaint(rowBtn, w, on);
      });
      acts.append(lb);
    }
    acts.append(button('lp-who-btn is-ghost', tr('Fermer'), () => closeSheet(true)));
    box.append(hero, text, acts);
    scrim.append(box);
    layer.append(scrim);
    layer.classList.add('has-sheet');
    sheet = { node: scrim, back };
    acts.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    const mine = sheet;
    void h.preview!(w).then((d) => {
      if (sheet !== mine) return;
      if (d.poster && !w.poster) {
        const img = Object.assign(el('img', 'lp-who-sheet-poster'), { src: d.poster, alt: '' });
        poster.replaceWith(img);
      }
      name.textContent = d.name || w.title;
      const bits = [d.year || w.year, w.type === 'tv' ? (d.seasons ? tn(d.seasons, '{n} saison', '{n} saisons') : tr('Série')) : d.minutes ? duration(d.minutes) : '', d.cert, d.genres.slice(0, 3).join(', ')];
      meta.textContent = bits.filter(Boolean).join(' · ');
      if (d.vote) meta.prepend(el('b', 'lp-who-sheet-vote', '★ ' + d.vote.toFixed(1)), ' ');
      if (d.tagline) { tagline.textContent = d.tagline; tagline.hidden = false; }
      text.classList.remove('is-loading');
      text.textContent = d.overview || tr('Pas de résumé pour ce titre.');
    }, () => {
      if (sheet !== mine) return;
      text.classList.remove('is-loading');
      text.textContent = tr('Impossible de charger la fiche pour l’instant.');
    });
  }

  function closeSheet(refocus: boolean) {
    if (!sheet) return;
    const { node, back } = sheet;
    sheet = null;
    node.remove();
    layer.classList.remove('has-sheet');
    if (refocus && back && back.isConnected) back.focus({ preventScroll: true });
  }

  function laterPaint(b: HTMLButtonElement, w: Work, on: boolean) {
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', on ? tr('Retirer {title} de « À regarder plus tard »', { title: w.title }) : tr('Ajouter {title} à « À regarder plus tard »', { title: w.title }));
    b.title = on ? tr('Dans « À regarder plus tard »') : tr('Regarder plus tard');
    // eslint-disable-next-line laststream/no-html-sink -- icône SVG constante
    b.innerHTML = on ? ICON_DONE : ICON_LATER;
  }

  function workRow(w: Work): HTMLElement {
    const row = el('div', 'lp-who-work-row' + (w.current ? ' is-current' : ''));
    const go = el('button', 'lp-who-work');
    go.type = 'button';
    if (w.poster) {
      const img = el('img', 'lp-who-work-img');
      img.src = w.poster;
      img.alt = '';
      img.loading = 'lazy';
      go.append(img);
    } else go.append(el('span', 'lp-who-work-img is-empty'));
    const txt = el('span', 'lp-who-cand-txt');
    txt.append(el('b', '', w.title));
    const meta = [w.year, w.current ? tr('Ce titre') : w.role].filter(Boolean).join(' · ');
    if (meta) txt.append(el('em', '', meta));
    go.append(txt);
    go.setAttribute('aria-label', tr('{title}, ouvrir la fiche', { title: w.title }) + (w.year ? ' (' + w.year + ')' : ''));
    go.addEventListener('click', () => {
      if (h.preview) openSheet(w, go);
      else if (h.title) { close(); h.title(w.key); }
    });
    row.append(go);
    if (h.later && !w.current) {
      const lb = el('button', 'lp-who-later');
      lb.type = 'button';
      laterPaint(lb, w, h.later.has(w.key));
      lb.addEventListener('click', () => { if (h.later) laterPaint(lb, w, h.later.toggle(w)); });
      row.append(lb);
    }
    return row;
  }

  /**
   * Filmographie de l'acteur, affichée d'emblée sous sa carte : le film reste en pause derrière. Chaque titre ouvre sa fiche
   * (lecteur en vignette), le bouton horloge l'ajoute à « À regarder plus tard » sans rien quitter.
   */
  function worksSection(p: CastPerson): HTMLElement {
    const sec = el('section', 'lp-who-filmo');
    sec.append(el('p', 'lp-who-sub lp-who-filmo-title', tr('Filmographie')));
    const id = String(p.id);
    let st = filmos.get(id);
    if (!st) {
      const mine = { works: null as Work[] | null, failed: false, wait: Promise.resolve() };
      mine.wait = h.works!(p).then((w) => { mine.works = w; }, () => { mine.failed = true; });
      filmos.set(id, mine);
      st = mine;
    }
    if (!st.works && !st.failed) {
      // Chargée : la section prend sa place, si elle est toujours affichée (le focus la suit).
      void st.wait.then(() => {
        if (!open || !sec.isConnected) return;
        const had = sec.contains(document.activeElement);
        const next = worksSection(p);
        sec.replaceWith(next);
        if (had) next.querySelector<HTMLElement>('.lp-who-work, .lp-who-btn')?.focus({ preventScroll: true });
      });
    }
    if (!st.works) {
      if (st.failed) sec.append(el('p', 'lp-who-sub', tr('Filmographie indisponible pour l’instant.')));
      else {
        const wait = el('div', 'lp-who-status is-busy');
        wait.append(el('span', 'lp-who-spin'), el('p', 'lp-who-msg', tr('Chargement de la filmographie…')));
        sec.append(wait);
      }
    } else if (!st.works.length) sec.append(el('p', 'lp-who-sub', tr('Aucun autre titre connu.')));
    else {
      const ul = el('div', 'lp-who-works');
      for (const w of st.works) ul.append(workRow(w));
      sec.append(ul);
    }
    sec.append(button('lp-who-btn is-ghost', tr('Page complète de l’acteur'), () => { close(); h.person(String(p.id)); }));
    return sec;
  }

  /**
   * Recherche en cours (LAST-1715) : les portraits du casting défilent à toute vitesse dans une fenêtre, façon machine à
   * sous, avec le nom de l'acteur comparé et une barre d'avancement. Le défilement est une animation CSS (transform),
   * jouée par le compositeur : elle ne coûte rien au calcul et continue même pendant ses étapes les plus lourdes.
   */
  let scan: { name: HTMLElement; bar: HTMLElement } | null = null;
  function showScanner(people: CastPerson[]) {
    const pics = people.filter((p) => p.photo).slice(0, 24);
    if (!pics.length || list.length) return;
    const box = el('div', 'lp-who-scan');
    const reel = el('div', 'lp-who-reel');
    const strip = el('div', 'lp-who-reel-strip');
    // Deux fois la liste : la boucle repart sans saut visible.
    for (const p of [...pics, ...pics]) {
      const img = el('img', 'lp-who-reel-img');
      img.src = p.photo as string;
      img.alt = '';
      img.decoding = 'async';
      strip.append(img);
    }
    strip.style.setProperty('--n', String(pics.length));
    reel.append(strip, el('span', 'lp-who-reel-lens'));
    const name = el('p', 'lp-who-scan-name', '');
    const track = el('div', 'lp-who-scan-track');
    const bar = el('span', 'lp-who-scan-bar');
    track.append(bar);
    box.append(reel, name, track);
    body.replaceChildren(box);
    scan = { name, bar };
  }
  function scanProgress(done: number, total: number, person?: CastPerson) {
    if (!scan) return;
    if (person) scan.name.textContent = person.name;
    scan.bar.style.transform = 'scaleX(' + Math.min(1, done / Math.max(1, total)) + ')';
  }

  /** Visages repérés dès la pause (LAST-1732) : leur tracé apparaît tout de suite, avant toute comparaison. */
  let traced: FaceMatch['box'][] = [];
  function traceFaces(spots: FaceSpot[]) {
    if (list.length) return;
    const area = source.surface();
    const { sx, sy, ox, oy } = screenScale(frameSize, { width: area.width, height: area.height }, area.fit);
    trace.replaceChildren();
    traced = spots.map((f) => f.box);
    spots.forEach((f, i) => {
      const node = traceFace(f.points.map(([x, y]) => [area.left + ox + x * sx, area.top + oy + y * sy]), i * 120);
      if (node) trace.append(node);
    });
  }
  /** Fin du scan : les points s'effacent pendant que le cadre se pose. */
  function endTrace() {
    if (!trace.childElementCount) return;
    trace.classList.add('is-done');
    setTimeout(() => trace.replaceChildren(), 600);
  }

  /** Visages trouvés, pendant la comparaison : cadres de visée sur ceux qui n'ont pas déjà leur tracé (petits visages des tuiles). */
  function scanFaces(found: { box: FaceMatch['box'] }[]) {
    if (list.length) return;
    faces.replaceChildren();
    const area = source.surface();
    found.filter((f) => !traced.some((t) => overlapRatio(t, f.box) > 0.5)).forEach((f, i) => {
      const b = boxOnScreen(f.box, frameSize, { width: area.width, height: area.height }, area.fit);
      const aim = el('div', 'lp-who-aim');
      aim.style.left = area.left + b.x + 'px';
      aim.style.top = area.top + b.y + 'px';
      aim.style.width = b.width + 'px';
      aim.style.height = b.height + 'px';
      aim.style.animationDelay = i * 90 + 'ms';
      aim.append(el('span', 'lp-who-aim-line'));
      faces.append(aim);
    });
  }

  /** Premier affichage des résultats : les cadres se verrouillent sur les visages reconnus et le portrait apparaît. */
  let reveal = false;

  /** Panneau du visage choisi, puis « Demander à l'IA ». */
  function renderSide() {
    renderFace();
    if (!castMode && list[sel] && h.askAi && shot) body.append(askRow());
  }

  /** Bouton « Demander à l'IA » et ce qu'il envoie, dit en clair. */
  function askRow(): HTMLElement {
    const row = el('div', 'lp-who-ask');
    const b = button('lp-who-btn lp-who-ask-btn', tr('Demander à l’IA'), () => openAi(b));
    row.append(b, el('p', 'lp-who-ask-note', tr('Envoie cette image à l’IA de Google (Gemini) pour cette question seulement.')));
    return row;
  }

  /** Fenêtre de la réponse de l'IA, posée sur le film en pause comme la fiche d'un titre. */
  function openAi(back: HTMLElement) {
    if (!h.askAi || !shot) return;
    closeSheet(false);
    const scrim = el('div', 'lp-who-sheet-scrim');
    const box = el('div', 'lp-who-sheet lp-who-ai');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', tr('Réponse de l’IA'));
    scrim.addEventListener('click', (e) => { if (e.target === scrim) closeSheet(true); });
    const content = el('div', 'lp-who-ai-body');
    content.append(el('p', 'lp-who-sheet-text is-loading', tr('L’IA regarde l’image…')));
    const acts = el('div', 'lp-who-sheet-acts');
    acts.append(button('lp-who-btn is-ghost', tr('Fermer'), () => closeSheet(true)));
    box.append(content, acts);
    scrim.append(box);
    layer.append(scrim);
    layer.classList.add('has-sheet');
    sheet = { node: scrim, back };
    acts.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    const mine = sheet;
    const W = frameSize.width || 1, H = frameSize.height || 1;
    const frac = (b: FaceMatch['box']) => ({ x: b.x / W, y: b.y / H, w: b.width / W, h: b.height / H });
    const local = list.map((f) => {
      const c = f.person ? f.match.candidates.find((x) => x.person === f.person) : f.match.candidates[0];
      return { ...frac(f.match.box), name: f.person ? f.person.name : '', pct: c ? c.likeness : 0 };
    });
    const chosen = list[sel];
    const face = chosen ? frac(chosen.match.box) : null;
    void h.askAi({ image: aiImage(shot), local, face }).then((a) => {
      if (sheet !== mine) return;
      content.replaceChildren(...aiAnswer(a));
      if (a.ok && a.actor && a.actor.id != null) {
        const id = String(a.actor.id);
        acts.prepend(button('lp-who-btn is-accent', tr('Page de l’acteur'), () => { close(); h.person(id); }));
      }
    }, (e: unknown) => {
      if (sheet !== mine) return;
      const err = (e && typeof e === 'object' ? e : {}) as { status?: unknown; code?: unknown };
      const msg = err.status !== 429 ? tr('L’IA ne répond pas pour l’instant. Réessaie dans un moment.')
        : err.code === 'ai_quota_month' ? tr('Tu as utilisé toutes tes questions à l’IA de ce mois. Elles reviennent le 1er du mois prochain.')
          : tr('Tu as posé assez de questions à l’IA pour aujourd’hui. Réessaie demain.');
      content.replaceChildren(el('p', 'lp-who-sheet-text', msg));
    });
  }

  /** Réponse de l'IA : grande photo de l'acteur, tuiles (personnage, autre rôle, dates), puis l'anecdote. */
  function aiAnswer(a: AiAnswer): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (a.intro) out.push(el('p', 'lp-who-ai-intro', a.intro));
    if (a.ok && a.actor) {
      const grid = el('div', 'lp-who-ai-grid');
      const hero = el('div', 'lp-who-ai-hero');
      if (a.actor.photo) hero.append(Object.assign(el('img', 'lp-who-ai-photo'), { src: a.actor.photo, alt: '' }));
      const cap = el('div', 'lp-who-ai-cap');
      cap.append(el('h2', 'lp-who-ai-name', a.actor.name));
      if (a.actor.note) cap.append(el('p', '', a.actor.note));
      hero.append(cap);
      grid.append(hero);
      const tile = (cls: string, title: string, sub: string) => {
        const t = el('div', 'lp-who-ai-tile ' + cls);
        t.append(el('b', '', title));
        if (sub) t.append(el('span', '', sub));
        return t;
      };
      if (a.character && a.character.name) grid.append(tile('is-wide', a.character.name, a.character.note));
      if (a.otherRole) grid.append(tile('', a.otherRole.title + (a.otherRole.year ? ' (' + a.otherRole.year + ')' : ''), tr('Un autre rôle connu')));
      const born = yearOf(a.actor.birthday), died = yearOf(a.actor.deathday);
      if (born) {
        const sub = died ? (a.actor.age != null ? tr('Disparu à {n} ans', { n: a.actor.age }) : '') : (a.actor.age != null ? tr('{n} ans', { n: a.actor.age }) : '');
        grid.append(tile('', died ? born + ' – ' + died : tr('Né en {y}', { y: born }), sub));
      }
      out.push(grid);
      for (const t of a.trivia || []) out.push(el('p', 'lp-who-ai-trivia', t));
    }
    out.push(el('p', 'lp-who-ai-model', tr('Réponse de {model}, elle peut se tromper.', { model: modelName(a.model) })));
    return out;
  }

  function renderFace() {
    body.replaceChildren();
    if (castMode) { renderCast(); return; }
    const f = list[sel];
    if (!f) return;
    if (list.length > 1) {
      const nav = el('div', 'lp-who-nav');
      nav.append(
        button('lp-who-step', '‹', () => select(sel - 1)),
        el('span', '', tr('Visage {n} sur {total}', { n: sel + 1, total: list.length })),
        button('lp-who-step', '›', () => select(sel + 1)),
      );
      nav.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-label', i ? tr('Visage suivant') : tr('Visage précédent')));
      body.append(nav);
    }
    const others = f.match.candidates.filter((c) => c.person !== f.person);
    if (f.person) {
      const p = f.person;
      const card = el('div', 'lp-who-card' + (reveal ? ' is-reveal' : ''));
      card.append(photo(p, 'lp-who-photo'));
      card.append(el('h3', 'lp-who-name', p.name));
      if (p.role) card.append(el('p', 'lp-who-role', roleText(p)));
      const c = f.match.candidates.find((x) => x.person === p);
      const score = c ? c.likeness : likeness(f.match.distance);
      const conf = el('p', 'lp-who-conf', f.chosen ? tr('Choisi par toi') : tr('Ressemblance {pct} %', { pct: score }));
      card.append(conf);
      // Morphing (LAST-1727) : le score monte en direct pendant que le portrait se fond dans le visage.
      if (reveal && !f.chosen) countUp(conf, score, (v) => tr('Ressemblance {pct} %', { pct: v }));
      if (!h.works) card.append(button('lp-who-btn is-accent', tr('Filmographie'), () => { close(); h.person(String(p.id)); }));
      body.append(card);
      const fix = () => {
        if (!others.length) return;
        body.append(el('p', 'lp-who-sub', tr('Ce n’est pas la bonne personne ?')));
        const ul = el('div', 'lp-who-cands');
        for (const o of others) ul.append(candidateButton(f, o));
        body.append(ul);
      };
      // Nom seulement probable : les autres ressemblants d'abord, pour corriger vite ; sinon la filmographie d'abord.
      const doubt = f.match.likely && !f.chosen;
      if (doubt) fix();
      if (h.works) body.append(worksSection(p));
      if (!doubt) fix();
      return;
    }
    if (f.match.profile) {
      body.append(el('h3', 'lp-who-name', tr('De profil')));
      body.append(el('p', 'lp-who-sub', tr('Impossible de reconnaître un visage de profil. Mets pause quand il est tourné vers la caméra, ou cherche dans tout le casting.')));
      return;
    }
    body.append(el('h3', 'lp-who-name', tr('Non identifié')));
    if (f.match.char && f.match.candidates.length) {
      body.append(el('p', 'lp-who-sub', tr('Pas de certitude. Les personnages qui lui ressemblent le plus (choisis-le une fois, je le retiens pour la suite) :')));
      const ul = el('div', 'lp-who-cands');
      for (const c of f.match.candidates) ul.append(candidateButton(f, c));
      body.append(ul);
    } else if (f.match.candidates.length) {
      body.append(el('p', 'lp-who-sub', tr('Pas de certitude (maquillage, profil, pénombre…). Les acteurs qui lui ressemblent le plus :')));
      const ul = el('div', 'lp-who-cands');
      for (const c of f.match.candidates) ul.append(candidateButton(f, c));
      body.append(ul);
    } else {
      body.append(el('p', 'lp-who-sub', tr('Personne du casting crédité ne lui ressemble : rôle non crédité, figurant, ou visage trop flou.')));
    }
  }

  /** Cadres sur la vidéo, à la taille et à la place de l'image affichée. */
  function place() {
    faces.replaceChildren();
    boxes = [];
    const area = source.surface();
    const rect = { width: area.width, height: area.height };
    list.forEach((f, i) => {
      const b = boxOnScreen(f.match.box, frameSize, rect, area.fit);
      const box = el('button', 'lp-who-face' + (f.person ? ' is-known' : ' is-unknown') + (i === sel ? ' is-sel' : '') + (reveal && f.person ? ' is-lock' : ''));
      box.type = 'button';
      if (reveal) box.style.animationDelay = i * 140 + 'ms';
      box.style.left = area.left + b.x + 'px';
      box.style.top = area.top + b.y + 'px';
      box.style.width = b.width + 'px';
      box.style.height = b.height + 'px';
      // Visage bas dans l'image : l'encart passe au-dessus du cadre pour rester visible.
      if (b.y + b.height > rect.height * 0.72) box.classList.add('is-above');
      const tag = el('span', 'lp-who-tag');
      const pct = likelyPct(f);
      const name = el('b', '', f.person ? f.person.name : f.match.profile ? tr('De profil') : tr('Non identifié'));
      if (pct !== null) name.append(el('span', 'lp-who-tag-pct', pct + ' %'));
      tag.append(name);
      if (f.person && f.person.role) tag.append(el('em', '', f.person.role));
      else if (!f.person && f.match.profile) tag.append(el('em', '', tr('impossible de reconnaître')));
      else if (!f.person && f.match.candidates[0]) tag.append(el('em', '', tr('{name} ? {pct} %', { name: f.match.candidates[0].person.name, pct: f.match.candidates[0].likeness })));
      box.append(tag);
      box.setAttribute('aria-label', f.person ? (pct !== null ? tr('{name} probablement ({pct} %), voir le détail', { name: f.person.name, pct }) : tr('{name}, voir le détail', { name: f.person.name })) : (f.match.profile ? tr('Visage de profil, impossible de reconnaître') : tr('Visage non identifié, voir qui lui ressemble')));
      box.setAttribute('aria-pressed', String(i === sel));
      box.addEventListener('click', () => select(i));
      // Survol à la souris : le panneau montre ce visage (détail et filmographie) sans clic.
      box.addEventListener('mouseenter', () => { if (i !== sel) hoverSelect(i); });
      faces.append(box);
      boxes.push(box);
    });
  }

  /** Le panneau va à gauche, sauf si le visage choisi serait caché dessous : il passe alors à droite. */
  function placeSide() {
    const box = boxes[sel];
    if (!box || castMode) { side.classList.remove('is-right'); return; }
    const left = box.offsetLeft;
    const width = side.offsetWidth || 320;
    side.classList.toggle('is-right', left < width + 32 && left + box.offsetWidth / 2 < root.clientWidth / 2);
  }

  function render() {
    place();
    renderSide();
    placeSide();
  }

  /** Survol : change le visage montré sans redessiner les cadres (celui sous la souris reste en place). */
  function hoverSelect(i: number) {
    if (castMode) return;
    sel = i;
    boxes.forEach((b, j) => { b.classList.toggle('is-sel', j === sel); b.setAttribute('aria-pressed', String(j === sel)); });
    renderSide();
    placeSide();
  }

  function select(i: number, focusFace = true) {
    if (!list.length) return;
    sel = (i + list.length) % list.length;
    if (castMode) { closeCast(); return; }
    render();
    if (focusFace) boxes[sel]?.focus({ preventScroll: true });
  }

  function focusables(): HTMLElement[] {
    // Les flèches gauche / droite changent déjà de visage : haut / bas parcourent les actions, sans les boutons ‹ ›.
    // Dans la filmographie à côté du casting, haut / bas restent dans celle-ci.
    const scope = !fly.hidden && fly.contains(document.activeElement) ? fly : side;
    return [...scope.querySelectorAll<HTMLElement>('button:not(.lp-who-step):not(.lp-who-fly-back)')];
  }
  function focusSide() {
    const first = body.querySelector<HTMLElement>('.lp-who-btn, .lp-who-cand, .lp-who-work') || focusables()[0];
    first?.focus({ preventScroll: true });
  }

  const ro = new ResizeObserver(() => { if (list.length) { place(); placeSide(); } });
  ro.observe(root);

  function key(e: KeyboardEvent): boolean {
    if (!open || !shown) return false;
    if (sheet) return sheetKey(e);
    if (e.key === 'Backspace' || e.key === 'BrowserBack' || e.key === 'GoBack' || e.key === 'Escape') {
      const t = e.target as HTMLElement | null;
      if (t && t.closest('input, textarea')) return false;
      if (!fly.hidden && fly.contains(document.activeElement)) hideFly();
      else if (castMode && list.length) closeCast();
      else if (!backToFace()) close();
      return true;
    }
    const inLayer = document.activeElement instanceof HTMLElement && layer.contains(document.activeElement);
    const inWorks = document.activeElement instanceof HTMLElement && !!document.activeElement.closest('.lp-who-work-row');
    if (inWorks && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && worksSideways(e.key)) return true;
    if (castMode && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      // Casting : droite entre dans la filmographie de l'acteur, gauche revient à la liste.
      const a = document.activeElement as HTMLElement | null;
      if (e.key === 'ArrowLeft' && a && fly.contains(a)) hideFly();
      else if (e.key === 'ArrowRight' && a && a.classList.contains('lp-who-castrow')) fly.querySelector<HTMLElement>('.lp-who-work, .lp-who-btn:not(.lp-who-fly-back)')?.focus({ preventScroll: true });
      return true;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (list.length) select(sel + (e.key === 'ArrowLeft' ? -1 : 1));
      else focusables()[0]?.focus({ preventScroll: true });
      return true;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      // Les boutons « plus tard » sont une colonne à part (droite / gauche) : haut / bas restent dans la même colonne.
      const a = document.activeElement as HTMLElement | null;
      const onLater = !!a && a.classList.contains('lp-who-later');
      const items = focusables().filter((x) => !x.classList.contains('lp-who-later'));
      if (!items.length) return true;
      const from = onLater ? a!.parentElement!.querySelector<HTMLElement>('.lp-who-work') : a;
      const at = items.indexOf(from as HTMLElement);
      const next = at < 0 ? (e.key === 'ArrowDown' ? 0 : items.length - 1) : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      let target = items[next];
      if (target && onLater && target.classList.contains('lp-who-work')) target = target.parentElement!.querySelector<HTMLElement>('.lp-who-later') || target;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: 'nearest' });
      return true;
    }
    if (e.key !== 'Enter' && e.key !== 'OK') return false;
    if (inLayer) return okInLayer();
    (boxes[sel] ?? focusables()[0])?.focus({ preventScroll: true });
    return true;
  }

  /** Retour depuis le panneau (entré par OK sur un visage) : le visage reprend la sélection, un second Retour referme. */
  function backToFace(): boolean {
    const face = side.contains(document.activeElement) ? boxes[sel] : undefined;
    face?.focus({ preventScroll: true });
    return !!face;
  }

  /** OK (télécommande) : sur un visage, on entre dans son panneau ; sur un bouton du calque, il est cliqué (pas de reprise du film). */
  function okInLayer(): boolean {
    const a = document.activeElement;
    if (!(a instanceof HTMLButtonElement) || !layer.contains(a)) return false;
    if (!boxes.includes(a)) a.click();
    else { if (boxes.indexOf(a) !== sel) select(boxes.indexOf(a), false); focusSide(); }
    return true;
  }

  /** Fenêtre d'un titre ouverte : Retour la ferme, les flèches passent d'un bouton à l'autre, rien ne fuit vers le film. */
  function sheetKey(e: KeyboardEvent): boolean {
    const node = sheet!.node;
    if (e.key === 'Backspace' || e.key === 'BrowserBack' || e.key === 'GoBack' || e.key === 'Escape') {
      closeSheet(true);
      return true;
    }
    const btns = [...node.querySelectorAll<HTMLElement>('button')];
    if (e.key.startsWith('Arrow')) {
      const at = btns.indexOf(document.activeElement as HTMLElement);
      const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
      btns[at < 0 ? 0 : (at + step + btns.length) % btns.length]?.focus({ preventScroll: true });
      return true;
    }
    if ((e.key === 'Enter' || e.key === 'OK') && !node.contains(document.activeElement)) {
      btns[0]?.focus({ preventScroll: true });
      return true;
    }
    // Tab, Entrée sur un bouton : comportement normal du navigateur ; le reste (Espace, raccourcis du lecteur) est retenu.
    return e.key !== 'Tab' && e.key !== 'Enter';
  }


  /** Visages (et têtes de personnages) de gauche à droite ; le premier reconnu est choisi d'emblée. */
  function showMatches(matches: FaceMatch[]) {
    list = matches.map((m) => ({ match: m, person: m.person, chosen: false }));
    sel = Math.max(0, list.findIndex((f) => f.person));
    const named = list.filter((f) => f.person).length;
    const chars = list.every((f) => f.match.char);
    setStatus(chars
      ? (named ? tn(named, '{n} personnage reconnu', '{n} personnages reconnus') + (named < list.length ? ' · ' + tn(list.length - named, '{n} personnage incertain', '{n} personnages incertains') : '')
        : tn(list.length, '{n} personnage, pas de certitude', '{n} personnages, pas de certitude'))
      : named ? tn(named, '{n} acteur reconnu', '{n} acteurs reconnus') + (named < list.length ? ' · ' + tn(list.length - named, '{n} visage incertain', '{n} visages incertains') : '')
        : tn(list.length, '{n} visage, pas de certitude', '{n} visages, pas de certitude'));
    setFoot(true);
    reveal = true;
    endTrace();
    render();
    reveal = false;
    // Ouvert à la main (bouton, télécommande) : le visage choisi prend le focus. Ouverture automatique : on ne le vole pas.
    if (!h.auto || (document.activeElement && root.contains(document.activeElement))) boxes[sel]?.focus({ preventScroll: true });
  }

  setFoot(false);
  let tooLong = false;
  // Délai maximal : au-delà, on arrête et on propose le casting (ce qui est déjà calculé sert à la pause suivante).
  deadline = setTimeout(() => { tooLong = true; stop.abort(); }, ANALYSIS_TIMEOUT_MS);
  void (async () => {
    if (h.animated) {
      // Dessin animé : aucune comparaison aux photos des doubleurs. Les têtes sont comparées aux personnages eux-mêmes ;
      // sans personnage reconnu, la liste des personnages (rangée par ressemblance si possible) et « Demander à l'IA ».
      try {
        shot = await source.grab();
        frameSize = { width: shot.width, height: shot.height };
      } catch (_) { shot = null; }
      let found: { matches: FaceMatch[]; ranking: CastPerson[] } = { matches: [], ranking: [] };
      if (shot && h.characters) {
        setStatus(tr('Je cherche les personnages…'), true);
        found = await h.characters(shot, {
          signal: stop.signal,
          progress: (d, t) => { if (open && t > 2) setStatus(tr('Je prépare les personnages ({done} sur {total})…', { done: d, total: t }), true); },
        }).catch(() => found);
      }
      clearTimeout(deadline);
      if (!open) return;
      if (found.matches.some((m) => m.person) || (!h.auto && found.matches.length)) {
        show();
        showMatches(found.matches);
        return;
      }
      if (h.auto) { close(); return; }
      show();
      if (found.ranking.length) {
        const order = new Map(found.ranking.map((p, i) => [String(p.id), i]));
        const people = await Promise.resolve(cast).catch(() => [] as CastPerson[]);
        castList = [...people].sort((a, b) => (order.get(String(a.id)) ?? 999) - (order.get(String(b.id)) ?? 999));
      }
      openCast();
      return;
    }
    setStatus(engineLoaded ? tr('Je regarde qui est à l’écran…') : tr('Préparation de la reconnaissance (environ 25 Mo, la première fois seulement)…'), true);
    try {
      const rec = await import('../faces/recognize');
      // Image prise tout de suite : c'est celle que la personne regarde, même si l'analyse prend un moment.
      let frame: HTMLCanvasElement;
      try {
        frame = await source.grab();
        shot = frame;
      } catch (e) {
        if (!open) return;
        if (h.auto) { close(); return; }
        setStatus(e instanceof rec.FrameProtectedError ? tr('Cette source ne permet pas d’analyser l’image.') : tr('Pas d’image à analyser pour l’instant.'));
        return;
      }
      frameSize = { width: frame.width, height: frame.height };
      await rec.prepare();
      engineLoaded = true;
      if (!open) return;
      setStatus(tr('Je regarde qui est à l’écran…'), true);
      const { identify } = await import('../faces/identify');
      const people = await cast;
      if (!open) return;
      showScanner(people);
      const { found, matches: faceMatches } = await identify(frame, people, {
        morePhotos: h.morePhotos,
        signal: stop.signal,
        spotted(fs) {
          if (!open) return;
          show();
          traceFaces(fs);
        },
        found(fs) {
          if (!open) return;
          if (fs.length) show();
          scanFaces(fs);
        },
        progress(step, done, total, person) {
          if (!open) return;
          if (step === 'cast' && total && done !== undefined) {
            scanProgress(done, total, person);
            if (total > 12) setStatus(tr('Je compare au casting ({done} sur {total})…', { done, total }), true);
          } else if (step === 'refine') setStatus(tr('Je vérifie avec d’autres photos…'), true);
        },
      });
      scan = null;
      let matches = faceMatches;
      // Personnages numériques (la Chose…) : têtes sans visage humain reconnu, comparées aux images des personnages du wiki.
      // Seuls les personnages reconnus sont gardés : une tête de dos ou un figurant ne s'affiche pas en « non identifié ».
      if (h.characters && !stop.signal.aborted) {
        const extra = await h.characters(frame, { signal: stop.signal, skip: found.map((f) => f.box) }).catch(() => null);
        if (extra) matches = [...matches, ...extra.matches.filter((m) => m.person)].sort((a, b) => a.box.x - b.box.x);
      }
      clearTimeout(deadline);
      if (!open) return;
      // Plus aucun visage après le tri (détections hésitantes que personne n'explique, LAST-1732) : comme sans visage.
      if (!matches.length) {
        trace.replaceChildren();
        if (h.auto) { close(); return; }
        body.replaceChildren();
        setStatus(tr('Aucun visage assez net sur cette image.'));
        setFoot(true);
        return;
      }
      show();
      showMatches(matches);
    } catch (_) {
      clearTimeout(deadline);
      // Modèles injoignables, WebGL refusé… : on ne laisse pas la personne sans réponse (sauf ouverture automatique).
      if (!open) return;
      scan = null;
      body.replaceChildren();
      faces.replaceChildren();
      trace.replaceChildren();
      if (tooLong) {
        show();
        setStatus(tr('C’est trop long sur cet appareil pour l’instant. Réessaie dans un moment, ou vois tout le casting.'));
        setFoot(true);
        return;
      }
      if (h.auto) { close(); return; }
      setStatus(tr('La reconnaissance n’est pas disponible ici.'));
    }
  })();

  return { close, key, get open() { return open; } };
}

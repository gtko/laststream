/* Sélecteur de sources détaillé : tiroir du prototype (qualité, audio, langues, taille, débit, copies, fichier),
 * filtres, tri, regroupement par résolution, source recommandée en tête. Navigable au clavier et à la télécommande. */
import { measureBandwidthKbps, notYetDigitalText, QUALITY_LABEL } from '../data/sources';
import { noImdbMessage } from '../data/imdbResolve';
import { modalBody } from '../ui/dom.js';
import { closeModal, openModal } from '../ui/modal.js';
import { esc } from '../ui/util.js';
import { countByGroup, countOrigins, filtersActive, groupViews, NO_FILTERS, SORT_KEYS, SORT_LABELS, applyFilters, sortViews } from './rank';
import { knownBandwidthKbps, loadSources, recommendFor, watchSources, webCompatContext } from './load';
import { webCompatOf } from './webCompat';
import { appOffer, currentOs } from '../player/appDownload';
import { bitDepthOf, codecBadges, fitBadge } from './badges';
import { describePending } from './rank';
import { isShellEnvironment } from '../player/shell';
import { capLabel, currentCapHeight, overCap } from './resolutionCap';
import { rangeDenied } from './hostRange';
import { t } from '../i18n';
import type { LangPrefs } from '../data/langPrefs';
import type { QualityGroupKey } from '../data/sources';
import type { Origin, SourceView } from './info';
import type { LoadedSources, SourceRequest } from './load';
import type { LangFilter, Recommendation, SortKey, SourceFilters } from './rank';
import type { WebCompatContext } from './webCompat';

/** Hôte de la fenêtre modale (toujours présent dans la page). */
const MODAL = modalBody as HTMLElement;

interface PickerOptions {
  host?: HTMLElement;
  notice?: string[];
  pending?: string[];
  views?: SourceView[];
  currentIndex?: number | null;
  onPick?: (view: SourceView, views: SourceView[]) => void;
  originalLang?: string;
  lp?: LangPrefs;
  imdb?: string;
}

interface PickerSession {
  token: symbol;
  host: HTMLElement;
  notice: string[];
  pending: string[];
  added: number;
  stop: (() => void) | null;
  request: SourceRequest;
  views: SourceView[];
  filters: SourceFilters;
  sort: SortKey;
  rec: Recommendation | null;
  currentIndex: number | null;
  onPick?: (view: SourceView, views: SourceView[]) => void;
  originalLang?: string;
  lp?: LangPrefs;
  bw: number | null;
  bwPending: boolean;
  serverNotice?: string;
  notYet?: string;
}

type OriginCount = { name: string; count: number; logo?: string };

// Apps Windows (mpv) et Android (libVLC) : tous les formats sont lus tels quels, jamais de transcodage.
const nativePlayer = (): boolean => isShellEnvironment() || !!(globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

const RES_CHIPS: Array<[QualityGroupKey, string]> = [['2160p', '4K'], ['1440p', '2K'], ['1080p', '1080p'], ['720p', '720p'], ['SD', 'SD']];
const LANG_CHIPS: Array<[LangFilter, string]> = [['fr', 'VF'], ['vo', 'VO'], ['multi', t('Multi')]];

let session: PickerSession | null = null;
/** Éléments hôtes (panneau du lecteur) déjà équipés de leurs écouteurs. */
const bound = new WeakSet<HTMLElement>();

const chipHtml = (kind: string, value: string, label: string, on: boolean, count?: number): string =>
  '<button type="button" class="s-chip' + (on ? ' is-on' : '') + '" data-nav data-row="f-' + kind + '" data-chip="' + kind + ':' + value + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
  esc(label) + (count != null ? '<em>' + count + '</em>' : '') + '</button>';

/** Pastille d'origine : logo de l'addon ou icône générique, puis le nom. */
const originIcon = (o: Pick<Origin, 'logo'>): string => (o.logo ? '<img class="s-olg" src="' + esc(o.logo) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : '<svg class="s-oic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.500v-9z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.500" fill="currentColor"/></svg>');
const originChip = (o: OriginCount, on: boolean): string => '<button type="button" class="s-chip' + (on ? ' is-on' : '') + '" data-nav data-row="f-origin" data-chip="origin:' + esc(o.name) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + originIcon(o) + esc(o.name) + '<em>' + o.count + '</em></button>';

function truncName(name: string): string {
  if (name.length <= 56) return name;
  return name.slice(0, 40) + '…' + name.slice(-14);
}

/** Données des badges d'une carte : libellés du sélecteur, 10-bit détecté dans le nom de la release. */
const badgeInput = (v: SourceView) => ({ source: v.sourceType, codec: v.codec, hdr: v.hdr, audio: v.audio, channels: v.info ? v.info.channels : undefined, bitDepth: bitDepthOf(v.codec + ' ' + v.filename) });

function itemHtml(v: SourceView, opts: { rec?: boolean; reason?: string; current?: boolean }): string {
  const badges = badgeInput(v);
  const l1 = ['<span class="q q-' + v.group + '">' + esc(v.quality) + '</span>', v.sizeLabel ? '<span class="s-size">' + esc(v.sizeLabel) + '</span>' : '', codecBadges(badges, 'video')];
  const st = '<span class="s-status st-' + v.status + '">' + esc(v.statusLabel) + '</span>';
  // Pastille d'adéquation : débit de la source contre débit de la connexion (mesuré ou réglé), à chaque rendu.
  const fit = fitBadge(v.bitrateKbps, session ? session.bw : null);
  const web = v.web === 'direct' ? '<span class="s-web s-web-direct" title="' + t('Se lit dans le navigateur sans conversion') + '">' + t('Lecture directe') + '</span>'
    : v.appAudio === 'app' && rangeDenied(v.stream && v.stream.url) ? '<span class="s-web s-web-video" title="' + t('L’hébergeur de ce fichier refuse la lecture du son par le navigateur (CORS) : la vidéo se lira sans son') + '">' + t('Sans son (hôte)') + '</span>'
    : v.appAudio === 'app' ? '<span class="s-web s-web-convert" title="' + t('Le navigateur ne lit pas ce son (AC-3 / E-AC-3) : l’app le décode elle-même, sans serveur de streaming, si l’hébergeur de la source l’autorise') + '">' + t('Son décodé par l’app') + '</span>'
    : v.appAudio === 'unsupported' ? '<span class="s-web s-web-video" title="' + t('Son DTS / TrueHD non pris en charge par le navigateur : la vidéo se lira sans son') + '">' + t('Sans son (DTS)') + '</span>'
    : v.convert === 'video' ? '<span class="s-web s-web-video" title="' + t('Le serveur de streaming réencode la vidéo (codec non pris en charge) : démarrage lent') + '">' + t('Conversion vidéo') + '</span>'
    : v.web === 'convert' ? '<span class="s-web s-web-convert" title="' + t('La vidéo est copiée, seul l’audio est converti') + '">' + t('Conversion audio') + '</span>' : '';

  const langs = v.langs.map((b) => '<span class="s-lang' + (b.verified ? ' is-verified' : '') + '" title="' + (b.verified ? t('Langue vérifiée dans le fichier') : t('Langue annoncée par le nom de la release')) + '">' + esc(b.label) + (b.verified ? ' ✓' : '') + '</span>').join('');
  const l2 = codecBadges(badges, 'audio') + langs;

  const l3 = [];
  if (v.bitrateLabel) l3.push(esc(v.bitrateLabel));
  if (v.durationLabel) l3.push('≈ ' + esc(v.durationLabel));
  if (v.seeders != null) l3.push(t('{seeders} seeders', { seeders: v.seeders }) + (v.peers != null ? ' ' + t('/ {peers} peers', { peers: v.peers }) : ''));
  if (v.copies > 1) l3.push(t('{copies} copies', { copies: v.copies }));
  if (v.origins.length) l3.push('<span class="s-orig" title="' + esc(v.origins.map((o) => o.name).join(', ')) + '">' + v.origins.slice(0, 2).map((o) => '<span class="s-o">' + originIcon(o) + esc(o.name) + '</span>').join('') + (v.origins.length > 2 ? '<span class="s-o s-o-more">+' + (v.origins.length - 2) + '</span>' : '') + '</span>');
  if (v.viaDevice) l3.push('<span class="s-dev" title="' + t('Trouvée par cet appareil : l’addon refusait le serveur') + '">' + t('via ton appareil') + '</span>');

  const l4 = v.filename
    ? '<code class="s-file" title="' + esc(v.filename) + '">' + esc(truncName(v.filename)) + '</code>' + (v.releaseGroup ? '<span class="s-grp">' + esc(v.releaseGroup) + '</span>' : '')
    : v.releaseGroup ? '<span class="s-grp">' + esc(v.releaseGroup) + '</span>' : '';

  const warn = v.notWebReady && !nativePlayer() ? '<span class="s-warn">' + t('Transcodage probable') + '</span>' : '';
  // Navigateur seul : une source dont la vidéo ou le son ne passe pas reste visible, grisée et non sélectionnable, avec son motif.
  const compat = webCompatOf(v, compatCtx || webCompatContext());
  const blocked = compat.level === 'blocked';
  // Plafond de résolution (ODY-236) : la source reste choisissable à la main, signalée comme plus lourde que voulu.
  const over = overCap(v.group, capHeight);
  const cls = 'src2' + (opts.rec ? ' is-rec' : '') + (opts.current ? ' is-current' : '') + (blocked ? ' is-incompatible' : '') + (over ? ' is-over-cap' : '');
  return '<li><button type="button" class="' + cls + '" data-nav data-row="i-' + v.index + '" data-src="' + v.index + '"' + (v.playable && !blocked ? '' : ' disabled') + '>' +
    (opts.rec ? '<span class="s-rec">' + t('<b>Recommandé</b>') + '<span class="s-why">' + esc(opts.reason) + '</span></span>' : '') +
    (opts.current ? '<span class="s-cur">' + t('En cours de lecture') + '</span>' : '') +
    '<span class="s-l1">' + l1.join('') + web + st + fit + warn + '</span>' +
    (l2 ? '<span class="s-l2">' + l2 + '</span>' : '') +
    (l3.length ? '<span class="s-l3">' + l3.join('<i aria-hidden="true">·</i>') + '</span>' : '') +
    (l4 ? '<span class="s-l4">' + l4 + '</span>' : '') +
    (over ? '<span class="s-l4 s-cap-tag">' + t('Au-dessus du plafond ({capHeight})', { capHeight: capName() }) + '</span>' : '') +
    (compat.level === 'ok' ? '' : '<span class="s-l4 s-compat is-' + compat.level + '">' + esc(compat.reason) + '</span>') +
    (v.playable ? '' : '<span class="s-l4">' + t('Aucun lien lisible.') + '</span>') + '</button></li>';
}

/** Plafond de résolution affiché (« 1080p »), échappé. */
const capName = (): string => esc(capLabel(capHeight ?? 0));

/** Contexte de compatibilité web, calculé une fois par rendu. */
let compatCtx: WebCompatContext | null = null;
/** Plafond de résolution de l'appareil (pixels), ou null, calculé une fois par rendu. */
let capHeight: number | null = null;

/** Navigateur seul, recherche terminée, sources lisibles mais aucune ne passe : explique et propose l'app de l'OS détecté. */
function noCompatibleHtml(views: readonly SourceView[], s: PickerSession): string {
  if (s.rec || s.pending.length || s.bwPending) return '';
  const ctx = compatCtx || webCompatContext();
  if (!ctx.web) return '';
  const levels = views.filter((v) => v.playable).map((v) => webCompatOf(v, ctx).level);
  if (!levels.length || levels.includes('ok')) return '';
  const offer = appOffer(currentOs());
  const manual = levels.includes('check') ? ' ' + t('Tu peux tenter à la main une source au son Dolby.') : '';
  return '<div class="s-nocompat" role="status">' + t('<b>Aucune source ne se lit correctement dans ce navigateur.</b>') + esc(manual) +
    '<span>' + esc(offer.text) + '</span>' +
    (offer.link ? '<a class="s-nocompat-link" href="' + esc(offer.link.href) + '" target="_blank" rel="noopener noreferrer">' + esc(offer.link.label) + '</a>' : '') + '</div>';
}

function render(): void {
  const s = session;
  if (!s) return;
  compatCtx = webCompatContext();
  capHeight = currentCapHeight();
  const { views, filters, sort } = s;
  const counts = countByGroup(views);
  const origins = countOrigins(views);
  const shown = applyFilters(views, filters);
  const found = s.rec;
  const rec = found && shown.some((v) => v.index === found.view.index) ? found : null;
  const ordered = sortViews(shown, sort, rec ? rec.view.index : null);
  const rest = rec ? ordered.filter((v) => v.index !== rec.view.index) : ordered;
  const label = s.request.name + (s.request.season != null ? ' · S' + s.request.season + ' É' + s.request.episode : '');

  const toolbar =
    '<div class="s-bar" role="group" aria-label="' + t('Filtres') + '">' +
      '<div class="s-chips" data-label="' + t('Résolution') + '">' + RES_CHIPS.filter(([k]) => counts[k]).map(([k, l]) => chipHtml('res', k, l, filters.resolutions.has(k), counts[k])).join('') + '</div>' +
      '<div class="s-chips" data-label="' + t('Langue') + '">' + LANG_CHIPS.map(([k, l]) => chipHtml('lang', k, l, filters.langs.has(k))).join('') + '</div>' +
      (origins.length > 1 ? '<div class="s-chips" data-label="' + t('Origine') + '">' + origins.slice(0, 8).map((o) => originChip(o, filters.origins.has(o.name))).join('') + '</div>' : '') +
      '<div class="s-chips" data-label="' + t('Affichage') + '">' + chipHtml('cache', 'on', t('Cache uniquement ⚡'), filters.cachedOnly) + chipHtml('hdr', 'on', 'HDR', filters.hdrOnly) +
        (filtersActive(filters) ? '<button type="button" class="s-chip s-reset" data-nav data-row="f-reset" data-chip="reset:1">' + t('Réinitialiser') + '</button>' : '') + '</div>' +
      (s.bw == null ? '<div class="s-chips" data-label="' + t('Connexion') + '">' + measureChip(s) + '</div>' : '') +
      '<div class="s-chips" data-label="' + t('Trier par') + '">' + SORT_KEYS.map((k) => chipHtml('sort', k, SORT_LABELS[k], sort === k)).join('') + '</div>' +
    '</div>';

  let body = '';
  // Sources essayées sans succès (lenteur, erreur) : une ligne par source avec la raison.
  if (s.serverNotice) body += '<p class="s-pending" role="status">' + esc(s.serverNotice) + '</p>';
  if (s.notice.length) body += '<div class="s-fail" role="alert">' + t('<b>Sources essayées sans succès</b>') + '<ul>' + s.notice.map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul></div>';
  // Recherche partielle : indication discrète (la liste se complète seule), puis « +N sources » un instant.
  if (s.pending.length) body += '<p class="s-pending" role="status"><i class="s-spin" aria-hidden="true"></i>' + esc(describePending(s.pending)) + '</p>';
  else if (s.added > 0) body += '<p class="s-pending is-done" role="status">' + t('+{added} source{v} trouvée', { added: s.added, v: (s.added > 1 ? 's' : '') }) + (s.added > 1 ? 's' : '') + '</p>';
  body += noCompatibleHtml(views, s);
  const aboveCap = capHeight !== null && views.some((v) => overCap(v.group, capHeight));
  if (aboveCap) body += '<p class="s-cap">' + t('Plafond de résolution : {capHeight} · les sources au-dessus restent disponibles. À régler dans Réglages › Lecture.', { capHeight: capName() }) + '</p>';
  if (rec) body +='<ul class="src-list s-rec-list">' + itemHtml(rec.view, { rec: true, reason: rec.reason, current: s.currentIndex === rec.view.index }) + '</ul>';
  else if (s.bwPending) body += '<p class="s-note">' + t('Mesure de ta connexion pour choisir la meilleure source…') + '</p>';
  const groups = groupViews(rest);
  body += groups.map((g) => '<h3 class="src-group">' + esc(QUALITY_LABEL[g.key]) + ' <span>' + g.views.length + '</span></h3><ul class="src-list">' +
    g.views.map((v) => itemHtml(v, { current: s.currentIndex === v.index })).join('') + '</ul>').join('');
  if (!shown.length && views.length) body += '<p class="drawer-text">' + t('Aucune source ne correspond à ces filtres.') + '</p>';

  const host = s.host;
  const active = host.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = active instanceof HTMLElement ? (active.dataset.chip || active.dataset.src) : null;
  const scroller = host === MODAL ? MODAL.closest('.modal') : host;
  const top = scroller ? scroller.scrollTop : 0;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  host.innerHTML = '<div class="drawer s-drawer">' + (host === MODAL ? '<h2 id="modal-title" class="drawer-title">' + t('Sources') + '</h2>' : '') +
    '<p class="drawer-text">' + t('<strong>{label}</strong> · {length} source', { label: esc(label), length: views.length }) + (views.length > 1 ? 's' : '') + (shown.length !== views.length ? ' ' + t('({length} affichées)', { length: shown.length }) : '') + '</p>' +
    toolbar + body + '</div>';
  if (scroller) scroller.scrollTop = top;
  if (focusKey) {
    const again = host.querySelector<HTMLElement>('[data-chip="' + focusKey + '"], [data-src="' + focusKey + '"]');
    if (again) again.focus({ preventScroll: true });
  }
}

function showMessage(msg: string): void {
  const host = session ? session.host : MODAL;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  host.innerHTML = '<div class="drawer">' + (host === MODAL ? '<h2 id="modal-title" class="drawer-title">' + t('Sources') + '</h2>' : '') + '<p class="drawer-text">' + esc(msg) + '</p></div>';
}

/**
 * Ouvre le sélecteur. `opts.onPick(view)` est appelé au choix d'une source ; `opts.views` évite de recharger (changement de
 * source en cours de lecture) ; `opts.currentIndex` marque la source en cours ; `opts.originalLang` (code à deux lettres, si connu)
 * oriente le classement quand la langue apprise est celle du titre ; `opts.lp` : réglages de langue effectifs du titre (animes).
 */
export async function openSourcePicker(request: SourceRequest, opener: Element | null, opts: PickerOptions): Promise<void> {
  if (session && session.stop) session.stop();
  const token = Symbol('picker');
  const host = opts.host || MODAL;
  const s: PickerSession = { token, host, notice: opts.notice || [], pending: opts.pending || [], added: 0, stop: null, request, views: opts.views || [], filters: { ...NO_FILTERS, resolutions: new Set(), langs: new Set() }, sort: 'recommended', rec: null, currentIndex: opts.currentIndex ?? null, onPick: opts.onPick, originalLang: opts.originalLang || undefined, lp: opts.lp || undefined, bw: null, bwPending: false };
  session = s;
  const skeleton = '<div class="drawer">' + (opts.host ? '' : '<h2 id="modal-title" class="drawer-title">' + t('Sources') + '</h2>') + '<ul class="drawer-list" aria-hidden="true"><li class="sk sk-src"></li><li class="sk sk-src"></li><li class="sk sk-src"></li></ul></div>';
  if (opts.host) {
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
    host.innerHTML = skeleton;
    bindHost(host);
  } else openModal(skeleton, opener, 'is-drawer is-sources');
  const alive = (): boolean => session?.token === token;
  // Liste chargée ici : son état complet (repli appareil, sources serveur) guide la surveillance.
  let loadedHere: LoadedSources | null = null;
  try {
    if (!s.views.length) {
      const loaded = await loadSources(request);
      if (!alive()) return;
      loadedHere = loaded;
      request.imdb = loaded.imdb;
      s.views = loaded.views;
      s.pending = loaded.pending;
      s.serverNotice = loaded.notice || '';
      s.notYet = loaded.notYetDigital ? notYetDigitalText(loaded.digitalDate) : '';
    }
  } catch (e) {
    const err = e as { message?: string; tried?: string[] } | null;
    if (alive()) showMessage(err?.message === 'no-imdb' ? noImdbMessage(err.tried || []) : t('Les sources n’ont pas pu être chargées. Vérifie que lastAddon répond, puis réessaie.'));
    return;
  }
  if (!s.views.length && !s.pending.length) { showMessage(s.notYet || s.serverNotice || t('Aucune source trouvée pour le moment.')); return; }
  const known = knownBandwidthKbps();
  // La liste se complète toute seule tant que lastAddon interroge d'autres sources (2 s, 20 s au plus), sans toucher à la lecture.
  if (s.pending.length) {
    let clearAdded: ReturnType<typeof setTimeout> | undefined;
    s.stop = watchSources(request, loadedHere ?? { imdb: opts.imdb || request.imdb || '', views: s.views, pending: s.pending }, (next, added) => {
      if (!alive()) return;
      s.views = next.views;
      s.pending = next.pending;
      s.added = added;
      s.rec = recommendFor(s.views, s.bw, s.originalLang, undefined, s.lp);
      render();
      clearTimeout(clearAdded);
      if (!next.pending.length) clearAdded = setTimeout(() => { if (alive()) { s.added = 0; render(); } }, 4000);
    });
  }
  s.bw = known;
  s.bwPending = known === null;
  s.rec = recommendFor(s.views, known, s.originalLang, undefined, s.lp);
  render();
  const first = host.querySelector<HTMLElement>('.is-rec') || host.querySelector<HTMLElement>('[data-src]:not([disabled])');
  if (first) first.focus({ preventScroll: true });
  if (known === null) {
    const kbps = await measureBandwidthKbps().catch(() => null);
    if (!alive()) return;
    s.bw = kbps;
    s.bwPending = false;
    s.rec = recommendFor(s.views, kbps, s.originalLang, undefined, s.lp);
    render();
  }
}

/** Bouton de la barre : débit inconnu (pastilles « Débit inconnu »). Désactivé pendant la mesure. */
function measureChip(s: PickerSession): string {
  return '<button type="button" class="s-chip" data-nav data-row="f-bw" data-chip="bw:measure"' + (s.bwPending ? ' disabled' : '') + '>' +
    (s.bwPending ? t('Mesure en cours…') : t('Mesurer ma connexion')) + '</button>';
}

/** « Mesurer » : relance la mesure existante (valable 24 h) puis rafraîchit les pastilles et la recommandation. */
async function remeasure(): Promise<void> {
  const s = session;
  if (!s || s.bwPending) return;
  const token = s.token;
  s.bwPending = true;
  render();
  const kbps = await measureBandwidthKbps().catch(() => null);
  if (session?.token !== token) return;
  s.bw = kbps;
  s.bwPending = false;
  s.rec = recommendFor(s.views, kbps, s.originalLang, undefined, s.lp);
  render();
}

export function closeSourcePicker(): void {
  const host = session?.host;
  session?.stop?.();
  session = null;
  if (!host || host === MODAL) closeModal(true);
}

function toggleSet<T>(set: ReadonlySet<T>, v: T): Set<T> {
  const n = new Set(set);
  if (n.has(v)) n.delete(v); else n.add(v);
  return n;
}

function onClick(e: Event): void {
  const s = session;
  if (!s || !(e.target instanceof Element)) return;
  const chip = e.target.closest<HTMLElement>('[data-chip]');
  if (chip) {
    e.preventDefault();
    const code = String(chip.dataset.chip);
    const [kind, value] = code.split(':');
    if (kind === 'bw') { remeasure(); return; }
    if (kind === 'res') s.filters = { ...s.filters, resolutions: toggleSet(s.filters.resolutions, value as QualityGroupKey) };
    else if (kind === 'lang') s.filters = { ...s.filters, langs: toggleSet(s.filters.langs, value as LangFilter) };
    else if (kind === 'cache') s.filters = { ...s.filters, cachedOnly: !s.filters.cachedOnly };
    else if (kind === 'hdr') s.filters = { ...s.filters, hdrOnly: !s.filters.hdrOnly };
    else if (kind === 'origin') s.filters = { ...s.filters, origins: toggleSet(s.filters.origins, code.slice('origin:'.length)) };
    else if (kind === 'sort') s.sort = value as SortKey;
    else if (kind === 'reset') s.filters = { ...NO_FILTERS, resolutions: new Set(), langs: new Set() };
    render();
    return;
  }
  const src = e.target.closest<HTMLButtonElement>('[data-src]');
  if (src && !src.disabled) {
    e.preventDefault();
    const view = s.views.find((v) => v.index === Number(src.dataset.src));
    const cb = s.onPick;
    if (view && cb) { closeSourcePicker(); cb(view, s.views); }
  }
}

// Navigation au clavier / télécommande : gauche-droite dans une rangée de puces, haut-bas entre les rangées et les sources.
function onKeydown(e: KeyboardEvent): void {
  if (!session || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const items = Array.from(session.host.querySelectorAll<HTMLElement>('[data-nav]:not([disabled])'));
  const cur = items.findIndex((x) => x === document.activeElement);
  const current = items[cur];
  if (!current) return;
  const row = current.dataset.row;
  let target: HTMLElement | undefined;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const same = items.filter((x) => x.dataset.row === row);
    const k = same.indexOf(current) + (e.key === 'ArrowLeft' ? -1 : 1);
    if (same.length > 1 && k >= 0 && k < same.length) target = same[k];
    else if (same.length > 1) target = same[e.key === 'ArrowLeft' ? 0 : same.length - 1];
  } else if (e.key === 'Home') target = items[0];
  else if (e.key === 'End') target = items[items.length - 1];
  else {
    const dir = e.key === 'ArrowUp' ? -1 : 1;
    const rest = dir > 0 ? items.slice(cur + 1) : items.slice(0, cur).reverse();
    const next = rest.find((x) => x.dataset.row !== row);
    // En remontant vers une rangée de puces, on atterrit sur sa première puce.
    if (next) target = dir < 0 ? items.find((x) => x.dataset.row === next.dataset.row) : next;
  }
  if (target) { e.preventDefault(); e.stopPropagation(); target.focus(); target.scrollIntoView({ block: 'nearest' }); }
}

function bindHost(host: HTMLElement): void {
  if (bound.has(host)) return;
  bound.add(host);
  host.addEventListener('click', onClick);
  host.addEventListener('keydown', onKeydown);
}

bindHost(MODAL);

/* Swipe « Garder ou passer » (LAST-1693) : une carte plein cadre avec la bande-annonce en fond, muette.
 * Seul : les titres gardés se départagent ensuite en duel. À plusieurs (#/choisir/ensemble) : la pile est partagée par
 * les profils du compte (téléphones du foyer), match quand tout le monde garde le même titre.
 * Commandes : glisser la carte (toucher, souris), boutons, ou clavier / télécommande : ◀ passer, ▶ garder, OK fiche. */
import { buildDeck, endPick, filtersLabel, fromCard, getPick, joinPick, openPick, votePick } from '../data/pick';
import type { PickFilters, PickTitle } from '../data/pick';
import type { Json } from '../data/lt';
import { recoSignal } from '../data/recoApi';
import { trailersAllowed } from '../player/playerState';
import { getDetail } from './catalog';
import { GENRE_FR, IMG, REDUCE, STILL } from './constants';
import { detailEl, toastError } from './dom';
import { ficheHash } from './ficheRoute';
import { topBar } from './fragments';
import { ICON } from './icons';
import { avatarAttrs } from './avatar-art';
import { ambientSrc, noCaptions, paintSound, postYT, setPreviewSound } from './preview';
import { guardAmbient } from './trailerFallback';
import { setDuelPool } from './pickDuel';
import { filters, profileId, sel } from './pickSel';
import { esc } from './util';
import { t, tn } from '../i18n';

const POLL_MS = 3000;
const TRAILER_DELAY_MS = 700;
const SWIPE_PX = 90;
const OUT_MS = REDUCE ? 0 : 260;

/** Partie en cours : gardée au retour d'une fiche (#/choisir/swipe rouvert), remise à zéro par une nouvelle sélection. */
type PickSession = NonNullable<Awaited<ReturnType<typeof getPick>>>;
interface SwipeState { shared: boolean; key: string; deck: PickTitle[]; i: number; kept: PickTitle[]; session: PickSession | null; seen: Set<string>; sound?: boolean }
interface Trailer { iframe: HTMLIFrameElement; vo: boolean; unguard: (() => void) | null }
interface SwipeView { poll: number; trailerTimer: number; trailer: Trailer | null; busy: boolean }
let sw: SwipeState | null = null;
/** Vue affichée : jeton, minuteries, écouteurs (libérés par teardownSwipe). */
let view: SwipeView | null = null;

const go = (hash: string) => { location.hash = hash; };
const pf = () => filters() as PickFilters;
const filtersKey = () => JSON.stringify(filters());

/** Nouvelle partie seul (depuis les réglages) : la pile en cours est oubliée. */
export const resetSwipe = () => { if (sw && !sw.shared) sw = null; };

export function teardownSwipe() {
  if (!view) return;
  stopTrailer();
  clearInterval(view.poll);
  clearTimeout(view.trailerTimer);
  detailEl.removeEventListener('keydown', onKey);
  document.removeEventListener('visibilitychange', onVisibility);
  view = null;
}

export async function showSwipe(shared: boolean) {
  const my: SwipeView = { poll: 0, trailerTimer: 0, trailer: null, busy: false };
  view = my;
  const pid = profileId();
  if (shared && !pid) { go('#/choisir'); return; }
  const reuse = sw && sw.shared === shared && (shared || sw.key === filtersKey()) && !(shared && !sw.session);
  if (!reuse) {
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
    detailEl.innerHTML = topBar(false) + '<article class="pk-sw is-loading" aria-busy="true"><div class="pk-stage"><div class="pk-card pk-card-sk"></div></div>' +
      '<p class="pk-wait" role="status">' + t('On prépare ta pile…') + '</p></article>';
    try {
      sw = shared ? await startShared(pid) : { shared: false, key: filtersKey(), deck: await buildDeck(pf()), i: 0, kept: [], session: null, seen: new Set() };
    } catch (e) {
      if (view !== my) return;
      sw = null;
      // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
      detailEl.innerHTML = topBar(false) + '<article class="pk-sw"><div class="state" role="alert"><p>' + t('La pile n’a pas pu être préparée.') + '</p>' +
        '<div class="f-actions"><button type="button" class="btn btn-primary" data-pk-retry>' + t('Réessayer') + '</button><a href="#/choisir" data-go class="btn btn-ghost">' + t('Changer de sélection') + '</a></div></div></article>';
      detailEl.querySelector('[data-pk-retry]')?.addEventListener('click', () => showSwipe(shared));
      if (!(e && (e as Json).code === 'network')) toastError(t('La pile n’a pas pu être préparée.'), e, 'choisir');
      return;
    }
    if (view !== my) return;
  }
  render();
  detailEl.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisibility);
  if (sw!.shared) my.poll = window.setInterval(poll, POLL_MS);
}

/** Séance du foyer : reprend celle qui est ouverte (rejointe au besoin), sinon en ouvre une avec une pile neuve. */
async function startShared(pid: string) {
  let s = await getPick(pid);
  if (s && !s.joined) s = await joinPick(pid, s.id);
  if (!s) {
    const deck = await buildDeck(pf());
    if (deck.length < 2) throw new Error('deck');
    s = await openPick(pid, pf(), deck);
  }
  if (!s) throw new Error('session');
  return fromSession(s);
}

function fromSession(s: PickSession): SwipeState {
  const deck = s.deck.map(fromCard);
  const i = deck.findIndex((c) => s.mine[c.key] === undefined);
  return { shared: true, key: '', deck, i: i < 0 ? deck.length : i, kept: deck.filter((c) => s.mine[c.key] === 1), session: s, seen: new Set(s.matches) };
}

// ---------- Rendu ----------

/** Partie en cours, là où elle existe forcément (rendu, votes). */
const swNow = () => sw!;
const cur = (): PickTitle | null => (sw && sw.i < sw.deck.length ? sw.deck[sw.i] : null);

function cardHTML(it: PickTitle, next: boolean) {
  const img = IMG('w1280', it.backdropPath) || IMG('w780', it.posterPath);
  return '<div class="pk-card' + (next ? ' is-next' : '') + '"' + (next ? ' aria-hidden="true"' : ' tabindex="0" data-pk-card role="group" aria-roledescription="' + t('carte') + '" aria-label="' + esc(it.name + (it.year ? ', ' + it.year : '')) + '"') + '>' +
    '<div class="pk-media">' + (img ? '<img src="' + esc(img) + '" alt="" decoding="async">' : '') + '<div class="pk-vid" data-pk-vid></div></div>' +
    (next ? '' : '<span class="pk-stamp pk-stamp-keep" aria-hidden="true">' + t('Gardé') + '</span><span class="pk-stamp pk-stamp-pass" aria-hidden="true">' + t('Passé') + '</span>') +
    '<div class="pk-info"><h2 class="pk-card-t">' + esc(it.name) + '</h2><p class="pk-card-m" data-pk-meta>' + esc(metaOf(it, null)) + '</p>' +
    '<p class="pk-card-o" data-pk-ov>' + esc(it.overview) + '</p></div></div>';
}

function metaOf(it: PickTitle, d: Json) {
  const genres = d && d.genres && d.genres.length ? d.genres.slice(0, 2) : it.genreIds.map((g: number) => GENRE_FR[g]).filter(Boolean).slice(0, 2);
  return [it.year, ...genres, d && d.runtime, d && d.vote ? '★ ' + d.vote : it.vote ? '★ ' + it.vote.toFixed(1).replace('.', ',') : ''].filter(Boolean).join(' · ');
}

function render() {
  const sw = swNow();
  const s = sw.session;
  const label = filtersLabel(s ? s.filters : pf());
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
  detailEl.innerHTML = topBar(false) +
    '<article class="pk-sw' + (sw.shared ? ' is-shared' : '') + '" aria-labelledby="pk-sw-title">' +
    '<header class="pk-sw-head"><div><h1 class="pk-sw-title" id="pk-sw-title" tabindex="-1">' + (sw.shared ? t('À plusieurs') : t('Garder ou passer')) + '</h1>' +
    '<p class="pk-sw-sub">' + esc(label || t('Un peu de tout')) + ' · <span id="pk-count"></span></p></div>' +
    (sw.shared ? '<div class="pk-sw-side" data-nav><div class="pk-members" id="pk-members"></div><button type="button" class="btn btn-ghost btn-sm" data-pk-end>' + t('Terminer la séance') + '</button></div>' : '') +
    '</header>' +
    (sw.shared && s && s.members.length < 2 ? '<p class="pk-hint" id="pk-invite">' + t('Sur les autres téléphones du foyer, ouvre Explorer puis Choisir pour moi : la séance apparaît, il suffit de la rejoindre.') + '</p>' : '') +
    '<div class="pk-stage" id="pk-stage"></div>' +
    '<div class="pk-acts" id="pk-acts" data-nav>' +
    '<button type="button" class="pk-act pk-act-pass" data-pk-vote="0" aria-label="' + t('Passer') + '">' + ICON.close + '<span>' + t('Passer') + '</span></button>' +
    '<button type="button" class="pk-act pk-act-info" data-pk-info aria-label="' + t('Voir la fiche') + '">' + ICON.info + '</button>' +
    '<button type="button" class="pk-act pk-act-sound" data-pk-sound hidden></button>' +
    '<button type="button" class="pk-act pk-act-keep" data-pk-vote="1" aria-label="' + t('Garder') + '">' + HEART + '<span>' + t('Garder') + '</span></button></div>' +
    '<p class="pk-keys" aria-hidden="true">' + t('◀ Passer · OK : la fiche · Garder ▶') + '</p>' +
    '<section class="pk-kept" id="pk-kept" aria-live="polite"></section>' +
    '<div class="pk-match" id="pk-match" hidden></div></article>';
  paintStage();
  paintSide();
}

const HEART = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.1 4.3 2.4h2c.7-1.3 2.2-2.4 4.3-2.4 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/></svg>';

function paintStage() {
  const sw = swNow();
  const stage = detailEl.querySelector<HTMLElement>('#pk-stage');
  const acts = detailEl.querySelector<HTMLElement>('#pk-acts');
  if (!stage) return;
  stopTrailer();
  const it = cur();
  const count = detailEl.querySelector('#pk-count');
  if (count) count.textContent = t('{n} sur {total}', { n: Math.min(sw.i + 1, sw.deck.length), total: sw.deck.length });
  if (!it) {
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
    stage.innerHTML = endHTML();
    if (acts) acts.hidden = true;
    detailEl.querySelector('.pk-keys')?.setAttribute('hidden', '');
    const first = stage.querySelector<HTMLElement>('button, a');
    if (first) first.focus({ preventScroll: true });
    return;
  }
  const next = sw.deck[sw.i + 1];
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
  stage.innerHTML = (next ? cardHTML(next, true) : '') + cardHTML(it, false);
  const card = stage.querySelector<HTMLElement>('[data-pk-card]');
  bindDrag(card);
  if (card && (!document.activeElement || document.activeElement === document.body || !detailEl.contains(document.activeElement) || document.activeElement.closest('.pk-stage'))) {
    card.focus({ preventScroll: true });
  }
  const my = view;
  void getDetail(it).then((d) => {
    if (view !== my || cur() !== it || !d || !card) return;
    const meta = card.querySelector('[data-pk-meta]');
    if (meta) meta.textContent = metaOf(it, d);
    const ov = card.querySelector('[data-pk-ov]');
    if (ov && !it.overview && d.overview) ov.textContent = d.overview;
    if (d.trailer) my!.trailerTimer = window.setTimeout(() => startTrailer(card, d), TRAILER_DELAY_MS);
  });
  if (next) void getDetail(next); // détail du suivant en avance : la carte suivante s'affiche complète
}

function endHTML() {
  const sw = swNow();
  if (sw.shared) {
    const s = sw.session;
    const waiting = s ? s.members.filter((m) => m.voted < sw.deck.length) : [];
    return '<div class="pk-end" data-nav><h2>' + t('Tu as vu toute la pile') + '</h2>' +
      '<p>' + (waiting.length ? t('Les matchs arrivent au fur et à mesure que les autres swipent.') : t('Tout le monde a fini.')) + '</p>' +
      '<div class="f-actions"><button type="button" class="btn btn-primary" data-pk-newsession>' + t('Nouvelle pile') + '</button>' +
      '<a href="#/choisir" data-go class="btn btn-ghost">' + t('Changer de sélection') + '</a></div></div>';
  }
  const n = sw.kept.length;
  return '<div class="pk-end" data-nav><h2>' + (n ? tn(n, 'Tu as gardé {n} titre', 'Tu as gardé {n} titres') : t('Rien ne t’a plu ?')) + '</h2>' +
    '<p>' + (n > 1 ? t('Départage-les en duel : deux à la fois, jusqu’au bon.') : n === 1 ? t('Il n’en reste qu’un : c’est lui.') : t('Change d’humeur ou de durée, une autre pile t’attend.')) + '</p>' +
    '<div class="f-actions">' +
    (n > 1 ? '<button type="button" class="btn btn-primary" data-pk-duel>' + t('Les départager') + '</button>' : '') +
    (n === 1 ? '<a href="' + ficheHash(sw.kept[0].type, sw.kept[0].id) + '" data-go class="btn btn-primary">' + t('Ouvrir la fiche') + '</a>' : '') +
    '<button type="button" class="btn btn-ghost" data-pk-again>' + t('Nouvelle pile') + '</button>' +
    '<a href="#/choisir" data-go class="btn btn-ghost">' + t('Changer de sélection') + '</a></div></div>';
}

function posterLink(it: PickTitle, extra?: string) {
  return '<a href="' + ficheHash(it.type, it.id) + '" data-go class="pk-mini" title="' + esc(it.name) + '">' +
    (it.posterPath ? '<img src="' + esc(IMG('w185', it.posterPath)) + '" alt="" loading="lazy">' : '') + '<span>' + esc(it.name) + '</span>' + (extra || '') + '</a>';
}

/** Bas de page : titres gardés (seul) ou matchs du foyer (à plusieurs). */
function paintSide() {
  const sw = swNow();
  const box = detailEl.querySelector('#pk-kept');
  if (box) {
    if (sw.shared) {
      const s = sw.session;
      const byKey = new Map(sw.deck.map((c) => [c.key, c]));
      const matches = s ? s.matches.map((k) => byKey.get(k)).filter((x): x is PickTitle => !!x) : [];
      const near = s ? s.near.map((k) => byKey.get(k)).filter((x): x is PickTitle => !!x) : [];
      // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
      box.innerHTML = matches.length || near.length
        ? (matches.length ? '<h2 class="pk-h">' + t('Vos matchs') + '</h2><div class="pk-minis" data-nav>' + matches.map((x) => posterLink(x)).join('') + '</div>' : '') +
          (near.length ? '<h2 class="pk-h">' + t('Presque : un seul n’a pas gardé') + '</h2><div class="pk-minis" data-nav>' + near.map((x) => posterLink(x)).join('') + '</div>' : '')
        : '';
    } else {
      // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
      box.innerHTML = sw.kept.length
        ? '<h2 class="pk-h">' + t('Gardés ({n})', { n: sw.kept.length }) + '</h2><div class="pk-minis" data-nav>' + sw.kept.map((x) => posterLink(x)).join('') +
          (sw.kept.length > 1 && cur() ? '<button type="button" class="pk-mini pk-mini-duel" data-pk-duel>' + t('Les départager') + '</button>' : '') + '</div>'
        : '';
    }
  }
  const mem = detailEl.querySelector('#pk-members');
  if (mem && sw.session) {
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
    mem.innerHTML = sw.session.members.map((m) =>
      '<span class="pk-member" title="' + esc(t('{name} : {n} sur {total}', { name: m.name, n: m.voted, total: sw.deck.length })) + '">' +
      '<span class="pf-av pk-av"' + avatarAttrs(m.avatar, m.avatarColor || '#ff5a36') + '>' + esc((m.name || '?').slice(0, 1).toUpperCase()) + '</span>' +
      '<span class="pk-member-n">' + esc(m.name) + ' · ' + m.voted + '/' + sw.deck.length + '</span></span>').join('');
    if (sw.session.members.length > 1) detailEl.querySelector('#pk-invite')?.remove();
  }
}

// ---------- Bande-annonce ----------

function startTrailer(card: HTMLElement, d: Json) {
  if (!view || REDUCE || STILL || !trailersAllowed() || !card.isConnected) return;
  const slot = card.querySelector('[data-pk-vid]');
  if (!slot) return;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
  slot.innerHTML = '<iframe title="' + t('Bande-annonce') + '" tabindex="-1" allow="autoplay; encrypted-media" src="' + esc(ambientSrc(d.trailer, true)) + '"></iframe>';
  const iframe = slot.querySelector('iframe')!;
  noCaptions(iframe);
  const tr: Trailer = { iframe, vo: !!d.trailerVO, unguard: null };
  view.trailer = tr;
  const soundBtn = detailEl.querySelector<HTMLElement>('[data-pk-sound]');
  iframe.addEventListener('load', () => {
    postYT(iframe, 'playVideo');
    if (view && view.trailer === tr) setPreviewSound(iframe, !!(sw && sw.sound), tr.vo);
  }, { once: true });
  tr.unguard = guardAmbient(iframe, d, d.trailer, {
    srcFor: (k: string) => ambientSrc(k, true),
    onReveal: () => {
      if (!view || view.trailer !== tr) return;
      slot.classList.add('is-on');
      if (soundBtn) { soundBtn.hidden = false; paintSound(soundBtn, !(sw && sw.sound)); }
    },
    onSwap: (next: Json) => { slot.classList.remove('is-on'); tr.vo = !!next.vo; },
    onReload: () => { postYT(iframe, 'playVideo'); if (view && view.trailer === tr) setPreviewSound(iframe, !!(sw && sw.sound), tr.vo); },
    onExhausted: () => { if (view && view.trailer === tr) stopTrailer(); },
  });
}

function stopTrailer() {
  if (!view) return;
  clearTimeout(view.trailerTimer);
  const tr = view.trailer;
  view.trailer = null;
  const soundBtn = detailEl.querySelector<HTMLElement>('[data-pk-sound]');
  if (soundBtn) soundBtn.hidden = true;
  if (!tr) return;
  if (tr.unguard) tr.unguard();
  try { postYT(tr.iframe, 'pauseVideo'); } catch (_) { /* déjà fermée */ }
  tr.iframe.remove();
}

// ---------- Votes ----------

function vote(v: 0 | 1) {
  const sw = swNow();
  const it = cur();
  if (!it || !view || view.busy) return;
  view.busy = true;
  const card = detailEl.querySelector<HTMLElement>('[data-pk-card]');
  if (card) {
    card.style.transform = '';
    card.classList.add(v ? 'is-out-keep' : 'is-out-pass');
  }
  stopTrailer();
  recoSignal(v ? 'swipe_yes' : 'swipe_no', it.key);
  if (v && !sw.kept.some((x) => x.key === it.key)) sw.kept.push(it);
  sw.i++;
  const my = view;
  if (sw.shared && sw.session) {
    const sid = sw.session.id;
    votePick(profileId(), sid, [{ k: it.key, v }]).then((s) => { if (view === my && s && sw.session && sw.session.id === sid) applySession(s); })
      .catch((e: Json) => {
        if (e && e.status === 404) ended();
        else toastError(t('Ton choix n’a pas pu être envoyé.'), e, 'choisir');
      });
  }
  setTimeout(() => {
    if (view !== my || swNow() !== sw) return; // partie fermée (ended) ou remplacée pendant l'animation
    my!.busy = false;
    paintStage();
    paintSide();
  }, OUT_MS);
}

function applySession(s: PickSession) {
  const sw = swNow();
  sw.session = s;
  const fresh = s.matches.filter((k) => !sw.seen.has(k));
  fresh.forEach((k) => sw.seen.add(k));
  paintSide();
  if (!cur()) paintStage(); // fin de pile : « tout le monde a fini » se met à jour
  if (fresh.length) showMatch(fresh[fresh.length - 1]);
}

async function poll() {
  if (!view || !sw || !sw.shared || document.hidden || !sw.session) return;
  const my = view;
  let s;
  try { s = await getPick(profileId()); } catch (_) { return; }
  if (view !== my || !sw.session) return;
  if (!s || s.id !== sw.session.id) { ended(); return; }
  applySession(s);
}

function onVisibility() { if (!document.hidden) void poll(); }

function ended() {
  if (!view) return;
  clearInterval(view.poll);
  sw = null;
  const stage = detailEl.querySelector('#pk-stage');
  detailEl.querySelector('#pk-acts')?.setAttribute('hidden', '');
  if (stage) {
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local : libellés traduits du catalogue
    stage.innerHTML = '<div class="pk-end" data-nav><h2>' + t('La séance est terminée') + '</h2><p>' + t('Quelqu’un l’a fermée ou en a lancé une autre.') + '</p>' +
      '<div class="f-actions"><a href="#/choisir" data-go class="btn btn-primary">' + t('Retour') + '</a></div></div>';
    stage.querySelector('a')?.focus({ preventScroll: true });
  }
}

/** « C'est un match ! » : le titre que tout le monde a gardé. */
function showMatch(key: string) {
  const box = detailEl.querySelector<HTMLElement>('#pk-match');
  const it = sw && sw.deck.find((c) => c.key === key);
  if (!box || !it) return;
  const names = sw!.session ? sw!.session.members.map((m) => m.name).join(', ') : '';
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
  box.innerHTML = '<div class="pk-match-in" role="alertdialog" aria-modal="true" aria-labelledby="pk-match-t" data-nav>' +
    (it.backdropPath || it.posterPath ? '<img src="' + esc(IMG('w780', it.backdropPath || it.posterPath)) + '" alt="">' : '') +
    '<p class="pk-match-k">' + t('C’est un match !') + '</p><h2 id="pk-match-t">' + esc(it.name) + '</h2>' +
    (names ? '<p class="pk-match-w">' + esc(t('Gardé par {names}', { names })) + '</p>' : '') +
    '<div class="f-actions"><a href="' + ficheHash(it.type, it.id) + '" data-go class="btn btn-primary">' + t('Ouvrir la fiche') + '</a>' +
    '<button type="button" class="btn btn-ghost" data-pk-match-close>' + t('Continuer') + '</button></div></div>';
  box.hidden = false;
  stopTrailer();
  box.querySelector('a')?.focus({ preventScroll: true });
}

function closeMatch() {
  const box = detailEl.querySelector<HTMLElement>('#pk-match');
  if (!box || box.hidden) return false;
  box.hidden = true;
  box.innerHTML = '';
  paintStage();
  return true;
}

// ---------- Gestes et commandes ----------

function bindDrag(card: HTMLElement | null) {
  if (!card) return;
  let x0 = 0;
  let dx = 0;
  let id: number | null = null;
  card.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest('button, a'))) return;
    id = e.pointerId;
    x0 = e.clientX;
    dx = 0;
    card.setPointerCapture(id);
    card.classList.add('is-drag');
  });
  card.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    dx = e.clientX - x0;
    card.style.transform = 'translateX(' + dx + 'px) rotate(' + dx / 24 + 'deg)';
    card.classList.toggle('is-keep', dx > SWIPE_PX / 2);
    card.classList.toggle('is-pass', dx < -SWIPE_PX / 2);
  });
  const up = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = null;
    card.classList.remove('is-drag', 'is-keep', 'is-pass');
    if (Math.abs(dx) >= SWIPE_PX) vote(dx > 0 ? 1 : 0);
    else card.style.transform = '';
  };
  card.addEventListener('pointerup', up);
  card.addEventListener('pointercancel', up);
}

function openInfo() {
  const it = cur();
  if (it) go(ficheHash(it.type, it.id));
}

function onKey(e: KeyboardEvent) {
  if (!view || !sw || e.altKey || e.ctrlKey || e.metaKey) return;
  const tgt = e.target instanceof Element ? e.target : null;
  if (tgt && tgt.closest('.f-top, input, textarea, select')) return;
  if (e.key === 'Escape' && closeMatch()) { e.preventDefault(); e.stopPropagation(); return; }
  if (!detailEl.querySelector<HTMLElement>('#pk-match')?.hidden || !cur()) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    e.stopPropagation();
    vote(e.key === 'ArrowRight' ? 1 : 0);
  } else if (e.key === 'Enter' && tgt && tgt.matches('[data-pk-card]')) {
    e.preventDefault();
    e.stopPropagation();
    openInfo();
  }
}

detailEl.addEventListener('click', (e) => {
  if (!view || !sw || !(e.target instanceof Element)) return;
  const b = e.target.closest<HTMLElement>('[data-pk-vote], [data-pk-info], [data-pk-sound], [data-pk-duel], [data-pk-again], [data-pk-end], [data-pk-newsession], [data-pk-match-close]');
  if (!b) return;
  e.preventDefault();
  if (b.dataset.pkVote !== undefined) vote(b.dataset.pkVote === '1' ? 1 : 0);
  else if (b.hasAttribute('data-pk-info')) openInfo();
  else if (b.hasAttribute('data-pk-sound')) {
    sw.sound = !sw.sound;
    const tr = view.trailer;
    if (tr) setPreviewSound(tr.iframe, sw.sound, tr.vo);
    paintSound(b, !sw.sound);
  } else if (b.hasAttribute('data-pk-duel')) {
    setDuelPool(sw.kept.slice());
    go('#/choisir/duel');
  } else if (b.hasAttribute('data-pk-again')) {
    sw = null;
    teardownSwipe();
    void showSwipe(false);
  } else if (b.hasAttribute('data-pk-match-close')) closeMatch();
  else if (b.hasAttribute('data-pk-end') || b.hasAttribute('data-pk-newsession')) {
    const renew = b.hasAttribute('data-pk-newsession');
    const s = sw.session;
    const pid = profileId();
    const done = () => {
      if (renew) {
        // Nouvelle pile avec les filtres de la séance : la sélection locale les reprend.
        if (s) Object.assign(sel, { media: s.filters.media, mood: s.filters.mood || '', length: s.filters.length || '' });
        sw = null;
        teardownSwipe();
        void showSwipe(true);
      } else { sw = null; go('#/choisir'); }
    };
    if (!s) { done(); return; }
    endPick(pid, s.id).catch(() => { /* déjà fermée */ }).then(done);
  }
});

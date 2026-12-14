/* Port du prototype (voir tools/port-prototype.mjs). */
import type { Json } from '../data/lt';
import { toggleEpisode } from './watched';
import { isKidProfile } from '../data/auth';
import { IMG, REDUCE } from './constants';
import { elKey, PLAY_COOLDOWN_MS, runOnce, TOGGLE_COOLDOWN_MS } from './busy';
import { closeCtx } from './ctxmenu';
import { detailEl, modal, modalClose, toast } from './dom';
import { getRemind, scrollToSection, showFiche } from './fiche';
import { fetchFull } from './ficheModel';
import { loadSeason } from './ficheSections';
import { heroVideoSync, toggleHeroSound } from './heroVideo';
import { load } from './home';
import { closeHover, hv } from './hover';
import { ICON } from './icons';
import { libButton, paintToggle, renderLibraryPage, setLibMode, toggleLaterToast, toggleLibToast } from './library';
import { closeModal, focusables, openModal, openTrailer, openVideo } from './modal';
import { openPlayer, playerKey } from './player';
import { cancelDwell, paintSound, setPreviewSound, stopPreview } from './preview';
import { go, goBack, openItem, route } from './router';
import { motionHooks } from './motionHooks';
import { buildSvcRows } from './services';
import { playFrom } from './sources-ui';
import { openShareDialog } from './socialHooks';
import { socialAvailable } from './socialButton';
import { state } from './state';
import { allChannels, boxLocked, boxStatus, playerEl, refreshCats, renderEpgGrid, setCategory, showProg, snapChannel, toggleFav, tv, tvTest } from './tv';
import { esc, store } from './util';
import { handlePopState } from './backStack';
import { t as tx } from '../i18n';

/** Un seul déclenchement par bouton : un clic répété pendant l'action (ou juste après, pour une bascule) est ignoré (ODY-237). */
type OnceOpts = Parameters<typeof runOnce>[2];
const once = (kind: string, el: object, fn: () => unknown, opts: OnceOpts = {}) => runOnce(elKey(kind, el), fn, opts);
const toggleOnce = (kind: string, el: object, fn: () => unknown) => once(kind, el, fn, { cooldown: TOGGLE_COOLDOWN_MS });

document.addEventListener('click', (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  const preview = t.closest<HTMLElement>('[data-preview-sound]');
  if (preview) {
    e.preventDefault();
    const p = state.preview;
    if (!p) return;
    p.muted = !p.muted;
    setPreviewSound(p.iframe, !p.muted, p.vo);
    paintSound(p.btn, p.muted);
    return;
  }
  const scroll = t.closest<HTMLElement>('[data-scroll]');
  if (scroll) {
    e.preventDefault();
    const target = document.getElementById(scroll.dataset.scroll as string);
    if (target) target.scrollIntoView({ behavior: REDUCE ? 'auto' : 'smooth', block: 'start' });
    return;
  }
  if (t.closest<HTMLElement>('[data-noop]')) {
    e.preventDefault();
    if (state.inDetail && (t.closest('[data-noop]') as HTMLElement).classList.contains('brand')) location.hash = '#/'; // le logo ramène toujours à l’accueil, quelle que soit la profondeur
    return;
  }
  if (t.closest<HTMLElement>('[data-retry]')) {
    e.preventDefault();
    load();
    return;
  }
  const tp = t.closest<HTMLElement>('[data-tvplay]');
  if (tp) {
    e.preventDefault();
    const id = tp.dataset.tvplay;
    const last = snapChannel(store('ls_tv_last')) as Json;
    const c = allChannels().find((x) => x.id === id) || (tv.favHome as Json[]).find((x) => x.id === id) || (last && last.id === id ? last : null);
    if (!c) return;
    // Chaîne d'une playlist illisible ici (navigateur, ou box hors du réseau local) : on explique pourquoi.
    if (boxLocked(c)) { toast(boxStatus(c).note); return; }
    const list = tp.dataset.tvctx === 'home' ? tv.homeList : tp.dataset.tvctx === 'favs' ? tv.favHome : tp.closest<HTMLElement>('.tv-page') ? tv.list : [c];
    openPlayer(c, list, tp);
    return;
  }
  const tfav = t.closest<HTMLElement>('[data-tvfav]');
  if (tfav) {
    e.preventDefault();
    toggleOnce('tvfav', tfav, () => {
      const on = toggleFav(tfav.dataset.tvfav);
      tfav.setAttribute('aria-pressed', String(on));
      tfav.innerHTML = on ? ICON.starOn : ICON.star; // eslint-disable-line laststream/no-html-sink -- icônes SVG constantes et libellés traduits
      refreshCats();
      if (tv.cat === 'Favoris') renderEpgGrid();
    });
    return;
  }
  const tcat = t.closest<HTMLElement>('[data-tvcat]');
  if (tcat) { e.preventDefault(); setCategory(tcat.dataset.tvcat); return; }
  const tset = t.closest<HTMLElement>('[data-tvsettings]');
  if (tset) {
    e.preventDefault();
    const box = detailEl.querySelector<HTMLElement>('#tv-settings');
    if (box) { box.hidden = !box.hidden; tset.setAttribute('aria-expanded', String(!box.hidden)); if (!box.hidden) { const inp = box.querySelector<HTMLElement>('input:not([type=radio])'); if (inp) inp.focus(); } }
    return;
  }
  if (t.closest<HTMLElement>('[data-tvtest]')) { e.preventDefault(); tvTest(false); return; }
  if (t.closest<HTMLElement>('[data-tvclear]')) {
    e.preventDefault();
    try { localStorage.removeItem('laststream.tvPlaylist'); } catch (_) { /* ignoré */ }
    tv.user = [];
    const msg = detailEl.querySelector<HTMLElement>('#tv-form-msg');
    if (msg) msg.textContent = tx('Playlist retirée.');
    refreshCats();
    renderEpgGrid();
    return;
  }
  const tprog = t.closest<HTMLElement>('[data-tvprog]');
  if (tprog) {
    e.preventDefault();
    const [cid, st] = (tprog.dataset.tvprog as string).split('|');
    // TV : le détail suit déjà le focus (tvGuideRemote.ts), OK (le clic) lance la chaîne.
    if (document.documentElement.dataset.device === 'tv') playProg(cid as string, tprog); else showProg(cid, st);
    return;
  }
  const hcl = t.closest<HTMLElement>('[data-hclib]');
  if (hcl) {
    e.preventDefault();
    const hit = state.byKey.get(hcl.dataset.hclib);
    if (!hit) return;
    toggleOnce('lib', hcl, () => {
      paintToggle(hcl, toggleLibToast({ type: hit.type, id: hit.id, name: hit.name, posterPath: hit.posterPath }), libButton);
    });
    return;
  }
  const pers = t.closest<HTMLElement>('[data-person]');
  if (pers) { e.preventDefault(); go('#/person/' + pers.dataset.person, pers); return; }
  const bioB = t.closest<HTMLElement>('[data-bio]');
  if (bioB) {
    e.preventDefault();
    const bp = detailEl.querySelector<HTMLElement>('#pp-bio');
    const open = bioB.getAttribute('aria-expanded') !== 'true';
    if (bp) bp.classList.toggle('is-clamped', !open);
    bioB.setAttribute('aria-expanded', String(open));
    bioB.textContent = open ? tx('Réduire') : tx('Lire la suite');
    return;
  }
  const ppf = t.closest<HTMLElement>('[data-ppf]');
  if (ppf) { e.preventDefault(); if (state.pp) { state.pp.filter = ppf.dataset.ppf as string; state.pp.limit = 80; void import('./person').then((m) => m.renderFilmography()); } return; }
  const pps = t.closest<HTMLElement>('[data-pps]');
  if (pps) { e.preventDefault(); if (state.pp) { state.pp.sort = pps.dataset.pps as string; state.pp.limit = 80; void import('./person').then((m) => m.renderFilmography()); } return; }
  const ph = t.closest<HTMLElement>('[data-photo]');
  if (ph) {
    e.preventDefault();
    openModal('<h2 id="modal-title" class="sr-only">' + tx('Photo') + '</h2><img class="photo-big" src="' + esc(IMG('w780', ph.dataset.photo)) + '" alt="' + tx('Photo agrandie') + '">', ph, '');
    return;
  }
  const svcT = t.closest<HTMLElement>('[data-service]');
  if (svcT) { e.preventDefault(); go('#/service/' + svcT.dataset.service, svcT); return; }
  const svcType = t.closest<HTMLElement>('[data-svctype]');
  if (svcType) {
    e.preventDefault();
    if (state.svc) {
      state.svc.type = svcType.dataset.svctype as string;
      detailEl.querySelectorAll('[data-svctype]').forEach((b) => b.setAttribute('aria-pressed', String(b === svcType)));
      buildSvcRows(state.svc.sv, state.svc.type, state.token);
    }
    return;
  }
  const back = t.closest<HTMLElement>('[data-back]');
  if (back) { e.preventDefault(); goBack(); return; }
  const fr = t.closest<HTMLElement>('[data-fretry]');
  if (fr) {
    e.preventDefault();
    const [ty, id] = (fr.dataset.fretry as string).split(':');
    showFiche(ty, id);
    return;
  }
  const rem = t.closest<HTMLElement>('[data-remind]');
  if (rem) {
    e.preventDefault();
    toggleOnce('remind', rem, () => {
      const list = getRemind();
      const i = list.indexOf(state.ficheKey);
      if (i >= 0) list.splice(i, 1); else list.push(state.ficheKey);
      store('ls_remind', list);
      const on = i < 0;
      detailEl.querySelectorAll('[data-remind]').forEach((b) => {
        b.setAttribute('aria-pressed', String(on));
        b.innerHTML = (on ? ICON.check : ICON.bell) + '<span class="f-play-label">' + (on ? tx('Rappel activé') : tx('Me rappeler')) + '</span>'; // eslint-disable-line laststream/no-html-sink -- icônes SVG constantes et libellés traduits
      });
      toast(on ? tx('On te rappellera la sortie') : tx('Rappel retiré'));
    });
    return;
  }
  const play = t.closest<HTMLElement>('[data-play]');
  if (play) { e.preventDefault(); once('play', play, () => playFrom(play), { el: play, cooldown: PLAY_COOLDOWN_MS }); return; }
  const vid = t.closest<HTMLElement>('[data-vid]');
  if (vid) {
    e.preventDefault();
    openVideo(vid.dataset.vid as string, vid.dataset.vtitle || tx('Vidéo'), vid, vid.dataset.vo === '1');
    return;
  }
  const fs = t.closest<HTMLElement>('[data-fsound]');
  if (fs) { e.preventDefault(); toggleHeroSound(fs); return; }
  const lb = t.closest<HTMLElement>('[data-lib]');
  if (lb) {
    e.preventDefault();
    const m = state.model;
    if (!m) return;
    toggleOnce('lib', lb, () => {
      paintToggle(lb, toggleLibToast({ type: m.type, id: Number(m.id), name: m.name, posterPath: m.posterPath }), libButton);
    });
    return;
  }
  const fw = t.closest<HTMLElement>('[data-fiche-with]');
  if (fw) { e.preventDefault(); openFicheWith(fw); return; }
  const wl = t.closest<HTMLElement>('[data-later]');
  if (wl) {
    e.preventDefault();
    const it = laterTarget(wl.dataset.later as string);
    if (it) toggleOnce('later', wl, () => toggleLaterToast(it));
    return;
  }
  const rk = t.closest<HTMLElement>('[data-remindkey]');
  if (rk) {
    e.preventDefault();
    toggleOnce('remindkey', rk, () => {
      const list = getRemind();
      const k = rk.dataset.remindkey;
      const i = list.indexOf(k);
      if (i >= 0) list.splice(i, 1); else list.push(k);
      store('ls_remind', list);
      const on = i < 0;
      rk.setAttribute('aria-pressed', String(on));
      rk.innerHTML = on ? ICON.check : ICON.bell; // eslint-disable-line laststream/no-html-sink -- icônes SVG constantes et libellés traduits
      rk.dataset.tip = on ? tx('Rappel activé') : tx('Me rappeler');
      toast(on ? tx('On te rappellera la sortie') : tx('Rappel retiré'));
    });
    return;
  }
  if (state.ctxMenu) closeCtx();
  const goT = t.closest<HTMLElement>('[data-go]');
  if (goT && goT.getAttribute('href')) {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return; // nouvel onglet / fenêtre : laisse le navigateur faire
    e.preventDefault(); go(goT.getAttribute('href') as string, goT);
    return;
  }
  const brw = t.closest<HTMLElement>('[data-browse]');
  if (brw) { e.preventDefault(); go('#/browse/' + brw.dataset.browse, brw); return; }
  const srch = t.closest<HTMLElement>('[data-search]');
  if (srch) { e.preventDefault(); go('#/search', srch); return; }
  const calB = t.closest<HTMLElement>('[data-calnav]');
  if (calB) { e.preventDefault(); go('#/calendar', calB); return; }
  const setB = t.closest<HTMLElement>('[data-settings]');
    if (setB) { e.preventDefault(); if (isKidProfile()) void import('./auth-ui').then((m) => m.leaveKidProfile(), () => toast(tx('Impossible de charger cet écran, vérifiez la connexion.'))); else go('#/settings', setB); return; }
    const libNav = t.closest<HTMLElement>('[data-libnav]');
  if (libNav) {
    e.preventDefault();
    const mode = libNav.dataset.libnav === 'bibliotheque' ? 'library' : 'later';
    if (state.libMode !== mode) { state.libMode = mode; state.libView.sort = 'date'; }
    go('#/library', libNav);
    return;
  }
  const hidNav = t.closest<HTMLElement>('[data-hidden-nav]');
  if (hidNav) { e.preventDefault(); go('#/hidden', hidNav); return; }
  const tvNav = t.closest<HTMLElement>('[data-tvlive]');
  if (tvNav) { e.preventDefault(); go('#/tv-live', tvNav); return; }
  const libM = t.closest<HTMLElement>('[data-libm]');
  if (libM) { e.preventDefault(); setLibMode(libM.dataset.libm as string); return; }
  const libF = t.closest<HTMLElement>('[data-libf]');
  if (libF) { e.preventDefault(); state.libView.type = libF.dataset.libf as string; renderLibraryPage(); return; }
  const libA = t.closest<HTMLElement>('[data-libavail]');
  if (libA) { e.preventDefault(); state.libView.avail = !state.libView.avail; renderLibraryPage(); return; }
  const libS = t.closest<HTMLElement>('[data-libs]');
  if (libS) { e.preventDefault(); state.libView.sort = libS.dataset.libs as string; renderLibraryPage(); return; }
  const sh = t.closest<HTMLElement>('[data-share]');
  if (sh) {
    e.preventDefault();
    // Fiche d'un titre, compte connecté : fenêtre « Partager » (amis, groupes, lien public, listes partagées).
    const fm = state.kind === 'fiche' ? state.model : null;
    if (fm && socialAvailable()) {
      openShareDialog({ media: { type: fm.type === 'tv' ? 'series' : 'movie', tmdbId: Number(fm.id), title: fm.name, poster: fm.posterPath || undefined } });
      return;
    }
    const url = location.href;
    const done = () => toast(tx('Lien copié'));
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, () => toast(tx('Copie impossible')));
    } else {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (_) { toast(tx('Copie impossible')); }
      ta.remove();
    }
    return;
  }
  const more = t.closest<HTMLElement>('[data-more]');
  if (more) { e.preventDefault(); scrollToSection('infos'); return; }
  const sp = t.closest<HTMLElement>('[data-season]');
  if (sp) {
    e.preventDefault();
    if (state.model) loadSeason(state.model, Number(sp.dataset.season), state.token);
    return;
  }
  const sn = t.closest<HTMLElement>('[data-seen]');
  if (sn) {
    e.preventDefault();
    once('seen', sn, () => toggleEpisode(sn), { el: sn, cooldown: TOGGLE_COOLDOWN_MS });
    return;
  }
  const sr = t.closest<HTMLElement>('[data-season-retry]');
  if (sr) {
    e.preventDefault();
    const key = state.ficheKey;
    fetchFull(key.split(':')[0], key.split(':')[1]).then((m) => loadSeason(m, Number(sr.dataset.seasonRetry), state.token));
    return;
  }
  const tr = t.closest<HTMLElement>('[data-trailer]');
  if (tr) {
    e.preventDefault();
    const it = state.byKey.get(tr.dataset.trailer);
    if (it) openTrailer(it, tr);
    return;
  }
  const op = t.closest<HTMLElement>('[data-open],[data-info]');
  if (op) {
    e.preventDefault();
    openItem((op.dataset.open || op.dataset.info) as string, op, op.dataset.openSeason ? { season: op.dataset.openSeason, episode: op.dataset.openEpisode } : undefined);
  }
});

// Arrêt de l'aperçu quand il sort de l'écran ou quand l'onglet est masqué.
window.addEventListener('scroll', () => {
  if (state.inDetail) detailEl.classList.toggle('is-scrolled', window.scrollY > window.innerHeight * 0.5);
  const p = state.preview;
  if (!p) return;
  const r = p.media.getBoundingClientRect();
  const visible = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
  if (visible < r.height * 0.4) stopPreview();
}, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopPreview();
    cancelDwell();
  }
  heroVideoSync();
});

// Logo ou image en échec : repli sur le titre texte, puis sur l'image de repli, puis sur le fond de couleur.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.closest<HTMLElement>('.ct')) return; // tuiles de collections : repli géré dans collections.js
  if (img.classList.contains('logo-img')) {
    const span = document.createElement('span');
    span.className = 'title-text';
    span.textContent = img.dataset.logo || '';
    img.replaceWith(span);
    return;
  }
  // Image en échec : même adresse une fois (erreur passagère), puis une autre taille, puis l'image de repli, puis le titre.
  const tries = Number(img.dataset.tries || 0);
  img.dataset.tries = String(tries + 1);
  const src = img.currentSrc || img.src;
  const size = /\/t\/p\/(w\d+)\//.exec(src);
  if (tries === 0 && src) { setTimeout(() => { if (img.isConnected) img.src = src; }, 1200); return; }
  if (tries === 1 && size) {
    const alt = size[1] === 'w500' ? 'w342' : 'w500';
    img.src = src.replace('/' + size[1] + '/', '/' + alt + '/');
    return;
  }
  if (img.dataset.fb && img.dataset.fbUsed !== '1' && img.dataset.fb !== src) {
    img.dataset.fbUsed = '1';
    img.src = img.dataset.fb;
    return;
  }
  if (img.parentElement) img.parentElement.classList.add('no-img');
}, true);

// Navigation spatiale simple (télécommande / clavier) dans la fiche.
// Les ••• et ✕ des cartes ne sont pas des cibles de navigation : la carte (role=button) reste l'unique cible.
export const NAV_SEL = 'button:not([disabled]):not([tabindex="-1"]):not(.t-more):not(.t-remove), a[href]:not([tabindex="-1"]), [tabindex="0"]';
export const navItems = (g: ParentNode) => Array.from(g.querySelectorAll<HTMLElement>(NAV_SEL)).filter((el) => el.getClientRects().length > 0);
export const cx = (el: Element) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };

export function onNavKey(e: KeyboardEvent) {
  const key = e.key;
  const horiz = key === 'ArrowLeft' || key === 'ArrowRight';
  const vert = key === 'ArrowUp' || key === 'ArrowDown';
  if (!horiz && !vert) return false;
  // Mode TV : la navigation spatiale commune (ui/tvNav.ts) gère toutes les pages, fiche comprise.
  if (document.documentElement.dataset.device === 'tv') return false;
  const t = document.activeElement;
  if (!t || !detailEl.contains(t)) {
    if (horiz) {
      const b = detailEl.querySelector<HTMLElement>('[data-play]');
      if (b) { b.focus(); return true; }
    }
    return false;
  }
  const group = t.closest<HTMLElement>('[data-nav]');
  if (!group) return false;
  if (horiz) {
    const items = navItems(group);
    const nx = items[items.indexOf(t as HTMLElement) + (key === 'ArrowRight' ? 1 : -1)];
    if (nx) nx.focus();
    return true;
  }
  const groups = Array.from(detailEl.querySelectorAll('[data-nav]')).filter((g) => navItems(g).length);
  const target = groups[groups.indexOf(group) + (key === 'ArrowDown' ? 1 : -1)];
  // Plus de groupe dans ce sens (notes, infos, casting sous les boutons…) : la navigation spatiale prend le relais (ui/tvNav.ts).
  if (!target) return false;
  const x = cx(t);
  const items = navItems(target);
  let best = items[0];
  items.forEach((el) => { if (Math.abs(cx(el) - x) < Math.abs(cx(best) - x)) best = el; });
  if (best) best.focus();
  return true;
}

/** « Avec qui ? » de la fiche : feuille des amis classés pour ce titre ; sans elle (pas de soirées), la boîte « Watch party ». */
function openFicheWith(btn: HTMLElement) {
  const party = () => import('./partylaunch').then((p) => p.openPartyDialog(btn), () => undefined);
  import('./watchWith').then((w) => { if (!w.openWatchWith(btn, state.model)) void party(); }, () => { void party(); });
}

/** Titre visé par « À regarder plus tard » : la fiche ouverte, sinon une affiche connue (film ou série). */
function laterTarget(key: string) {
  const m = state.kind === 'fiche' ? state.model : null;
  if (m && m.key === key) return { type: m.type, id: Number(m.id), name: m.name, posterPath: m.posterPath };
  const hit = state.byKey.get(key);
  return hit && (hit.type === 'movie' || hit.type === 'tv') ? { type: hit.type, id: hit.id, name: hit.name, posterPath: hit.posterPath } : null;
}

/**
 * Raccourci « À regarder plus tard » : touche L au clavier, touche jaune de la télécommande (LG : keyCode 405). Sur l'affiche
 * qui a le focus (ou survolée), sinon sur la fiche ouverte. Hors champ de saisie et fenêtre.
 */
function watchLaterKey(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey || !modal.hidden || state.ctxMenu) return false;
  if (!(e.key === 'l' || e.key === 'L' || e.key === 'ColorF2Yellow' || e.keyCode === 405)) return false;
  const el = document.activeElement;
  if (el instanceof Element && el.closest<HTMLElement>('input, textarea, select, [contenteditable="true"]')) return false;
  const tile = el instanceof Element ? el.closest<HTMLElement>('[data-tile]') : null;
  const key = tile ? tile.dataset.tile : hv.el && hv.key ? hv.key : state.kind === 'fiche' && state.model ? state.model.key : '';
  const it = key ? laterTarget(key) : null;
  if (!it) return false;
  toggleLaterToast(it);
  return true;
}

document.addEventListener('keydown', (e) => {
  // Salon d'attente d'une watch party (plein écran, modal) : la page du dessous ne réagit pas au clavier.
  if (document.body.classList.contains('has-party-lobby')) return;
  if (playerKey(e)) { e.preventDefault(); return; }
  if (!(playerEl as HTMLElement).hidden) return;
  if (e.key === 'Escape' && state.ctxMenu) { e.preventDefault(); closeCtx(true); return; }
  if (e.key === 'Escape' && hv.el) { e.preventDefault(); closeHover(); return; }
  if (watchLaterKey(e)) { e.preventDefault(); return; }
  if (e.key === 'Enter' && e.target instanceof HTMLElement && e.target.matches('[data-tvprog]')) {
    e.preventDefault();
    playProg((e.target.dataset.tvprog as string).split('|')[0] as string, e.target);
    return;
  }
  if (state.inDetail && modal.hidden && !(e.target instanceof Element && e.target.closest<HTMLElement>('input, textarea, select'))) {
    if (e.key === 'Backspace') { e.preventDefault(); goBack(); return; }
    if (onNavKey(e)) { e.preventDefault(); return; }
  }
  if (e.key === 'Escape') {
    if (!modal.hidden) {
      e.preventDefault();
      closeModal();
    } else if (state.inDetail && !e.defaultPrevented && !(e.target instanceof Element && e.target.closest<HTMLElement>('select'))) {
      // defaultPrevented : un menu ouvert de la barre du haut (topnav.js) s'est déjà fermé avec Échap.
      e.preventDefault();
      goBack();
    }
    return;
  }
  if (modal.hidden || e.key !== 'Tab') return;
  const f = focusables();
  if (!f.length) return;
  const first = f[0];
  const last = f[f.length - 1];
  const inside = modal.contains(document.activeElement);
  if (e.shiftKey && (!inside || document.activeElement === first)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
    e.preventDefault();
    first.focus();
  }
});

/** Lance la chaîne d'une case du guide. */
function playProg(cid: string, from: HTMLElement): void {
  const c = allChannels().find((x) => x.id === cid);
  if (c) openPlayer(c, tv.list, from);
}

document.addEventListener('dblclick', (e) => {
  const cell = e.target instanceof Element && e.target.closest<HTMLElement>('[data-tvprog]');
  if (cell) playProg((cell.dataset.tvprog as string).split('|')[0] as string, cell);
});
document.addEventListener('change', (e) => {
  const r = e.target;
  if (r instanceof HTMLInputElement && r.name === 'ttype') {
    detailEl.querySelectorAll<HTMLElement>('[data-ttype]').forEach((d) => { d.hidden = d.dataset.ttype !== r.value; });
  }
});
document.addEventListener('submit', (e) => {
  if (e.target && (e.target as HTMLElement).id === 'tv-form') { e.preventDefault(); tvTest(true); }
});
modalClose.addEventListener('click', () => closeModal());
modal.addEventListener('click', (e) => {
  if (e.target === modal && !modal.querySelector<HTMLElement>('.addon-cfg')) closeModal(); // pas de fermeture par clic sur le fond pendant la configuration d'un addon
});
// Retour avec une modale, une feuille ou un menu ouvert : la couche se ferme, la page reste (LAST-499).
window.addEventListener('popstate', () => { if (!handlePopState()) state.popping = true; });
window.addEventListener('hashchange', () => motionHooks.nav(route));

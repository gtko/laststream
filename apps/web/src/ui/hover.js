/* Port du prototype (voir tools/port-prototype.mjs). */
import { followBtn } from './follows.js';
import { certLabel, getDetail } from './catalog.js';
import { REDUCE, STILL, ambientOn } from './constants.js';
import { modal } from './dom.js';
import { ICON } from './icons.js';
import { inLib } from './library.js';
import { ambientSrc, postYT, whenEnded, whenPlaying } from './preview.js';
import { textFade } from './playback.js';
import { guardAmbient, hideTrailerButtons } from './trailerFallback.js';
import { compactRates } from './ratings.js';
import { trailersAllowed } from '../player/playerState';
import { state } from './state.js';
import { playerEl } from './tv.js';
import { esc } from './util.js';
import { intentTimer } from './intent.js';
import { t as tr, tn } from '../i18n';

export const HOVER_OPEN_MS = 900;
/** Aperçu au survol : un extrait de 10 s pris après l'ouverture de la bande-annonce (logos, cartons), rejoué en boucle. */
const CLIP_AT = 20;
const clipSrc = (k) => ambientSrc(k, false) + '&start=' + CLIP_AT + '&end=' + (CLIP_AT + 10);
/** Fin de l'extrait : retour à son début. Une bande-annonce plus courte que CLIP_AT finit aussitôt : on la rejoue depuis 0. */
function loopClip(fr, token, at = CLIP_AT) {
  const t0 = Date.now();
  hv.unloop = whenEnded(fr, () => {
    if (token !== hv.token) return;
    const from = Date.now() - t0 < 4000 ? 0 : at;
    postYT(fr, 'seekTo', [from, true]);
    postYT(fr, 'playVideo');
    loopClip(fr, token, from);
  });
}
export const HOVER_FOCUS_MS = 1200;
export const HOVER_CLOSE_MS = 250;
export const hv = { openTimer: null, closeTimer: null, tile: null, el: null, key: '', token: 0, lastEvt: 0, intent: intentTimer() };
export const finePointer = () => !!(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);


export function hoverMeta(it, d) {
  const parts = [];
  if (it.year) parts.push(it.year);
  if (d.cert) parts.push('<span class="cert-badge">' + esc(certLabel(d.cert)) + '</span>');
  if (it.type === 'tv' && d.seasons) parts.push(tn(d.seasons, '{n} saison', '{n} saisons'));
  else if (d.runtime) parts.push(d.runtime);
  if (d.genres && d.genres.length) parts.push(esc(d.genres.slice(0, 3).join(' · ')));
  return parts.join(' <span class="hc-dot">·</span> ');
}

export function closeHover() {
  clearTimeout(hv.openTimer);
  clearTimeout(hv.closeTimer);
  hv.intent.cancel();
  hv.openTimer = hv.closeTimer = null;
  hv.token++;
  if (hv.unfade) { hv.unfade(); hv.unfade = null; }
  if (hv.unguard) { hv.unguard(); hv.unguard = null; }
  if (hv.unplay) { hv.unplay(); hv.unplay = null; }
  if (hv.unloop) { hv.unloop(); hv.unloop = null; }
  if (hv.el) {
    const el = hv.el;
    hv.el = null;
    el.remove(); // retire aussi l'iframe : la vidéo s'arrête
  }
  hv.tile = null;
  hv.key = '';
}

/** Position de la tuile hors zoom de survol (transform) : le zoom ne doit pas faire croire que la page a bougé. */
export function layoutPos(tile) {
  const p = tile.offsetParent;
  if (!p) { const r = tile.getBoundingClientRect(); return { left: r.left, top: r.top }; }
  const pr = p.getBoundingClientRect();
  return { left: pr.left + tile.offsetLeft - p.scrollLeft, top: pr.top + tile.offsetTop - p.scrollTop };
}

export function placeHover(el, anchor) {
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 12));
  const top = Math.max(12, Math.min(r.top + r.height / 2 - h / 2, window.innerHeight - h - 12));
  el.style.left = left + 'px';
  el.style.top = top + 'px';
}

export function openHover(tile) {
  if (!tile.isConnected || !modal.hidden || !playerEl.hidden || state.ctxMenu || !trailersAllowed()) return;
  const key = tile.dataset.tile;
  const it = state.byKey.get(key);
  if (!it) return;
  closeHover();
  const token = hv.token;
  hv.tile = tile;
  hv.key = key;
  hv.anchor = layoutPos(tile);
  const anchor = tile.querySelector('.card-media, .up-media') || tile;
  const rect = anchor.getBoundingClientRect();
  const w = Math.round(Math.max(360, Math.min(620, rect.width * 1.9)));
  const el = document.createElement('div');
  el.id = 'hovercard';
  el.className = 'hc';
  el.style.width = w + 'px';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', tr('Aperçu : {name}', { name: it.name }));
  const src = it.backdrop || it.poster;
  const on = inLib(key);
  el.innerHTML =
    '<div class="hc-media">' + (src ? '<img src="' + esc(src) + '" alt="" decoding="async">' : '') + '<div class="hc-video"></div></div>' +
    '<div class="hc-body"><div class="hc-title"><span class="hc-name">' + esc(it.name) + '</span></div>' +
    '<ul class="rates hc-rates"></ul>' + (it.reason ? '<p class="hc-reason">' + esc(it.reason) + '</p>' : '') + '<p class="hc-meta">' + esc([it.year, it.type === 'tv' ? tr('Série') : tr('Film')].filter(Boolean).join(' · ')) + '</p>' +
    '<div class="hc-actions">' +
    '<button type="button" class="hc-btn hc-play" data-play data-tip="' + tr('Lecture') + '" aria-label="' + tr('Lecture') + '">' + ICON.play + '</button>' +
    '<button type="button" class="hc-btn' + (on ? ' is-on' : '') + '" data-hclib="' + esc(key) + '" aria-pressed="' + on + '" data-tip="' + (on ? tr('Dans ta bibliothèque') : tr('Ajouter à ma bibliothèque Laststream')) + '" aria-label="' + (on ? tr('Dans ta bibliothèque (retirer)') : tr('Ajouter à ma bibliothèque Laststream')) + '">' + (on ? ICON.check : ICON.list) + '</button>' +
    followBtn(key, 'hc-btn') +
    '<button type="button" class="hc-btn hc-sound" data-hcvid hidden data-tip="' + tr('Bande-annonce avec son') + '" aria-label="' + tr('Bande-annonce avec son') + '">' + ICON.sound + '</button>' +
    '<button type="button" class="hc-btn hc-more" data-open="' + esc(key) + '" data-tip="' + tr('Plus d’infos') + '" aria-label="' + tr('Plus d’infos') + '">' + ICON.chev + '</button></div></div>';
  document.body.appendChild(el);
  hv.el = el;
  placeHover(el, anchor);
  requestAnimationFrame(() => el.classList.add('is-on'));
  state.ficheName = it.name; // nom affiché dans le tiroir « Sources »

  getDetail(it, { ratings: true }).then((d) => {
    if (token !== hv.token || !hv.el || !d) return;
    const title = hv.el.querySelector('.hc-title');
    if (d.logo && title) title.innerHTML = '<img class="hc-logo logo-img" src="' + esc(d.logo) + '" alt="' + esc(it.name) + '" data-logo="' + esc(it.name) + '">';
    if (d.cinemaSince) { const pl = hv.el.querySelector('.hc-play'); if (pl) pl.remove(); }
    const rates = hv.el.querySelector('.hc-rates');
    const fb = it.vote ? Number(it.vote.replace(',', '.')) * 10 : 0;
    if (rates) { rates.innerHTML = compactRates(d.ratings, fb); if (!rates.innerHTML) rates.hidden = true; }
    const meta = hv.el.querySelector('.hc-meta');
    if (meta) meta.innerHTML = hoverMeta(it, d);
    if (d.trailer) {
      const sb = hv.el.querySelector('[data-hcvid]');
      if (sb) {
        sb.hidden = false;
        sb.dataset.vid = d.trailer;
        sb.dataset.vtitle = tr('Bande-annonce : {name}', { name: it.name });
        if (d.trailerVO) sb.dataset.vo = '1'; else delete sb.dataset.vo;
      }
      if (!REDUCE && !STILL && ambientOn()) {
        const vbox = hv.el.querySelector('.hc-video');
        vbox.innerHTML = '<iframe title="' + tr('Aperçu vidéo sans son') + '" tabindex="-1" allow="autoplay; encrypted-media" src="' + esc(clipSrc(d.trailer)) + '"></iframe>';
        const fr = vbox.querySelector('iframe');
        fr.addEventListener('load', () => {
          if (token !== hv.token) return;
          postYT(fr, 'mute');
          postYT(fr, 'playVideo');
          // Affichée seulement une fois la lecture lancée et les surimpressions YouTube (titre, boutons) disparues.
          hv.unplay = whenPlaying(fr, () => { if (token === hv.token) vbox.classList.add('is-on'); });
          // Les textes de la carte s'estompent pendant la lecture effective (voir playback.js).
          hv.unfade = textFade(hv.el, fr);
          loopClip(fr, token);
        }, { once: true });
        // Vidéo indisponible : candidate suivante ; plus aucune, l'aperçu et le bouton son disparaissent.
        hv.unguard = guardAmbient(fr, d, d.trailer, {
          srcFor: clipSrc,
          onSwap: (next) => {
            if (hv.unplay) { hv.unplay(); hv.unplay = null; }
            vbox.classList.remove('is-on');
            if (!sb) return;
            sb.dataset.vid = next.key;
            if (next.vo) sb.dataset.vo = '1'; else delete sb.dataset.vo;
          },
          onReload: () => {
            if (token !== hv.token) return;
            postYT(fr, 'mute');
            postYT(fr, 'playVideo');
            if (hv.unplay) hv.unplay();
            hv.unplay = whenPlaying(fr, () => { if (token === hv.token) vbox.classList.add('is-on'); });
          },
          onExhausted: () => {
            if (hv.unplay) { hv.unplay(); hv.unplay = null; }
            if (token !== hv.token) return;
            if (hv.unfade) { hv.unfade(); hv.unfade = null; }
            vbox.classList.remove('is-on');
            vbox.innerHTML = '';
            hideTrailerButtons(hv.el);
          },
        });
      }
    }
    placeHover(hv.el, anchor);
  });
}

export function hoverTileOf(target) {
  if (!(target instanceof Element)) return null;
  if (target.closest('.t-more, .t-remove')) return null; // ✕ et ••• : pas d'aperçu de la carte (ODY-177)
  const t = target.closest('[data-tile]');
  return t && t.dataset.tile && !t.closest('.ctxmenu') ? t : null;
}

export function scheduleHover(tile, ms) {
  clearTimeout(hv.openTimer);
  clearTimeout(hv.closeTimer);
  // Intention : TMDB et MDBList ne partent qu'après un survol stable (500 ms), avant même l'ouverture de la carte.
  hv.intent.arm(() => prefetchHover(tile));
  hv.openTimer = setTimeout(() => {
    hv.openTimer = null;
    if (state.dragRow && state.dragRow.moved) return;
    if (!tile.isConnected) return;
    if (tile.classList.contains('is-icon-hover')) { scheduleHover(tile, ms); return; } // souris sur ✕ / ••• : pas d'aperçu
    openHover(tile);
  }, ms);
}

/** Données de la carte de survol (détail TMDB et notes MDBList), demandées après l'intention ; la carte les réutilise. */
function prefetchHover(tile) {
  if (!tile.isConnected || (state.dragRow && state.dragRow.moved) || !modal.hidden || !playerEl.hidden || state.ctxMenu) return;
  const it = state.byKey.get(tile.dataset.tile);
  if (it) getDetail(it, { ratings: true }).catch(() => null);
}

// ✕ et ••• : la carte perd son survol (classe is-icon-hover : zoom, ▶, liseré) tant que la souris reste sur l'icône. Sans le
// zoom, l'icône se décale de quelques pixels et la souris peut se retrouver à côté : la zone de l'icône zoomée est gardée.
let iconHold = null;
function releaseIconHold() {
  if (iconHold) iconHold.card.classList.remove('is-icon-hover');
  iconHold = null;
}
export function trackIconHover(x, y, target) {
  const icon = target instanceof Element ? target.closest('.t-more, .t-remove') : null;
  const card = icon && icon.closest('.card');
  if (card) {
    if (!iconHold || iconHold.icon !== icon) {
      if (iconHold && iconHold.card !== card) releaseIconHold();
      iconHold = { card, icon, rect: icon.getBoundingClientRect() };
      card.classList.add('is-icon-hover');
    }
    return;
  }
  if (!iconHold) return;
  const r = iconHold.rect;
  if (!iconHold.card.isConnected || x < r.left || x > r.right || y < r.top || y > r.bottom) releaseIconHold();
}
document.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') trackIconHover(e.clientX, e.clientY, e.target); });
document.documentElement.addEventListener('mouseleave', releaseIconHold);

document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse' || !finePointer() || !(e.target instanceof Element)) return;
  if (e.target.closest('#hovercard')) {
    // La mise en page a changé sous l'aperçu (rangée insérée, image chargée) : il ne désigne plus la bonne tuile.
    if (hv.tile && hv.anchor) {
      const r = layoutPos(hv.tile);
      if (!hv.tile.isConnected || Math.abs(r.left - hv.anchor.left) + Math.abs(r.top - hv.anchor.top) > 6) { closeHover(); return; }
    }
    clearTimeout(hv.closeTimer);
    hv.closeTimer = null;
    return;
  }
  const tile = hoverTileOf(e.target);
  if (tile) {
    if (hv.el && hv.tile === tile) { clearTimeout(hv.closeTimer); hv.closeTimer = null; return; }
    if (hv.tile === tile && hv.openTimer) return;
    if (hv.el) closeHover();
    hv.tile = tile;
    scheduleHover(tile, HOVER_OPEN_MS);
    return;
  }
  clearTimeout(hv.openTimer);
  hv.openTimer = null;
  hv.intent.cancel();
  if (hv.el && !hv.closeTimer) hv.closeTimer = setTimeout(closeHover, HOVER_CLOSE_MS);
  if (!hv.el) hv.tile = null;
});
document.documentElement.addEventListener('mouseleave', () => {
  clearTimeout(hv.openTimer);
  hv.intent.cancel();
  if (hv.el) { clearTimeout(hv.closeTimer); hv.closeTimer = setTimeout(closeHover, HOVER_CLOSE_MS); }
});
document.addEventListener('pointerdown', (e) => {
  if (e.target instanceof Element && e.target.closest('#hovercard')) return;
  if (hv.el || hv.openTimer) closeHover();
});
window.addEventListener('scroll', () => { releaseIconHold(); if (hv.el || hv.openTimer) closeHover(); }, { passive: true });
document.addEventListener('focusin', (e) => {
  if (!finePointer()) return;
  const tile = hoverTileOf(e.target);
  if (!tile || !tile.matches(':focus-visible')) return;
  if (hv.el && hv.tile === tile) return;
  closeHover();
  hv.tile = tile;
  scheduleHover(tile, HOVER_FOCUS_MS);
});
document.addEventListener('focusout', (e) => {
  if (hoverTileOf(e.target) && !(e.relatedTarget instanceof Element && e.relatedTarget.closest('#hovercard'))) closeHover();
});
// Clic sur la carte agrandie (hors boutons) : même effet qu'un clic sur la tuile — reprendre la lecture pour une
// carte « Reprendre », sinon ouvrir la fiche.
document.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return;
  const card = e.target.closest('#hovercard');
  if (!card || e.target.closest('button, a, input, select, [role="button"]')) return;
  const tile = hv.tile;
  closeHover();
  if (tile && tile.isConnected) tile.click();
});

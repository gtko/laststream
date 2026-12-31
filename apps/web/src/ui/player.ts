import { DEMO_BLOCKED_MSG, isDemo } from '../data/demo';
import { tvHlsUrl } from '../data/lt';
import { toast } from './dom';
import { getBoxReach } from '../data/tvBox';
import { LI } from '../player/icons';
import { stopPreview } from './preview';
import { exitExternalFullscreen, externalControls, externalKind, externalSample, startExternal, stopExternal } from './tvExternal';
import { bannerEl, ensureEpg, epgKey, fmtHM, getFavs, logoHTML, nowNext, perrEl, playableChannels, playerEl, setChannelDown, statusEl, toggleFav, tv, videoEl } from './tv';
import { focusTracks, mountChannelsPanel, renderTracksPanel, tracksKey } from './tvPanels';
import { pillView, reasonOfExternal, reasonOfHls, reduceTvStatus, renderTvStatus, statusView } from './tvStatus';
import {
  IdleUi, UI_IDLE_MS, hlsAudioOptions, hlsLevelOptions, hlsSubtitleOptions, hlsTech, htmlAudioList, htmlAudioOptions,
  htmlTextList, htmlTextOptions, infoModel, liveBadge, tvKeyAction,
} from './tvControls';
import { esc, store } from './util';
import { pushLayer } from './backStack';
import { focusPlayerMain, isTvUi, isVolumeEditing, playerRemoteKey, setVolumeEditing } from './tvPlayerRemote';
import { t as tr } from '../i18n';
import type { Json } from '../data/lt';

export function loadHls() {
  if (!tv.hlsPromise) {
    tv.hlsPromise = import('hls.js').then((m) => m.default);
    tv.hlsPromise.catch(() => { tv.hlsPromise = null; });
  }
  return tv.hlsPromise;
}

export const curChannel = () => (tv.play ? tv.play.list[tv.play.idx] : null);

const stroke = (d: string, w = 2) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + w + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
const CC_ICON = stroke('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 10.5a2 2 0 1 0 0 3M16 10.5a2 2 0 1 0 0 3"/>');
const ICON = { play: LI.play, pause: LI.pause, vol: LI.vol, mute: LI.mute, full: LI.full, fullExit: LI.fullExit };

const $ = (sel: string) => playerEl.querySelector<HTMLElement>(sel);
const infoEl = $('#player-info')!;
const panelEl = $('#player-panel')!;
const chnameEl = $('#player-chname')!;
const liveEl = $('#player-live')!;

const idle = new IdleUi(UI_IDLE_MS);
let idleTimer = 0;
let panel: string | null = null;

const setIcon = (sel: string, svg: string) => { const b = $(sel); if (b && b.innerHTML !== svg) b.innerHTML = svg; }; // eslint-disable-line laststream/no-html-sink
const setHidden = (sel: string, hidden: boolean) => { const b = $(sel); if (b) b.hidden = !!hidden; };
const setAttr = (sel: string, name: string, value: string) => { const b = $(sel); if (b) b.setAttribute(name, value); };
const ignore = (r: Json) => { if (r && typeof r.catch === 'function') r.catch(() => {}); };

function mountIcons() {
  setIcon('[data-pprev]', stroke('<path d="M6 15l6-6 6 6"/>', 2.4));
  setIcon('[data-pnext]', stroke('<path d="M6 9l6 6 6-6"/>', 2.4));
  setIcon('[data-ptrack="audio"]', LI.tracks);
  setIcon('[data-ptrack="sub"]', CC_ICON);
  setIcon('[data-ptrack="quality"]', LI.gear);
  setIcon('[data-ppip]', LI.pip);
  setIcon('[data-plist]', LI.list);
}
mountIcons();

function ctl(): Json {
  const ext = externalControls();
  if (ext) return ext;
  const h = () => tv.hls;
  return {
    kind: 'web',
    paused: () => videoEl.paused,
    togglePause() { if (videoEl.paused) ignore(videoEl.play()); else videoEl.pause(); },
    canVolume: true,
    muted: () => videoEl.muted,
    setMuted(m: boolean) { videoEl.muted = !!m; },
    volume: () => videoEl.volume,
    setVolume(v: number) { videoEl.volume = Math.min(1, Math.max(0, v)); if (videoEl.volume > 0) videoEl.muted = false; },
    canFullscreen: !!document.fullscreenEnabled && typeof playerEl.requestFullscreen === 'function',
    fullscreen: () => document.fullscreenElement === playerEl,
    setFullscreen(on: boolean) {
      if (on) ignore(playerEl.requestFullscreen());
      else if (document.fullscreenElement) ignore(document.exitFullscreen());
    },
    canPip: !!document.pictureInPictureEnabled && typeof videoEl.requestPictureInPicture === 'function',
    pip: () => document.pictureInPictureElement === videoEl,
    setPip(on: boolean) { ignore(on ? videoEl.requestPictureInPicture() : document.exitPictureInPicture()); },
    audio: () => (h() ? hlsAudioOptions(h()) : htmlAudioOptions((videoEl as Json).audioTracks)),
    setAudio(id: string) {
      if (h()) { h().audioTrack = Number(id); return; }
      htmlAudioList((videoEl as Json).audioTracks).forEach((t, i) => { t.enabled = i === Number(id); });
    },
    subs: () => (h() ? hlsSubtitleOptions(h()) : htmlTextOptions(videoEl.textTracks)),
    setSub(id: string) {
      const n = Number(id);
      if (h()) { h().subtitleTrack = n; h().subtitleDisplay = n >= 0; return; }
      htmlTextList(videoEl.textTracks).forEach((t, i) => { t.mode = i === n ? 'showing' : 'disabled'; });
    },
    levels: () => (h() ? hlsLevelOptions(h()) : []),
    setLevel(id: string) { if (h()) h().currentLevel = Number(id); },
    tech() {
      const t: Json = h() ? hlsTech(h()) : {};
      if (videoEl.videoWidth) { t.width = videoEl.videoWidth; t.height = videoEl.videoHeight; }
      return t;
    },
  };
}

function leaveFullscreen() {
  exitExternalFullscreen();
  if (document.fullscreenElement) ignore(document.exitFullscreen());
}

export function destroyStream() {
  clearTimeout(tv.stallTimer);
  clearInterval(tv.watchTimer);
  stopExternal();
  if (tv.hls) { try { tv.hls.destroy(); } catch (_) {} tv.hls = null; }
  videoEl.removeAttribute('src');
  try { videoEl.load(); } catch (_) {}
}

const locked = () => tv.info || !!panel || !perrEl.hidden || ctl().paused();

function setIdleClass() {
  idle.lock(locked());
  playerEl.classList.toggle('is-idle', !idle.visible(Date.now()));
}

function armIdle() {
  setIdleClass();
  const at = idle.deadline();
  if (idleTimer || at == null || at <= Date.now()) return;
  idleTimer = window.setTimeout(() => { idleTimer = 0; armIdle(); }, at - Date.now() + 1);
}

export function wakeUi() {
  idle.wake(Date.now());
  armIdle();
}

function setHtml(el: HTMLElement, html: string) {
  if (el.dataset.html === html) return;
  el.dataset.html = html;
  el.innerHTML = html; // eslint-disable-line laststream/no-html-sink
}

export function updateBanner() {
  const c = curChannel();
  if (!c) return;
  const now = Math.floor(Date.now() / 1000);
  const nn = nowNext(c, now);
  const pct = nn.cur ? Math.max(0, Math.min(100, Math.round(((now - nn.cur.start) / (nn.cur.stop - nn.cur.start)) * 100))) : 0;
  setHtml(bannerEl, logoHTML(c, 'pb-logo') + '<span class="pb-text">' +
    (nn.cur ? '<span class="pb-now">' + tr('<strong>En cours</strong> {title} · {start} – {stop}', { title: esc(nn.cur.title), start: fmtHM(nn.cur.start), stop: fmtHM(nn.cur.stop) }) + '</span><span class="progress pb-prog" aria-hidden="true"><span style="width:' + pct + '%"></span></span>' : '<span class="pb-now">' + tr('Programme non communiqué') + '</span>') +
    (nn.next ? '<span class="pb-next">' + tr('Ensuite : {title} · {start}', { title: esc(nn.next.title), start: fmtHM(nn.next.start) }) + '</span>' : '') + '</span>');
}

function setStatus(ev: Json) {
  tv.status = reduceTvStatus(tv.status, ev);
  renderTvStatus(statusEl, pillView(tv.status));
  refreshBar();
}

function recovered() {
  const ch = curChannel();
  if (ch && ch.id && tv.failed.has(ch.id)) setChannelDown(ch.id, false);
}

function playbackSample() {
  if (externalKind()) return externalSample() || { time: 0, hasVideo: false, paused: true };
  return { time: videoEl.currentTime || 0, hasVideo: videoEl.videoWidth > 0, paused: videoEl.paused };
}

function watchStatus() {
  clearInterval(tv.statusTimer);
  tv.statusTimer = window.setInterval(() => {
    if (playerEl.hidden) return;
    setStatus(Object.assign({ type: 'sample', now: Date.now() }, playbackSample()));
    if (tv.status.phase === 'live') recovered();
    updateBanner();
    if (tv.info) renderInfo();
    if (panel === 'tracks') renderPanel();
  }, 1000);
}

export function playFail(token: number, reason?: string, c?: Json) {
  if (token !== tv.playToken) return;
  clearTimeout(tv.stallTimer);
  const ch = c || curChannel();
  if (ch && ch.id) setChannelDown(ch.id, true);
  setStatus({ type: 'fail', reason });
  const why = statusView(tv.status).reason;
  const r = perrEl.querySelector('.player-reason');
  if (r) r.textContent = why;
  perrEl.hidden = false;
  const b = perrEl.querySelector<HTMLElement>('[data-pnext]');
  if (b) b.focus();
  wakeUi();
}

const sourcesOf = (c: Json): Json[] => {
  const app = !!externalKind();
  const b = c.box;
  const boxReady = !!b && (app ? !(b.local && getBoxReach(b.list) === false) : /^https:\/\//i.test(b.url) && !b.local);
  const boxSrc = boxReady ? [{ url: b.url, sig: null, direct: true }] : [];
  const own = c.boxOnly ? [] : [{ url: c.url, sig: c.sig, direct: c.direct }].concat(c.alternatives || []);
  const all = boxSrc.concat(own);
  if (app) return all;
  const usable = all.filter((s) => s.sig || s.direct !== false);
  return usable.length ? usable : all;
};
const isDirectFile = (u: string) => /\.(mp4|webm|mkv|ts)(\?|$)/i.test(u);

export function startStream() {
  const c = curChannel();
  if (!c) return;
  const token = ++tv.playToken;
  tv.attempt = 0;
  store('ls_tv_last', { id: c.id, name: c.name, logo: c.logo, group: c.group, cat: c.cat, source: c.source, fast: c.fast, url: c.url, epgId: c.epgId, flaky: !!c.flaky, sig: c.sig, alternatives: c.alternatives || [], box: c.box, boxOnly: !!c.boxOnly, num: c.num });
  updateBanner();
  wakeUi();
  if (tv.info) renderInfo();
  ensureEpg([c]).then(() => { if (token === tv.playToken) { updateBanner(); } });
  watchStatus();
  tryStream(c, token);
}

export function failover(c: Json, token: number, reason?: string) {
  if (token !== tv.playToken) return;
  clearTimeout(tv.stallTimer);
  if (tv.attempt + 1 < sourcesOf(c).length) {
    tv.attempt += 1;
    tryStream(c, token);
    return;
  }
  playFail(token, reason, c);
}

function watchLive(fail: (r: string) => void, restart: () => void) {
  clearInterval(tv.watchTimer);
  let last = -1;
  let strikes = 0;
  tv.watchTimer = window.setInterval(() => {
    if (videoEl.paused || videoEl.ended || videoEl.seeking) { strikes = 0; return; }
    if (videoEl.currentTime === last) strikes += 1; else { strikes = 0; last = videoEl.currentTime; }
    if (strikes === 2) restart();
    else if (strikes >= 4) { clearInterval(tv.watchTimer); fail('network'); }
  }, 8000);
}

function tryStream(c: Json, token: number) {
  destroyStream();
  perrEl.hidden = true;
  setStatus({ type: 'connect' });
  const idx = tv.attempt;
  const cur = sourcesOf(c)[idx];
  const fail = (r: Json) => failover(c, token, typeof r === 'string' ? r : reasonOfExternal(r));
  if (!cur) { fail('box'); return; }
  const web = !externalKind();
  videoEl.onplaying = () => { clearTimeout(tv.stallTimer); perrEl.hidden = true; };
  videoEl.onerror = () => {
    const code = videoEl.error ? videoEl.error.code : 0;
    fail(code === 2 ? 'network' : code === 3 || code === 4 ? 'format' : 'read');
  };
  tv.stallTimer = window.setTimeout(() => fail('network'), 20000);
  const proxied = cur.sig ? tvHlsUrl(cur) : cur.url;
  const native = (src: string) => {
    videoEl.src = src;
    videoEl.play().catch(() => {});
    watchLive(fail, () => { const t = videoEl.src; videoEl.src = t; videoEl.load(); videoEl.play().catch(() => {}); });
  };
  const kind = externalKind();
  const external = kind ? proxied : '';
  const viaPage = () => {
    if (token !== tv.playToken || tv.attempt !== idx) return;
    pageStream();
  };
  const pageStream = () => {
  if (isDirectFile(cur.url)) {
    videoEl.src = cur.url;
    videoEl.play().catch(() => {});
  } else {
    loadHls().then((H: Json) => {
      if (token !== tv.playToken || tv.attempt !== idx) return;
      if (H && H.isSupported()) {
        const h = new H({
          lowLatencyMode: false,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 10,
          manifestLoadingMaxRetry: 4,
          levelLoadingMaxRetry: 6,
          fragLoadingMaxRetry: 6,
          maxBufferLength: 20,
          backBufferLength: 20,
        });
        tv.hls = h;
        let net = 0;
        let media = 0;
        h.on(H.Events.FRAG_LOADED, () => { net = 0; media = 0; });
        h.on(H.Events.ERROR, (_e: unknown, d: Json) => {
          if (!d || !d.fatal) return;
          if (d.type === H.ErrorTypes.NETWORK_ERROR && net++ < 3) h.startLoad();
          else if (d.type === H.ErrorTypes.MEDIA_ERROR && media++ < 2) h.recoverMediaError();
          else fail(reasonOfHls(d, H.ErrorTypes, web));
        });
        h.on(H.Events.MANIFEST_PARSED, () => { videoEl.play().catch(() => {}); });
        h.loadSource(proxied);
        h.attachMedia(videoEl);
        watchLive(fail, () => { try { h.startLoad(); } catch (_) {} });
      } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
        native(proxied);
      } else {
        fail('format');
      }
    }).catch(() => {
      if (token === tv.playToken && videoEl.canPlayType('application/vnd.apple.mpegurl')) native(proxied);
      else fail('network');
    });
  }
  };
  if (!external) { pageStream(); return; }
  startExternal(kind, external, { title: c.name, container: playerEl, onError: fail, onClosed: () => closePlayer() }).then((ok: boolean) => {
    if (token !== tv.playToken || tv.attempt !== idx) { if (playerEl.hidden) stopExternal(); return; }
    if (ok) clearTimeout(tv.stallTimer); else viaPage();
  }).catch(() => viaPage());
}

export function toggleInfo(on?: boolean) {
  tv.info = on == null ? !tv.info : !!on;
  if (tv.info) dropPanel();
  infoEl.hidden = !tv.info;
  setAttr('[data-pinfo]', 'aria-pressed', String(tv.info));
  if (tv.info) renderInfo();
  wakeUi();
}

function renderInfo() {
  const c = curChannel();
  if (!c || !tv.info) return;
  const m = infoModel(c, tv.epg.get(epgKey(c)) || [], Math.floor(Date.now() / 1000), ctl().tech());
  const logo = logoHTML(c, 'pi-logo');
  const now = m.now
    ? '<div class="pi-now"><p class="pi-k">' + tr('En cours · {start} – {stop} · {left} min restantes', { start: fmtHM(m.now.start), stop: fmtHM(m.now.stop), left: m.now.left }) + '</p>' +
      '<h3 class="pi-title">' + esc(m.now.title) + '</h3>' +
      '<span class="progress" aria-hidden="true"><span style="width:' + m.now.pct + '%"></span></span>' +
      (m.now.desc ? '<p class="pi-desc">' + esc(m.now.desc) + '</p>' : '') + '</div>'
    : '<div class="pi-now"><p class="pi-k">' + tr('Programme') + '</p><p class="pi-title">' + tr('Programme non communiqué') + '</p></div>';
  const next = m.next.length
    ? '<div class="pi-next"><p class="pi-k">' + tr('Ensuite') + '</p><ol>' + m.next.map((p) => '<li><span class="pi-h">' + fmtHM(p.start) + '</span><span>' + esc(p.title) + '</span></li>').join('') + '</ol></div>'
    : '';
  const tech = m.tech.length
    ? '<dl class="pi-tech">' + m.tech.map(([k, v]) => '<div><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>').join('') + '</dl>'
    : '';
  setHtml(infoEl, '<div class="pi-head">' + logo + '<div><p class="pi-num">' + (m.number ? tr('Chaîne {number}', { number: esc(m.number) }) : tr('Chaîne')) + '</p>' +
    '<h2 class="pi-name">' + esc(m.name) + '</h2></div><button type="button" class="lp-btn" data-pinfo-close aria-label="' + tr('Fermer les infos') + '">' + LI.close + '</button></div>' +
    now + next + tech);
}

let chanPanel: Json = null;
let panelCol = 'audio';
let panelOpener: HTMLElement | null = null;

function chanSource() {
  const cur: Json[] = tv.play ? tv.play.list : [];
  const all = playableChannels();
  const ids = new Set(all.map((c) => c.id));
  return all.concat(cur.filter((c) => !ids.has(c.id)));
}

function renderPanel() {
  if (panel !== 'tracks') return;
  const c = ctl();
  panelEl.className = 'player-panel pn-tracks';
  panelEl.setAttribute('aria-label', tr('Audio et sous-titres'));
  renderTracksPanel(panelEl, { audio: c.audio(), subs: c.subs(), levels: c.levels(), channelName: (curChannel() || {}).name || '' });
}

function dropPanel() {
  panel = null;
  if (chanPanel) { chanPanel.dispose(); chanPanel = null; }
  panelEl.hidden = true;
  panelEl.innerHTML = '';
  panelEl.dataset.html = '';
  playerEl.classList.remove('has-panel');
}

function openPanel(name: string) {
  const kind = name === 'list' ? 'list' : 'tracks';
  const col = name === 'list' ? '' : name === 'sub' ? 'sub' : name === 'quality' ? 'quality' : 'audio';
  if (panel === kind && (kind === 'list' || panelCol === col)) { closePanel(); return; }
  const reopen = panel === kind;
  if (!reopen) {
    dropPanel();
    panelOpener = document.activeElement instanceof HTMLElement && playerEl.contains(document.activeElement) ? document.activeElement : null;
  }
  panel = kind;
  panelCol = col;
  tv.info = false;
  infoEl.hidden = true;
  setAttr('[data-pinfo]', 'aria-pressed', 'false');
  panelEl.hidden = false;
  playerEl.classList.add('has-panel');
  if (kind === 'tracks') {
    renderPanel();
    focusTracks(panelEl, col);
  } else {
    panelEl.className = 'player-panel pn-chan';
    panelEl.setAttribute('aria-label', tr('Chaînes'));
    chanPanel = mountChannelsPanel(panelEl, {
      channels: chanSource,
      currentId: () => (curChannel() || {}).id,
      favs: getFavs,
      toggleFav,
      logoHTML,
      nowNext,
      ensureEpg,
      onPick: pickChannel,
    });
    chanPanel.focusCurrent();
  }
  refreshBar();
  wakeUi();
}

function closePanel() {
  const back = panelOpener;
  panelOpener = null;
  dropPanel();
  if (back && back.isConnected && !back.hidden) back.focus({ preventScroll: true });
  refreshBar();
  wakeUi();
}

function pickChannel(c: Json) {
  if (!tv.play) return;
  let idx = tv.play.list.findIndex((x: Json) => x.id === c.id);
  if (idx < 0) {
    tv.play.list = chanSource();
    idx = tv.play.list.findIndex((x: Json) => x.id === c.id);
  }
  panelOpener = null;
  dropPanel();
  if (idx >= 0) { tv.play.idx = idx; startStream(); }
  const cb = playerEl.querySelector<HTMLElement>('[data-plist]');
  if (cb && !cb.hidden) cb.focus({ preventScroll: true });
  refreshBar();
  wakeUi();
}

function pickItem(b: HTMLElement) {
  const kind = b.dataset.pitem;
  const id = b.dataset.pid;
  const c = ctl();
  if (kind === 'audio') c.setAudio(id);
  else if (kind === 'sub') c.setSub(id);
  else if (kind === 'quality') c.setLevel(id);
  renderPanel();
  refreshBar();
}

function refreshBar() {
  if (playerEl.hidden) return;
  const c = ctl();
  const paused = c.paused();
  setIcon('[data-pplay]', paused ? ICON.play : ICON.pause);
  setAttr('[data-pplay]', 'aria-label', paused ? tr('Lecture') : tr('Pause'));

  const muted = c.muted() || c.volume() === 0;
  setHidden('.lp-vol', !c.canVolume);
  setIcon('[data-pmute]', muted ? ICON.mute : ICON.vol);
  setAttr('[data-pmute]', 'aria-label', muted ? tr('Activer le son') : tr('Couper le son'));
  const slider = $('[data-pvol]') as HTMLInputElement | null;
  if (slider && document.activeElement !== slider) slider.value = String(Math.round(c.volume() * 100));

  setHidden('[data-ptrack="audio"]', c.audio().length < 2);
  setHidden('[data-ptrack="sub"]', c.subs().length < 1);
  setHidden('[data-ptrack="quality"]', c.levels().length < 2);
  setHidden('[data-ppip]', !c.canPip);
  setAttr('[data-ppip]', 'aria-pressed', String(!!c.pip()));
  setHidden('[data-pfull]', !c.canFullscreen);
  const fs = c.fullscreen();
  setIcon('[data-pfull]', fs ? ICON.fullExit : ICON.full);
  setAttr('[data-pfull]', 'aria-label', fs ? tr('Quitter le plein écran') : tr('Plein écran'));

  const ch = curChannel();
  chnameEl.textContent = ch ? ch.name : '';
  liveEl.hidden = !liveBadge(tv.status, paused);
  armIdle();
}

function togglePause() {
  ctl().togglePause();
  refreshBar();
}

function toggleMute() {
  const c = ctl();
  if (!c.canVolume) return;
  c.setMuted(!c.muted());
  refreshBar();
}

function toggleFullscreen() {
  const c = ctl();
  if (c.canFullscreen) c.setFullscreen(!c.fullscreen());
  refreshBar();
}

function togglePip() {
  const c = ctl();
  if (c.canPip) c.setPip(!c.pip());
  refreshBar();
}

let releaseBack: (() => void) | null = null;

export function openPlayer(c: Json, list?: Json[] | null, opener?: Element | null) {
  if (isDemo()) { toast(DEMO_BLOCKED_MSG); return; }
  const l = list && list.some((x) => x.id === c.id) ? list : [c];
  tv.play = { list: l, idx: l.findIndex((x) => x.id === c.id) };
  tv.opener = opener || document.activeElement;
  stopPreview();
  tv.info = false;
  dropPanel();
  infoEl.hidden = true;
  if (playerEl.hidden) releaseBack = pushLayer(() => closePlayer());
  playerEl.hidden = false;
  document.body.classList.add('modal-open');
  startStream();
  if (isTvUi()) focusPlayerMain(playerEl);
  else {
    const cb = playerEl.querySelector<HTMLElement>('[data-pclose]');
    if (cb) cb.focus({ preventScroll: true });
  }
}

export function closePlayer(silent?: boolean) {
  if (playerEl.hidden) return;
  if (releaseBack) { releaseBack(); releaseBack = null; }
  leaveFullscreen();
  tv.playToken++;
  destroyStream();
  clearInterval(tv.statusTimer);
  clearTimeout(idleTimer);
  idleTimer = 0;
  tv.info = false;
  dropPanel();
  panelOpener = null;
  infoEl.hidden = true;
  playerEl.hidden = true;
  playerEl.classList.remove('is-idle');
  setStatus({ type: 'stop' });
  perrEl.hidden = true;
  document.body.classList.remove('modal-open');
  const t = tv.opener;
  tv.opener = null;
  if (!silent && t && t.isConnected && t.focus) t.focus({ preventScroll: true });
}

export function zap(delta: number) {
  if (!tv.play) return;
  const n = tv.play.list.length;
  tv.play.idx = (tv.play.idx + delta + n) % n;
  startStream();
}

export function playerKey(e: KeyboardEvent) {
  if (playerEl.hidden) return false;
  const act = tvKeyAction(e.key);
  const wasHidden = !!playerEl?.classList.contains('is-idle');
  wakeUi();
  if (panel && e.target instanceof Element && panelEl.contains(e.target)) {
    const r = panel === 'list' ? (chanPanel ? chanPanel.key(e) : null) : (tracksKey(panelEl, e) ? true : (e.key === 'Enter' || e.key === ' ' ? false : null));
    if (r !== null && r !== undefined) return r;
  }
  const r = isTvUi() ? playerRemoteKey(playerEl, e, wasHidden, zap) : null;
  if (r !== null) return r;
  if (!act) return false;
  if (act === 'escape') {
    if (panel) closePanel();
    else if (tv.info) toggleInfo(false);
    else if (ctl().fullscreen()) toggleFullscreen();
    else closePlayer();
    return true;
  }
  if (act === 'prev') zap(-1);
  else if (act === 'next') zap(1);
  else if (act === 'info') toggleInfo();
  else if (act === 'toggle') togglePause();
  else if (act === 'mute') toggleMute();
  else if (act === 'fullscreen') toggleFullscreen();
  return true;
}

const CLICKS: [string, (b: HTMLElement) => void][] = [
  ['[data-pclose]', () => closePlayer()],
  ['[data-pnext]', () => zap(1)],
  ['[data-pprev]', () => zap(-1)],
  ['[data-pinfo]', () => toggleInfo()],
  ['[data-pinfo-close]', () => toggleInfo(false)],
  ['[data-pplay]', () => togglePause()],
  ['[data-pmute]', () => toggleMute()],
  ['[data-pfull]', () => toggleFullscreen()],
  ['[data-ppip]', () => togglePip()],
  ['[data-ptrack]', (b) => openPanel(b.dataset.ptrack as string)],
  ['[data-plist]', () => openPanel('list')],
  ['[data-pclose-panel]', () => closePanel()],
  ['[data-pitem]', (b) => pickItem(b)],
];

playerEl.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return;
  for (const [sel, run] of CLICKS) {
    const b = e.target.closest<HTMLElement>(sel);
    if (!b) continue;
    e.preventDefault();
    wakeUi();
    run(b);
    return;
  }
});
playerEl.addEventListener('input', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || !t.matches('[data-pvol]')) return;
  wakeUi();
  ctl().setVolume(Number(t.value) / 100);
});
playerEl.addEventListener('pointerdown', (e) => {
  if (panel && e.target instanceof Element && !e.target.closest('#player-panel, [data-ptrack], [data-plist], [data-pinfo]')) closePanel();
});
playerEl.addEventListener('pointermove', () => wakeUi());
playerEl.addEventListener('pointerdown', () => wakeUi());
playerEl.addEventListener('focusin', () => wakeUi());
playerEl.addEventListener('focusout', (e) => { if (e.target instanceof HTMLInputElement && isVolumeEditing(e.target)) setVolumeEditing(e.target, false); });
document.addEventListener('fullscreenchange', () => refreshBar());

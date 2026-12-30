import { userStore } from '../data/userStore';
import { getAddonProgress } from '../data/addonUserStore';
import { IMG } from '../ui/constants';
import { partyBridge } from '../party/bridge';
import { addonProgressKey } from './addonRequest';
import { castStartPosition, castTarget, castingLabel, createCastProgress } from './castLogic';
import { isOfflineView } from './offlinePlay';
import { isWatched } from './progress';
import { serverBase } from './server';
import { S, headingFor } from './sessionState';
import { markWatched, refreshUI, saveProgress, syncTicks } from './sessionTick';
import { t as tr } from '../i18n';
import type { RemoteState } from './castLogic';
import type { PlayerSession, PlayerUI } from './sessionTypes';

type CastModule = typeof import('./cast');
type EndMode = 'here' | 'pause' | 'close';
const ui = (): PlayerUI => S.ui as PlayerUI;

let devices = false;
let watching = false;
let castMod: CastModule | null = null;
const loadCast = () => import('./cast').then((m) => { castMod = m; return m; });

const castUsable = (p: PlayerSession | null): boolean => devices && !!p && !!p.view && !!p.engine && p.engine.kind === 'html' && !!p.mediaUrl;

export function castSourceChanged(p: PlayerSession): void {
  if (p.casting) endCasting(p, 'pause');
  ui().setCastAvailable(castUsable(p));
  if (watching) return;
  watching = true;
  loadCast().then((m) => m.watchCastAvailability((ok) => {
    devices = ok;
    if (S.ui && S.P) S.ui.setCastAvailable(castUsable(S.P));
  })).catch(() => { watching = false; });
}

function savedProgress(p: PlayerSession): { position: number; duration: number } | null {
  if (p.addon) {
    const a = getAddonProgress(addonProgressKey(p.addon));
    const same = !a || !a.episode || (a.episode.season === p.cur.season && a.episode.episode === p.cur.episode);
    return a && same ? { position: a.t, duration: a.d } : null;
  }
  return userStore.getProgress(p.req.key, p.cur.season ?? undefined, p.cur.episode ?? undefined);
}

async function startCasting(): Promise<void> {
  const p = S.P;
  if (!p || !p.view || !p.engine || p.casting || p.castStarting) return;
  if (partyBridge.isActive()) { ui().toast(tr('Chromecast indisponible pendant un salon'), 4000); return; }
  const target = castTarget({ url: p.mediaUrl, proxied: p.mediaProxied === true, offline: isOfflineView(p.view), serverBase: serverBase() });
  if (!target.ok) { ui().toast(target.reason, 6000); return; }
  const wasPlaying = !p.engine.state().paused;
  try { p.engine.pause(); } catch (_) {}
  const st = p.engine.state();
  const startAt = castStartPosition(st.time, savedProgress(p), st.duration);
  const [title, sub] = headingFor(p);
  p.castStarting = true;
  let device;
  try {
    const m = await loadCast();
    device = await m.startCast({
      url: target.url, contentType: target.contentType, startAt, title, subtitle: sub,
      poster: p.meta.poster ? IMG('w342', p.meta.poster) : p.meta.backdrop ? IMG('w780', p.meta.backdrop) : '',
    });
  } catch (e) {
    if (S.P === p && wasPlaying) { try { p.engine.play(); } catch (_) {} }
    const code = (e as { code?: string } | null)?.code;
    if (code !== 'cancel' && S.P === p) ui().toast(tr('Envoi vers le Chromecast impossible') + (code === 'load_failed' ? ' ' + tr(': le téléviseur ne lit pas cette source.') : '.'), 6000);
    return;
  } finally {
    p.castStarting = false;
  }
  const cm = castMod as CastModule;
  if (S.P !== p) { cm.stopCast(); return; }
  saveProgress(true);
  const progress = createCastProgress((time, duration) => { if (S.P === p) saveProgress(true, { time, duration }); });
  p.casting = { device, progress, startAt, unfollow: () => undefined };
  showCasting(p);
  if (target.warn) ui().toast(target.warn, 6000);
  const c = p.casting;
  const off = await cm.followRemote((rs) => onRemote(p, rs), (finished) => onRemoteEnd(p, finished));
  if (p.casting === c) c.unfollow = off; else off();
}

function onRemote(p: PlayerSession, rs: RemoteState): void {
  if (S.P !== p || !p.casting) return;
  p.casting.progress.update(rs);
  if (!p.watchedMarked && isWatched(rs.time, rs.duration)) markWatched();
  showCasting(p);
}

function onRemoteEnd(p: PlayerSession, finished: boolean): void {
  if (S.P !== p || !p.casting) return;
  const device = p.casting.device;
  endCasting(p, 'pause');
  ui().toast(finished ? tr('Lecture terminée sur') + ' ' + (device || tr('le Chromecast')) : tr('Chromecast déconnecté : lecture en pause ici'), 5000);
}

function showCasting(p: PlayerSession): void {
  const c = p.casting as NonNullable<PlayerSession['casting']>;
  const last = c.progress.last();
  ui().setCasting({
    label: castingLabel(c.device), time: last ? last.time : c.startAt, duration: last ? last.duration : 0, paused: !!(last && last.paused),
    backdrop: p.meta.backdrop ? IMG('w1280', p.meta.backdrop) : '',
  });
}

export function endCasting(p: PlayerSession | null, mode: EndMode): void {
  const c = p && p.casting;
  if (!c) return;
  c.unfollow();
  c.progress.flush();
  const last = c.progress.last();
  (p as PlayerSession).casting = null;
  if (castMod) castMod.stopCast();
  if (S.ui) S.ui.setCasting(null);
  if (mode === 'close' || !p || !p.engine || S.P !== p) return;
  const at = last && last.time > 1 ? last.time : c.startAt;
  try {
    p.engine.seek(at);
    if (p.watch) p.watch.reset(Date.now());
    if (mode === 'here') p.engine.play();
  } catch (_) {}
  refreshUI();
  syncTicks();
}

export const isCasting = () => !!(S.P && S.P.casting);

export function castTogglePlay() {
  if (castMod) castMod.remoteTogglePlay();
}

export function castSeekBy(d: number): void {
  const last = S.P && S.P.casting ? S.P.casting.progress.last() : null;
  if (!last || !castMod) return;
  castMod.remoteSeek(Math.min(last.duration || Infinity, Math.max(0, last.time + d)));
  ui().toast((d > 0 ? '+' : '−') + Math.abs(d) + ' s', 900);
}

export function castAction(act: string): void {
  if (!S.P) return;
  if (act === 'cast') { if (S.P.casting) endCasting(S.P, 'here'); else void startCasting(); return; }
  if (!S.P.casting) return;
  if (act === 'cast-toggle') castTogglePlay();
  else if (act === 'cast-here') endCasting(S.P, 'here');
}

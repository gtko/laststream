import { S } from './sessionState';
import { stopWebAudio } from './sessionPlay';
import { currentPlayer, detectPlatform, iosNeedsExternal, isExternalChoice, launch, planLaunch, playerOptions } from './external';
import { getPreferredExternal } from '../data/prefs';
import { avUsable } from './avSupport';
import { mark } from '../ui/watched';
import { isOfflineView } from './offlinePlay';
import { webCompatContext } from '../sources/load';
import { webCompatOf } from '../sources/webCompat';
import { formatClock } from './progress';
import { beginExternalWatch, dropExternalWatch, dropPendingExternalWatch, externalDuration, noteExternalLeft, settleExternalWatch } from './externalWatch';
import { t } from '../i18n';
import type { Platform } from './external';
import type { NativeEngine } from './engines';
import type { SourceView } from '../sources/info';
import type { PlayerSession, PlayerUI } from './sessionTypes';

export interface ExternalChoice { engine: 'external'; playerId: string; platform: Platform; blocked: boolean; viaServer: boolean; label: string; reason: string }
interface ExternalCur { p: PlayerSession; url: string; playerId: string; platform: Platform; position: number }
interface ErrorAction { act: string; label: string }

const ui = (): PlayerUI => S.ui as PlayerUI;

const NOTE_PROXY = t('Cette source passe par notre serveur et ne peut pas s’ouvrir dans un lecteur externe. Essaie une autre source.');
export const NOTE_NOT_EXTERNAL = t('Cette source ne s’ouvre pas dans un lecteur externe : lecture intégrée.');
const SHORT: Record<string, string> = { m3u: t('la playlist'), chooser: t('une autre application'), intent: t('une autre application'), system: t('le lecteur par défaut') };
const NOT_INSTALLED_MS = 2000;

let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let cur: ExternalCur | null = null;

const labelOf = (id: string, platform: Platform): string => SHORT[id] || (playerOptions(platform).find((o) => o.id === id) || { label: id }).label;

function screenTitle(p: PlayerSession): string {
  if (p.req.type === 'tv' && p.cur && p.cur.season != null) {
    const eps = p.episodes && p.episodes.get ? p.episodes.get(p.cur.season) : null;
    const info = eps && eps.find ? eps.find((e) => e.episode === p.cur.episode) : null;
    const name = info ? (info.part ? info.part.title : info.name) : '';
    return 'S' + p.cur.season + ' · E' + p.cur.episode + (name ? ' — ' + name : '');
  }
  return p.meta.title || t('Lecture');
}

function choiceFor(playerId: string, platform: Platform, blocked: boolean): ExternalChoice {
  return {
    engine: 'external', playerId, platform, blocked, viaServer: false,
    label: t('Lecteur externe ({playerId})', { playerId: labelOf(playerId, platform) }), reason: t('La source s’ouvre dans une autre application.'),
  };
}

export function externalPlan(view: SourceView, media: { url: string; proxied?: boolean }): ExternalChoice | null {
  const platform = detectPlatform();
  let playerId = currentPlayer(platform);
  if (platform === 'ios' && playerId === 'auto') {
    if (avUsable()) return null;
    if (!iosNeedsExternal(view, media.url) && browserReads(view)) return null;
    playerId = getPreferredExternal();
  }
  if (!isExternalChoice(playerId)) return null;
  return choiceFor(playerId, platform, media.proxied === true);
}

function browserReads(view: SourceView): boolean {
  return webCompatOf(view, { ...webCompatContext(), external: null }).level === 'ok';
}

export function openExternal(p: PlayerSession, choice: ExternalChoice, url: string): void {
  p.engine = null;
  p.choice = choice;
  p.reloading = false;
  p.memStart = false;
  p.partySwitch = false;
  const u = ui();
  u.video.hidden = true;
  u.root.classList.remove('is-mpv', 'is-video');
  u.setPipAvailable(false);
  u.setCastAvailable(false);
  u.setMarkAvailable(false);
  if (choice.blocked) { showBlocked(p); return; }
  showExternal(p, url, choice.playerId);
}

export function externalAfterError(p: PlayerSession, message: string): boolean {
  const platform = detectPlatform();
  if (platform !== 'ios' || currentPlayer(platform) !== 'auto' || !/media-error:[34]\b/.test(message)) return false;
  if (p.mediaProxied === true || isOfflineView(p.view)) return false;
  if (p.engine) { try { if (p.engine.kind === 'native') (p.engine as NativeEngine).detach(); else p.engine.destroy(); } catch (_) {} }
  stopWebAudio(p);
  openExternal(p, choiceFor(getPreferredExternal(), platform, false), p.mediaUrl);
  return true;
}

function showBlocked(p: PlayerSession): void {
  cur = null;
  clearTimeout(timer);
  ui().setLoading(null);
  ui().setError(screenTitle(p), NOTE_PROXY, [{ act: 'source', label: t('Essayer une autre source') }, { act: 'close', label: t('Fermer') }]);
}

function showExternal(p: PlayerSession, url: string, playerId: string): void {
  cur = { p, url, playerId, platform: detectPlatform(), position: 0 };
  seq += 1;
  ui().setLoading(null);
  renderMain();
  launchNow();
}

function otherPlayers() {
  const c = cur as ExternalCur;
  return playerOptions(c.platform).filter((o) => isExternalChoice(o.id) && !o.disabled && o.id !== c.playerId);
}

function renderMain(): void {
  const { p, playerId, platform } = cur as ExternalCur;
  const label = labelOf(playerId, platform);
  const actions: ErrorAction[] = [{ act: 'ext-open', label: t('Ouvrir dans {label}', { label }) }];
  if (otherPlayers().length) actions.push({ act: 'ext-other', label: t('Changer de lecteur') });
  actions.push({ act: 'ext-copy', label: t('Copier le lien') });
  if (!p.addon) actions.push({ act: 'ext-seen', label: t('Marquer comme vu') });
  actions.push({ act: 'close', label: t('Fermer') });
  ui().setError(screenTitle(p), t('Lecture dans {label}…', { label }), actions);
}

function renderPicker(): void {
  const actions: ErrorAction[] = otherPlayers().map((o) => ({ act: 'ext-pick:' + o.id, label: o.label }));
  actions.push({ act: 'ext-back', label: t('Retour') });
  ui().setError(screenTitle((cur as ExternalCur).p), t('Dans quelle application ouvrir cette source ? Le réglage ne change pas.'), actions);
}

function launchNow() {
  const c = cur;
  if (!c) return;
  const sent = launch(planLaunch(c.playerId, c.url, screenTitle(c.p), c.platform));
  clearTimeout(timer);
  if (sent) trackLaunch(c); else dropExternalWatch();
  if (sent && c.platform === 'ios') {
    const mine = seq;
    timer = setTimeout(() => {
      if (mine === seq && S.P === c.p && document.visibilityState === 'visible') ui().toast(t('{playerId} n’est peut-être pas installé.', { playerId: labelOf(c.playerId, c.platform) }), 5000);
    }, NOT_INSTALLED_MS);
  }
}

function durationOf(p: PlayerSession): number {
  if (p.req.type === 'tv' && p.cur && p.cur.season != null) {
    const eps = p.episodes && p.episodes.get ? p.episodes.get(p.cur.season) : null;
    const info = eps && eps.find ? eps.find((e) => e.episode === p.cur.episode) : null;
    return externalDuration(info && info.runtime, p.view && p.view.durationSec);
  }
  return externalDuration(p.model && p.model.minutes, p.view && p.view.durationSec);
}

function trackLaunch(c: ExternalCur): void {
  const p = c.p;
  if (p.addon) { dropExternalWatch(); return; }
  const it = p.meta || {};
  beginExternalWatch({
    key: p.req.key, type: p.req.type, id: Number(p.req.id), title: it.title || '', poster: it.poster || '', backdrop: it.backdrop || '',
    season: p.cur.season != null ? p.cur.season : undefined, episode: p.cur.episode != null ? p.cur.episode : undefined,
  }, durationOf(p), c.position);
}

function externalReturn() {
  const est = settleExternalWatch();
  if (!est) return;
  const here = !!cur && S.P === cur.p;
  if (here) {
    clearTimeout(timer);
    seq += 1;
    (cur as ExternalCur).position = est.watched ? 0 : est.position;
    if (!est.watched) beginExternalWatch(est.watch.entry, est.watch.duration, est.position);
  }
  if (S.ui) S.ui.toast(est.watched ? t('Marqué comme vu') : t('Reprise enregistrée à {position}', { position: formatClock(est.position) }), 4000);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) noteExternalLeft();
    else externalReturn();
  });
}

async function copyLink() {
  try { await navigator.clipboard.writeText((cur as ExternalCur).url); ui().toast(t('Lien copié')); } catch (_) { ui().toast(t('Copie impossible')); }
}

async function markSeen() {
  const p = (cur as ExternalCur).p;
  if (p.addon) return;
  const refs = p.req.type === 'tv' && p.cur.season != null ? [{ season: p.cur.season, episode: p.cur.episode as number }] : null;
  if (await mark(p.req.key, refs, true)) ui().toast(t('Marqué comme vu'));
}

export function forgetExternal() {
  cur = null;
  dropPendingExternalWatch();
}

export function externalAction(act: string): void {
  if (!cur || !S.P || S.P !== cur.p) return;
  if (act === 'ext-open') { launchNow(); return; }
  if (act === 'ext-other') { renderPicker(); return; }
  if (act === 'ext-back') { renderMain(); return; }
  if (act.startsWith('ext-pick:')) {
    const id = act.slice('ext-pick:'.length);
    if (!otherPlayers().some((o) => o.id === id)) return;
    cur.playerId = id;
    renderMain();
    launchNow();
    return;
  }
  if (act === 'ext-copy') { void copyLink(); return; }
  if (act === 'ext-seen') void markSeen();
}

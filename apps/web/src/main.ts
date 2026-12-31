import './demoBoot';
import './shellCompat';
import './ui/perf';
import { initSentry } from './observability/sentry';
import { initAnalytics } from './observability/posthog';
import { initFlags } from './data/flags';
import { initNativeScreen } from './sources/nativeScreen';
import './styles/styles.css';
import './styles/app.css';
import './styles/search.css';
import './styles/collections.css';
import './styles/settings.css';
import './styles/social.css';
import './styles/friendRail.css';
import './styles/ensemble.css';
import './styles/friendLibrary.css';
import './styles/chat.css';
import './styles/partylobby.css';
import './styles/player.css';
import './styles/player-ui.css';
import './styles/player-panels.css';
import './styles/tv-panels.css';
import './styles/shows.css';
import './styles/scrollbars.css';
import './styles/credits.css';
import './styles/downloads.css';
import './styles/adaptive.css';
import { auth, initAuth, isKidProfile, kidSection, offlineWithoutSession, onForumHash, setForumVisitor } from './data/auth';
import { userStore } from './data/userStore';
import { settleExternalWatch } from './player/externalWatch';
import { renderLater, renderLibrary, renderLibraryPage } from './ui/library';
import { applyTheme, readTheme } from './data/theme';
import { applyDeviceMode, isTvDevice } from './ui/device';
import { resetToken, runResetFlow } from './ui/reset-ui';
import { ensureServerSetup } from './ui/server-setup';
import { app as appNode, detailEl as detailNode, toast } from './ui/dom';
import { state } from './ui/state';
import { load } from './ui/home';
import { pageBar } from './ui/pageBar';
import { syncShell } from './ui/shell';
import { DESK_RAIL } from './ui/shellRoute';
import { motionHooks } from './ui/motionHooks';
import { parseRoute, showView } from './ui/router';
import { startDlBadgeWatch } from './ui/dlBadgeWatch';
import { startAndroidBack } from './ui/androidBack';
import { startWebOsKeys } from './ui/webosKeys';
import { ensureSocial, setSocialLoader, setSocialNotifier } from './ui/socialHooks';
import { shareCodeFrom } from './ui/shareModel';
import { isPlayerOpen } from './player/sessionLoader';
import { joinRouteOf } from './party/join';
import { parseFoyerToken } from './data/foyerLink';
import './ui/events';
import './ui/imgProgressive';
import './ui/focusRing';
void import('./ui/motion').catch(() => undefined);
void import('./ui/scrollbars').catch(() => undefined);
void import('./ui/rowFocus').catch(() => undefined);
import { onPerfApply, perfMode } from './ui/perf';
import './ui/rows';
import './ui/ctxmenu';
import './ui/hover';
import './ui/follows';
import './ui/rate';
import './ui/vfWatch';
import './ui/sources-ui';
import { announceShellReady } from './player/shell';
import { servedByLastAddon } from './data/configSync';
import { setServedOrigin } from './data/serverMode';
import { wipeDeviceDebrid } from './sources/debridWipe';
import { isPurgePending } from './downloads/settings';
import { initShellUpdateBanner, initUiUpdateBanner, initUpdateBanner } from './ui/update-banner';
import { installPreloadReload } from './ui/preloadReload';
import { initBackdrop } from './player/backdrop';
import { initTrailersGate } from './ui/trailersGate';
import { stripReloadParam } from './data/uiUpdate';
import { initAnnouncementBanner } from './ui/announcement-banner';
import { initLogoContrast } from './ui/logoContrast';
import { isDemo, setDemoFlags, startDemo } from './data/demo';

const app = appNode as HTMLElement;
const detailEl = detailNode as HTMLElement;

initBackdrop();
initTrailersGate();
initLogoContrast();
installPreloadReload();
stripReloadParam();
initSentry();
initFlags();
initAnalytics();
initNativeScreen();
wipeDeviceDebrid();
startWebOsKeys();
if (isPurgePending()) void import('./downloads/service').then((m) => m.purgeForOwnerChange()).catch(() => undefined);

if (await servedByLastAddon()) setServedOrigin(location.origin);
const demoMode = isDemo() && await startDemo();
if (isDemo() && !demoMode) {
  setDemoFlags({ on: false, clean: false, profile: '' });
  location.replace(location.origin + location.pathname);
  await new Promise(() => undefined);
}
if (!demoMode) await ensureServerSetup();
const resetTok = demoMode ? null : resetToken();
if (resetTok) await runResetFlow(resetTok);
if (!demoMode && !resetTok) {
  const code = shareCodeFrom(location.hash || '', location.pathname || '');
  if (code && !(location.hash || '').startsWith('#/t/')) {
    try { history.replaceState(null, '', location.pathname.replace(/\/t\/[^/]*\/?$/, '/') + location.search + '#/t/' + code); } catch (_) {}
  }
}
const sharePage = !demoMode && shareCodeFrom(location.hash || '', '') !== '';
const foyerTok = demoMode ? null : parseFoyerToken(location.hash || '');
const joinPage = !demoMode && (joinRouteOf(location.hash || '') !== null || sharePage || foyerTok !== null);
if (!demoMode) await initAuth({ anonymous: joinPage });
settleExternalWatch();
if (userStore.subscribe) userStore.subscribe(() => { renderLibrary(); renderLater(); if (state.kind === 'library') renderLibraryPage(); });
if (!joinPage && !demoMode) void import('./data/syncAuto').then((m) => m.startSyncAuto()).catch(() => undefined);
if (!joinPage && !demoMode) void import('./data/progressSync').then((m) => m.startProgressSync()).catch(() => undefined);
let forumVisit = !joinPage && !demoMode && onForumHash() && auth.status === 'needs-login';
if (!joinPage && !forumVisit && !demoMode && (auth.status === 'needs-login' || auth.status === 'needs-profile' || auth.status === 'needs-subscription' || offlineWithoutSession())) {
  applyDeviceMode();
  if (isTvDevice()) await import('./ui/tvNav').then((m) => m.startTvNav(false), () => {});
  await (await import('./ui/auth-ui')).runAuthFlow();
}
if (!forumVisit && !joinPage && !demoMode && onForumHash() && auth.status === 'needs-subscription' && auth.profile) forumVisit = true;
if (forumVisit) {
  setForumVisitor(true);
  window.addEventListener('hashchange', () => { if (!onForumHash()) location.reload(); });
}
if (isKidProfile()) {
  document.body.classList.add('kid-mode');
  if (kidSection('tv')) document.body.classList.add('kid-tv');
}
applyDeviceMode();
if (isTvDevice()) void import('./ui/tvNav').then((m) => m.startTvNav(), () => {});
else if (!isKidProfile() && !forumVisit && typeof matchMedia === 'function') {
  const desk = matchMedia(DESK_RAIL);
  const root = document.documentElement;
  const rail = () => { root.classList.add('has-tv-rail'); void import('./ui/tvRail').then((m) => m.mountTvRail(), () => root.classList.remove('has-tv-rail')); };
  if (desk.matches) rail();
  else desk.addEventListener?.('change', () => { if (desk.matches) rail(); });
}
if (!isTvDevice()) {
  const firstNav = (e: KeyboardEvent): void => {
    if (!/^(Arrow|Tab$)/.test(e.key)) return;
    window.removeEventListener('keydown', firstNav, true);
    void import('./ui/keyLegend').then((m) => m.startKeyLegend('desk', true), () => {});
  };
  window.addEventListener('keydown', firstNav, true);
}
applyTheme(readTheme());
if (/[?&]theme=lstheme1\./.test(location.search)) void import('./ui/themeLink').then((m) => m.receiveThemeLink());
setSocialNotifier(toast);
motionHooks.shell = syncShell;
motionHooks.pageBar = pageBar;
setSocialLoader(() => import('./ui/socialBoot').then((m) => m.bootSocial()));
startDlBadgeWatch();
if (!demoMode) void import('./ui/recoCollect').then((m) => m.startRecoCollect(), () => {});
if (!demoMode) void import('./ui/onboardingTrack').then((m) => m.startOnboardingTrack(), () => {});
void import('./ui/featureTrack').then((m) => m.startFeatureTrack(), () => {});
startAndroidBack();
onPerfApply(() => { void import('./ui/lite').then((m) => m.syncLite(perfMode() === 'auto'), () => {}); });
try { if (!joinPage && !demoMode && localStorage.getItem('laststream.remote.screen')) import('./remote/screen').then((m) => m.resume(), () => {}); } catch (_) {}
state.curHash = location.hash || '';
const first = parseRoute();
if (first) {
  state.inDetail = true;
  app.hidden = true;
  detailEl.hidden = false;
  showView(first);
}
syncShell();
if (foyerTok !== null) {
  state.inDetail = true;
  app.hidden = true;
  detailEl.hidden = false;
  const { mountFoyerJoin } = await import('./ui/foyer-join');
  mountFoyerJoin(detailEl, foyerTok);
}
Promise.resolve(joinPage || forumVisit ? undefined : load()).catch(() => undefined).finally(() => {
  announceShellReady();
  if (forumVisit) return;
  const bootSocial = () => { void ensureSocial().catch(() => undefined); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(bootSocial, { timeout: 3000 }); else setTimeout(bootSocial, 1500);
});
setTimeout(() => { announceShellReady(); }, 8000);
initUpdateBanner();
initUiUpdateBanner({ isPlayerOpen });
void initShellUpdateBanner();
initAnnouncementBanner();

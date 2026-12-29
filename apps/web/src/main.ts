/* Laststream : point d'entrée. Interface du prototype portée en modules ES, backend lastAddon.
 * Routes : #/ (accueil), #/movie/{id}, #/tv/{id}, #/person/{id}, #/services, #/service/{slug}, #/films, #/series, #/documentaires, #/collections[/{catégorie}], #/collection/{id}, #/discover, #/library, #/hidden, #/stats, #/gout, #/mots, #/friends, #/friend/{pseudo}, #/ensemble[/{onglet}] (#/parties y redirige), #/party/{id}, #/tele[/soir|/chaines] (espace TV), #/tv-live (guide TV), #/emissions, #/emission/{id}, #/streaming[/live|/videos|/plus-tard] (flag youtube-twitch), #/calendar, #/settings, #/admin (propriétaire), #/reset/{jeton} (public), #/foyer/{jeton} (invitation au foyer, sans compte).
 * ?still désactive les aperçus vidéo. */
import './demoBoot'; // premier module : en démo, stockage du navigateur remplacé par la mémoire avant toute lecture
import './shellCompat'; // anciennes coques Windows : initShellComm appelée au chargement (LASTSTREAM-WEB-1)
import './ui/perf'; // mode économie des petits appareils (data-lite) posé avant le premier rendu
import { initSentry } from './observability/sentry';
import { initAnalytics } from './observability/posthog';
import { initFlags } from './data/flags';
import { initNativeScreen } from './sources/nativeScreen';
import './styles/styles.css';
import './styles/app.css';
import './styles/search.css';
import './styles/collections.css';
import './styles/settings.css';
import './styles/settings-nav.css';
import './styles/homeprefs.css';
import './styles/social.css';
import './styles/friendRail.css';
import './styles/ensemble.css';
import './styles/evenings.css';
import './styles/homeSocial.css';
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
import './styles/downloads-tv.css';
import './styles/adaptive.css';
// Styles chargés avec leur page (performances, 2026-12-14) : calendrier (ui/calendarPage.ts), conversations (ui/socialConv*.ts),
// extras du lecteur (player/ui.ts : miniature, notes, repères, bulles, salon dans le lecteur).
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
import './ui/scrollbars';
import './ui/rowFocus';
import './ui/imgProgressive';
import './ui/focusRing';
// Mouvement (onde au clic, apparitions, transitions) : chargé à part, sans attendre, hors du budget du démarrage.
void import('./ui/motion').catch(() => undefined);
import './ui/rows';
import './ui/ctxmenu';
import './ui/hover';
import './ui/follows';
import './ui/rate';
import './ui/vfWatch';
import './ui/calendar';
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

const app = appNode as HTMLElement; // #app et #detail : toujours présents dans index.html
const detailEl = detailNode as HTMLElement;

initBackdrop(); // lecteur plein écran : fond inerte et masqué (LAST-173)
initTrailersGate(); // …et bandes-annonces coupées pendant la lecture
initLogoContrast(); // logos de titre noirs sur fond sombre : éclaircis (inversés ou halo)
installPreloadReload(); // fichier d'un chargement à la demande introuvable : un rechargement, pas de boucle
stripReloadParam(); // retire le paramètre `_ls` laissé par un rechargement de mise à jour (la route #/… reste)
initSentry(); // supervision des erreurs (no-op sans VITE_SENTRY_DSN, en dev et en tests)
initFlags(); // flags PostHog lus sur le serveur (bêta, tarifs), dernière valeur gardée sur l'appareil
initAnalytics(); // mesure d'audience sans cookie, chargée à la demande (no-op sans clé, en dev et en tests)
initNativeScreen(); // Android : résolution réelle de la sortie vidéo pour le plafond automatique (ODY-251)
wipeDeviceDebrid(); // plus aucune clé de débrideur sur l'appareil
// TV et projecteurs LG : touche Retour et touches média de la télécommande (LAST-1643), dès l'écran de connexion.
startWebOsKeys();
// Déconnexion explicite suivie d'un rechargement : la purge des téléchargements du compte précédent se termine ici.
if (isPurgePending()) void import('./downloads/service').then((m) => m.purgeForOwnerChange()).catch(() => undefined);

// App Windows (ou toute page servie par lastAddon lui-même) : serveur = origine de la page, quel que soit le port
// choisi au démarrage, sauf si l'utilisateur a choisi un serveur perso. Déclaré avant la résolution du serveur.
if (await servedByLastAddon()) setServedOrigin(location.origin);
// Application Android : serveur Laststream par défaut, écran de saisie seulement s'il ne répond pas (avant tout appel réseau).
// Mode démo (?demo=1 ou #/demo) : catalogue en lecture seule sans compte ; serveur injoignable, retour à la connexion normale.
const demoMode = isDemo() && await startDemo();
// Démo impossible (serveur injoignable) : rechargement sans paramètre démo, connexion normale avec le vrai stockage.
if (isDemo() && !demoMode) {
  setDemoFlags({ on: false, clean: false, profile: '' });
  location.replace(location.origin + location.pathname);
  await new Promise(() => undefined);
}
if (!demoMode) await ensureServerSetup();
// Lien de réinitialisation du mot de passe (#/reset/<jeton>) : page publique, avant toute connexion.
const resetTok = demoMode ? null : resetToken();
if (resetTok) await runResetFlow(resetTok);
// Lien de partage public (/t/<code> ou #/t/<code>) : page sans compte, comme l'invitation d'un salon.
if (!demoMode && !resetTok) {
  const code = shareCodeFrom(location.hash || '', location.pathname || '');
  if (code && !(location.hash || '').startsWith('#/t/')) {
    try { history.replaceState(null, '', location.pathname.replace(/\/t\/[^/]*\/?$/, '/') + location.search + '#/t/' + code); } catch (_) { /* adresse inchangée */ }
  }
}
const sharePage = !demoMode && shareCodeFrom(location.hash || '', '') !== '';
// Invitation au foyer (#/foyer/<jeton>) : page sans compte, comme l'invitation d'un salon.
const foyerTok = demoMode ? null : parseFoyerToken(location.hash || '');
// Invitation d'un salon (#/party/join/<id>?t=<jeton>), lien public ou invitation au foyer : page sans compte, ni /user/me ni écran de connexion.
const joinPage = !demoMode && (joinRouteOf(location.hash || '') !== null || sharePage || foyerTok !== null);
if (!demoMode) await initAuth({ anonymous: joinPage });
// Titres importés résolus en arrière-plan : la bibliothèque se redessine quand ils arrivent.
settleExternalWatch(); // lecture dans VLC (ou autre) pendant que l'app était fermée : position estimée ou « vu »
if (userStore.subscribe) userStore.subscribe(() => { renderLibrary(); renderLater(); if (state.kind === 'library') renderLibraryPage(); });
// Synchro Trakt du profil (LAST-1684) : chargée à part, après le démarrage.
if (!joinPage && !demoMode) void import('./data/syncAuto').then((m) => m.startSyncAuto()).catch(() => undefined);
// Reprise synchronisée entre appareils : trames temps réel du profil et relecture du compte au retour dans l'app.
if (!joinPage && !demoMode) void import('./data/progressSync').then((m) => m.startProgressSync()).catch(() => undefined);
// L'écran de connexion / de choix du profil (auth-ui, avatars, éditeur) n'est chargé que s'il faut l'afficher.
// Forum (#/forum…) : lecture libre sans compte (pas d'écran de connexion) ; un compte sans abonnement choisit son profil
// et y écrit. Toute autre page ramène à la connexion ou à l'abonnement (rechargement).
let forumVisit = !joinPage && !demoMode && onForumHash() && auth.status === 'needs-login';
if (!joinPage && !forumVisit && !demoMode && (auth.status === 'needs-login' || auth.status === 'needs-profile' || auth.status === 'needs-subscription' || offlineWithoutSession())) {
  // TV : « Qui regarde ? », connexion et éditeur de profil se parcourent déjà à la télécommande (sans le menu, posé ensuite).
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
applyDeviceMode(); // mode TV (ODY-234) : data-device sur <html>
// Navigation à la télécommande (flèches centrées, défilement doux), chargée à part et seulement en mode TV.
if (isTvDevice()) void import('./ui/tvNav').then((m) => m.startTvNav(), () => {});
// Bureau (souris, écran large) : même menu en rail à gauche qu'en mode TV, ouvert au survol.
else if (!isKidProfile() && !forumVisit && typeof matchMedia === 'function') {
  const desk = matchMedia(DESK_RAIL);
  const root = document.documentElement;
  // La classe est posée avant le chargement du rail : la page prend tout de suite sa place, sans montrer la barre du haut.
  const rail = () => { root.classList.add('has-tv-rail'); void import('./ui/tvRail').then((m) => m.mountTvRail(), () => root.classList.remove('has-tv-rail')); };
  if (desk.matches) rail();
  else desk.addEventListener?.('change', () => { if (desk.matches) rail(); });
}
if (!isTvDevice() && !isKidProfile() && typeof matchMedia === 'function' && matchMedia('(min-width: 1024px)').matches) {
  // Même aperçu qu'en mode TV en haut de l'écran, ouvert au survol d'une affiche.
  void import('./ui/tvPeek').then((m) => m.startDeskPeek(), () => {});
}
// Clavier à l'ordinateur : légende des touches en bas de l'écran, chargée à la première touche de navigation.
if (!isTvDevice()) {
  const firstNav = (e: KeyboardEvent): void => {
    if (!/^(Arrow|Tab$)/.test(e.key)) return;
    window.removeEventListener('keydown', firstNav, true);
    void import('./ui/keyLegend').then((m) => m.startKeyLegend('desk', true), () => {});
  };
  window.addEventListener('keydown', firstNav, true);
}
applyTheme(readTheme()); // après la synchronisation des préférences du profil
// Lien de partage d'une ambiance (?theme=…) : ajoutée au profil, Réglages > Apparence s'ouvre.
if (/[?&]theme=lstheme1\./.test(location.search)) void import('./ui/themeLink').then((m) => m.receiveThemeLink());
// Social (amis, discussions, partage, salon d'attente) : chargé quand l'accueil est affiché, ou au premier usage d'un de ses points d'entrée.
setSocialNotifier(toast);
// Ossature commune : barre du haut des pages et onglets du bas, avant le premier rendu.
motionHooks.shell = syncShell;
motionHooks.pageBar = pageBar;
setSocialLoader(() => import('./ui/socialBoot').then((m) => m.bootSocial()));
// Pastille des téléchargements en cours (ODY-234) : abonnement permanent, qui démarre le gestionnaire dès le lancement (hors profil enfant).
startDlBadgeWatch();
// Algorithme de recommandation : récolte des signaux (affichages, fiches, lectures…), chargée à part, compte connecté seulement.
if (!demoMode) void import('./ui/recoCollect').then((m) => m.startRecoCollect(), () => {});
// Parcours d'accueil (« Premiers pas ») : étapes franchies (source, premier film) relayées à PostHog, compte connecté seulement.
if (!demoMode) void import('./ui/onboardingTrack').then((m) => m.startOnboardingTrack(), () => {});
// Tableau des fonctions (#/fonctions) : annonce « Badge débloqué » au premier usage d'une fonction, badges constatés d'après l'état du profil.
void import('./ui/featureTrack').then((m) => m.startFeatureTrack(), () => {});
startAndroidBack(); // bouton retour Android : couche, page précédente, puis arrière-plan (LAST-499)
// Téléphone télécommande (LAST-1690) : un écran déjà appairé (clé SCREEN_KEY de remote/link.ts) se reconnecte, chargé à part.
try { if (!joinPage && !demoMode && localStorage.getItem('laststream.remote.screen')) import('./remote/screen').then((m) => m.resume(), () => {}); } catch (_) { /* stockage indisponible */ }
state.curHash = location.hash || '';
const first = parseRoute();
if (first) {
  // Ouverture directe d'une page : l'accueil se charge en arrière-plan.
  state.inDetail = true;
  app.hidden = true;
  detailEl.hidden = false;
  showView(first);
}
syncShell();
// Invitation au foyer : écran sans compte dans la vue détail, chargé seulement à l'ouverture de ce lien.
if (foyerTok !== null) {
  state.inDetail = true;
  app.hidden = true;
  detailEl.hidden = false;
  const { mountFoyerJoin } = await import('./ui/foyer-join');
  mountFoyerJoin(detailEl, foyerTok);
}
// La coque Windows garde son écran de démarrage jusqu'à `app-ready` : dès que l'accueil est affiché (ou après 8 s au plus).
Promise.resolve(joinPage || forumVisit ? undefined : load()).catch(() => undefined).finally(() => {
  announceShellReady();
  if (forumVisit) return;
  // Social : après l'affichage de l'accueil, au repos du navigateur (repli sur une minuterie).
  const bootSocial = () => { void ensureSocial().catch(() => undefined); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(bootSocial, { timeout: 3000 }); else setTimeout(bootSocial, 1500);
});
setTimeout(() => { announceShellReady(); }, 8000);
// Application Android : bannière « Mise à jour disponible » (sans effet ailleurs).
initUpdateBanner();
// Windows et web : bannière « Une nouvelle version est disponible » quand le serveur publie un autre build de l'interface.
initUiUpdateBanner({ isPlayerOpen });
// Ancienne coque Windows : bandeau « Installer » quand elle a téléchargé la nouvelle app (sans effet ailleurs).
void initShellUpdateBanner();
// Annonces publiques : bannière refermable, appel réseau sans bloquer l'affichage (jamais sur #/admin).
initAnnouncementBanner();

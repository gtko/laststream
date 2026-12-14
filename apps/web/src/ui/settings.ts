/* Page #/settings[/<catégorie>] : un menu de catégories et un seul panneau affiché à la fois (Lecture, Langues, Apparence,
 * Accueil, Famille, Sources, Cet appareil, Compte). Peu de réglages par panneau, le reste sous « Plus de réglages ». */
import { rememberDecoded, rememberSources } from '../mediaServers/presence';
import { applyTestResults, boardSummaryHTML, initSources, serializeSources, setSourcesAutosave, sourcesHTML } from './settings-sources';
import { pruneCatalogsFor } from './addonCatalogSettings';
import { decodeConfig, encodeConfig, testConfig } from '../data/configApi';
import { testServer } from '../data/serverTest';
import { DEFAULT_BASE, getBase, getConfig, getCustom, getMode, isAndroidApp, isConfigured, normalizeBase, saveSettings, type ServerMode } from '../data/config';
import { laststreamBase, PUBLIC_PROBE_MS, probeHealth, serverChoiceVisible, switchServer } from '../data/serverMode';
import { clearCache } from '../data/transport';
import { setOriginalTitles, setUiUpdateAuto, setUiUpdateNotify, setHideSpoilers, setVideoLang, setAutoplay, setBandwidthSetting, getResolutionCap, setResolutionCap, setRegion, setSkipPref, setTrailerAutoplay, setExternalPlayer, setPreferredExternal, setDesktopEngine } from '../data/prefs';
import { getSensitive, setSensitive } from '../data/sensitivePrefs';
import { testBandwidthKbps } from '../data/sources';
import { screenShortSide } from '../sources/resolutionCap';
import { setBufferLevel } from '../player/bufferLevel';
import { detectPlatform, isExternalChoice, playerOptions } from '../player/external';
import { getLangPrefs, setLangPrefs } from '../data/langPrefs';
import { langRulesChange, langRulesClick, langRulesToggle } from './settings-langrules';
import { auth, canAdmin, isKidProfile, isMainProfile, isProfileLocked, isServerMode, parentalCodeMissing, pushConfig, pushPrefs, saveProfile, signOut } from '../data/auth';
import { errorText, openLogin, openPicker } from './auth-ui';
import { creditsLinkHTML } from './credits';
import { homePanelHTML } from './homeprefs';
import { tvPanelHTML } from './settingsTv';
import { appearancePanel } from './settings-appearance';
import { invitesCard, refreshInvites } from './invites';
import { migrationCard } from './migration';
import { householdInvitesCard, refreshHouseholdInvites, resetHouseholdList } from './household';
import { CATEGORIES, card, fieldRow, flip, isOn, moreHTML, navHTML, panelHTML, rowHTML, setSeg } from './settings-ui';
import { backToMenu, goCategory, openedMore, reopenMore, showMenu, toggleMore, view } from './settingsPage';
import { audioPanel, capStatus, devicePanel, ENGINE_CHOICES, msgP, perfDesc, playbackPanel, preferredCardHTML, sensitiveCard, showPreferredPlayer, startDesc } from './settingsPanels';
import { setPerfMode, type PerfMode } from './perf';
import { capOfPreset, navSubs, qualityLine, qualityPresetOf, refreshPreviews } from './settingsPreview';
import { syncSteps } from './settingsTvStep';
import { isTvDevice, setPeekVideoOn, setTvMode, setTvUiWidth, TV_WIDTHS, type TvWidth } from './device';
import { detailEl, toast, toastError } from './dom';
import { esc } from './util';
import { teardownFiche } from './fiche';
import { topBar } from './fragments';
import { applyDownloadToggle } from './settings-downloads';
import { state } from './state';
import { intlLocale, t as tr, setLocaleSetting } from '../i18n';
import type { Json } from '../data/lt';


/**
 * État de la page : configuration en cours d'édition (secrets masqués) et configuration chiffrée de départ. Les clés des
 * services ne se règlent plus ici mais dans l'administration (Plateforme > Clés des services) ; celles déjà enregistrées
 * dans le compte restent dans la configuration (le serveur s'en sert en dernier recours).
 */
const ed: { cfg: Json | null; loaded: boolean; error: string; loading: boolean; token: number; srvMode?: ServerMode } = { cfg: null, loaded: false, error: '', loading: false, token: 0 };

const stackInput = (label: string, desc: string, attrs: string) => fieldRow(label, desc, (id) => '<input class="set-input" id="' + id + '" ' + attrs + '>', { stack: true });
const actions = (inner: string) => '<div class="set-actions">' + inner + '</div>';

/** Propriétaire sur un profil adulte : accès à la console #/admin. */
/** Profil principal, un profil enfant existe mais aucun code parental : invitation à en définir un. */
const parentalCard = () => (isServerMode() && isMainProfile() && !isKidProfile() && parentalCodeMissing()
  ? card(tr('Définis un code parental'),
    '<form id="set-parental" class="set-form" autocomplete="off"><p class="set-hint">' + tr('Un profil enfant existe, mais rien n’empêche de le quitter. Choisis un code à 4 chiffres : il sera demandé pour sortir d’un profil enfant, changer de profil ou ouvrir les réglages.') + '</p>' +
    stackInput(tr('Code parental (4 chiffres)'), '', 'type="password" name="pin" inputmode="numeric" pattern="\\d{4}" maxlength="4" required autocomplete="off"') +
    msgP('set-parental-msg') + actions('<button type="submit" class="btn btn-primary">' + tr('Définir le code') + '</button>') + '</form>')
  : '');
const adminCard = () => (canAdmin() ? card(tr('Administration'), rowHTML(tr('Console d’administration'), tr('Comptes, performance, caches, modération et réglages du serveur.'), () => '<a class="btn btn-ghost btn-sm" href="#/admin" data-go>' + tr('Administration') + '</a>')) : '');

function accountPanel() {
  if (!isServerMode()) {
    return card(tr('Compte'), '<p class="set-hint">' + (auth.status === 'offline'
      ? tr('lastAddon est injoignable : la bibliothèque et la progression restent dans ce navigateur.')
      : tr('La bibliothèque et la progression restent dans ce navigateur. Un compte lastAddon les garde sur ton serveur, avec des profils.')) + '</p>' +
      actions('<button type="button" class="btn btn-primary" data-set-login>' + tr('Se connecter ou créer un compte') + '</button>')) + migrationCard();
  }
  const pr = auth.profile!;
  // Billets, invitations du foyer, import et changement de profil : réservés au profil principal (ni profil du foyer, ni session verrouillée).
  const owner = isMainProfile() && !isProfileLocked();
  return card(tr('Compte et profils'),
    rowHTML(tr('Connecté en tant que'), '', () => '<span class="set-val">' + esc(auth.username) + '</span>') +
    rowHTML(tr('Profil actif'), pr.isKid ? tr('Profil enfant') : '', () => '<span class="set-val">' + esc(pr.name) + '</span>' +
      (owner ? '<button type="button" class="btn btn-ghost btn-sm" data-set-switch>' + tr('Changer de profil') + '</button>' : '')) +
    rowHTML(tr('Session'), '', () => '<button type="button" class="btn btn-ghost btn-sm" data-set-logout>' + tr('Se déconnecter') + '</button>') +
    (owner && !auth.isOwner ? rowHTML(tr('Supprimer le compte'), '', () => '<button type="button" class="btn btn-ghost btn-sm sub-danger" data-set-delete>' + tr('Supprimer') + '</button>') : '')) + '<div data-bill-slot></div>' + adminCard() +
    // Trakt (LAST-1684) : propre à chaque profil, y compris les profils du foyer.
    '<div data-sync-slot></div>' +
    // Notifications push de cet appareil (LAST-1701), carte chargée à la demande (settings-push.ts).
    '<div data-push-slot></div>' +
    (owner ? invitesCard() + householdInvitesCard() : '') +
    (owner ? migrationCard() : '');
}

/** Après un changement de lecteur : la carte du lecteur externe préféré apparaît ou disparaît. Le select principal n'est pas reconstruit (focus conservé). */
function syncPreferredPlayer() {
  const anchor = detailEl.querySelector('[data-player-card]');
  const pref = detailEl.querySelector('[data-player-pref]');
  if (!anchor) return;
  if (!showPreferredPlayer(detectPlatform())) { if (pref) pref.remove(); return; }
  if (pref) return;
  // eslint-disable-next-line laststream/no-html-sink -- HTML fixe : libellés constants, aucune donnée saisie
  anchor.insertAdjacentHTML('afterend', preferredCardHTML());
}

/** Famille : code parental à définir, puis le floutage des scènes sensibles. */
function familyPanel() {
  return parentalCard() + sensitiveCard();
}

/** Choix du serveur (Android et pages servies par lastAddon) : Laststream par défaut, ou un serveur perso. */
function serverChoiceHTML() {
  const mode = ed.srvMode || getMode() || 'public';
  const laststream = laststreamBase();
  const btn = (id: string, label: string) => '<button type="button" class="btn ' + (mode === id ? 'btn-primary' : 'btn-ghost') + ' btn-sm" data-set-srvmode="' + id + '" aria-pressed="' + (mode === id) + '">' + label + '</button>';
  return actions(btn('public', tr('Serveur Laststream (par défaut)')) + btn('custom', tr('Mon propre serveur'))) +
    (mode === 'public'
      ? '<p class="set-hint">' + tr('Adresse : <b>{laststream}</b>. Le catalogue, les notes et les sources passent par ce serveur.', { laststream: esc(laststream) }) + '</p>' +
        '<input type="hidden" name="base" value="' + esc(laststream) + '">'
      : stackInput(tr('Adresse de mon serveur'), tr('Ton propre lastAddon : par exemple http://192.168.1.20:7000 sur le réseau local, ou une adresse https.'),
        'type="url" name="base" value="' + esc(getCustom() || getBase()) + '" placeholder="http://192.168.1.20:7000"') +
        actions('<button type="button" class="btn btn-ghost btn-sm" data-set-ping>' + tr('Tester') + '</button>'));
}

function serverPanelInner() {
  const android = isAndroidApp();
  const choice = serverChoiceVisible();
  const base = getBase() || (android ? '' : DEFAULT_BASE);
  return card(tr('Serveur lastAddon'), choice ? serverChoiceHTML() : stackInput(tr('Adresse du serveur'), tr('Le serveur qui fournit le catalogue, les notes, la TV et les sources.'),
    'type="url" name="base" value="' + esc(base) + '" placeholder="http://localhost:7000"') +
    actions('<button type="button" class="btn btn-ghost btn-sm" data-set-ping>' + tr('Tester l’adresse') + '</button>' +
      '<button type="submit" class="btn btn-primary btn-sm">' + tr('Enregistrer') + '</button>') +
    '<p class="set-note">' + tr('Les clés sont chiffrées par le serveur ; ce navigateur ne garde que la configuration chiffrée.') + '</p>',
  { desc: tr('Le serveur qui fournit le catalogue, les notes, la TV et les sources. Les clés des services se règlent dans l’administration.') });
}

function sourcesPanelInner() {
  const c = ed.cfg || {};
  const res = c.resolutions || {};
  const maxChoices = [['', tr('Aucune limite')], ['2160p', '4K'], ['1080p', '1080p'], ['720p', '720p']];
  const bar = '<div class="src-bar">' + boardSummaryHTML() +
    '<button type="button" class="btn btn-ghost btn-sm" data-set-test="sources">' + tr('Vérifier les sources') + '</button>' +
    '<button type="button" class="btn btn-primary btn-sm" data-src-add>' + tr('+ Ajouter une source') + '</button></div>';
  return card(tr('Mes sources'), bar + sourcesHTML() +
    '<div id="ms-card">' + (mediaCards ? mediaCards.mediaServersCardHTML() : '') + '</div>' +
    '<div class="set-tests" id="set-tests-sources" aria-live="polite"></div>' +
    '<div class="src-save"><button type="button" class="btn btn-primary btn-sm" data-src-save>' + tr('Enregistrer') + '</button>' +
    '<p class="set-hint src-saved" id="src-saved" role="status">' + tr('Chaque changement s’enregistre aussi tout seul.') + '</p></div>',
  { desc: tr('Ta médiathèque (dossier, NAS, Plex, Jellyfin…) et tes extensions Stremio. Ton débrideur se règle dans l’extension elle-même.') }) +
    '<section id="tv-sources" class="src-tv" aria-labelledby="tv-sources-h"><h3 class="src-tv-h" id="tv-sources-h">' + tr('TV et chaînes') + '</h3>' +
    '<p class="set-hint">' + tr('Elles ne servent pas aux films et séries : elles remplissent l’onglet TV.') + '</p>' + tvPanelHTML() + '</section>' +
    moreHTML(card(tr('Préférences de lecture'),
      fieldRow(tr('Qualité maximale'), tr('Les sources au-dessus de cette qualité sont masquées.'), (id) => '<select class="set-input" id="' + id + '" name="resMax">' +
        maxChoices.map(([v, l]) => '<option value="' + v + '"' + ((res.max || '') === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>')) +
      serverPanelInner());
}

/** Sources : la liste et l'adresse du serveur partagent un formulaire (la configuration chiffrée les contient toutes deux). */
function sourcesFormHTML() {
  const status = ed.loading ? tr('Chargement de la configuration…') : ed.error ? ed.error : ed.loaded ? '' : isConfigured() ? '' : tr('Aucune configuration enregistrée : renseigne l’adresse du serveur (Plus de réglages) puis enregistre.');
  return '<form id="set-la" class="set-form" autocomplete="off">' + msgP('set-la-msg', status) + sourcesPanelInner() + '</form>';
}

function categories() {
  // Session verrouillée (profil invité au foyer) : pas d'extensions ni de serveur (Sources).
  const main = isMainProfile() && !isKidProfile() && !isProfileLocked();
  return CATEGORIES.filter((c) => (c.id !== 'home' || !isKidProfile()) && (main || c.id !== 'sources'));
}

/** Pastilles du menu : uniquement des états réels (serveur injoignable ou non configuré). */
function navBadges() {
  return ed.error || !isConfigured() ? { sources: ed.error ? tr('serveur injoignable') : tr('configuration manquante') } : {};
}

const PANELS: Record<string, () => string> = {
  playback: playbackPanel,
  audio: audioPanel,
  appearance: appearancePanel,
  home: homePanelHTML,
  family: familyPanel,
  sources: sourcesFormHTML,
  device: devicePanel,
  account: accountPanel,
};

function pageHTML() {
  const cats = categories();
  if (!cats.some((c) => c.id === view.cat)) view.cat = cats[0]!.id;
  const panels = cats.map((c) => panelHTML(c, c.id === view.cat, PANELS[c.id]!())).join('');
  return topBar(false) +
    '<article class="svc-page set-page' + (view.menuOnly ? ' is-menu' : '') + '" aria-labelledby="svc-title"><div class="set-layout"><div class="set-side">' +
    '<h1 class="set-title" id="svc-title" tabindex="-1">' + tr('Réglages') + '</h1>' + navHTML(cats, view.cat, navBadges() as Record<string, string>, navSubs()) + '</div>' +
    '<div class="set-main">' + panels + '<p class="set-saved" role="status">' + tr('Tout est enregistré tout seul.') + '</p></div></div>' +
    '<p class="set-foot">' + creditsLinkHTML() + '</p></article>';
}

/** Après chaque rendu : l'adresse du serveur est dépliée tant qu'elle pose problème, et la télécommande retrouve ses boutons. */
function afterRender() {
  const srv = detailEl.querySelector('#set-p-sources [data-set-more][aria-expanded="false"]');
  if (srv && (ed.error || !isConfigured())) toggleMore(srv);
  if (isTvDevice()) syncSteps(detailEl);
}

function rerender() {
  const scroll = window.scrollY;
  const opened = openedMore();
  detailEl.innerHTML = pageHTML(); // eslint-disable-line laststream/no-html-sink -- HTML de la page : libellés traduits, valeurs échappées par esc
  reopenMore(opened);
  afterRender();
  mountLazyCards();
  window.scrollTo(0, scroll);
}

/** Module de la carte « Ma médiathèque », une fois chargé : la carte est alors posée dès le rendu de la page. */
let mediaCards: typeof import('./settings-media') | null = null;

/**
 * Cartes chargées à la demande (hors budget de démarrage) : « Abonnement de soutien » et « Ma médiathèque ».
 * À rappeler après CHAQUE rendu de la page : `rerender()` remplace tout le contenu, emplacements compris. Sans cela,
 * la carte des serveurs de médias disparaissait dès que la configuration du serveur finissait de charger (LAST-1675).
 */
function mountLazyCards() {
  if (isServerMode()) void import('./subscribe-ui').then((m) => m.refreshBillingCard()).catch(() => undefined);
  if (isServerMode()) void import('./syncTrakt').then((m) => m.mountSyncCard()).catch(() => undefined);
  if (isServerMode()) void import('./settings-push').then((m) => m.mountPushCard()).catch(() => undefined);
  if (!detailEl.querySelector('#ms-card')) return;
  void import('./settings-media').then((m) => { mediaCards = m; m.mountMediaServers(); }).catch(() => undefined);
}

/** Efface la clé de débrideur résiduelle de la configuration serveur (jamais affichée), sans toucher au reste. */
async function dropServerDebridKey(decoded: Json, enc: string, base: string) {
  try {
    const clean = { ...decoded };
    delete clean.debrid;
    delete clean.onlyCached;
    const config = await encodeConfig(clean, enc, base);
    saveSettings({ base, config });
    pushConfig(config);
    clearCache();
    ed.cfg = rememberDecoded(config, (await decodeConfig(config, base)) || clean);
  } catch (_) { /* repli : elle sera retirée au prochain enregistrement */ }
}

async function loadConfig() {
  if (!detailEl.querySelector('#set-la')) return; // profil secondaire ou enfant : ni sources ni clés
  const token = ++ed.token;
  ed.loading = true;
  ed.error = '';
  ed.cfg = ed.cfg || {};
  try {
    const base = getBase();
    if (!base) { ed.loading = false; return; }
    const enc = getConfig();
    const decoded = enc ? await decodeConfig(enc, base) : null;
    if (token !== ed.token) return;
    ed.cfg = decoded || {};
    if (decoded) rememberSources(enc, decoded.sources);
    if (decoded && decoded.debrid) await dropServerDebridKey(decoded, enc, base);
    initSources(ed.cfg.sources);
    ed.loaded = !!decoded;
    if (enc && !decoded) ed.error = tr('Impossible de lire la configuration enregistrée (serveur injoignable ou clé de chiffrement différente).');
  } catch (_) {
    ed.error = tr('lastAddon est injoignable à cette adresse.');
  }
  if (token !== ed.token) return;
  ed.loading = false;
  if (state.kind === 'settings') rerender();
}

/**
 * `cat` : catégorie de l'adresse (#/settings/<cat>) ; sans elle, la première catégorie (sur téléphone : le menu seul).
 * `soft` (routeur) : déjà sur la page, on change seulement de panneau, sans tout recharger (clic du menu, Retour du téléphone).
 */
export async function showSettings(cat?: string | null, soft = false) {
  const known = !!cat && categories().some((c) => c.id === cat);
  if (soft && state.kind === 'settings' && detailEl.querySelector('.set-page')) {
    if (known) { if (cat !== view.cat || view.menuOnly) goCategory(cat, false); } else showMenu();
    return;
  }
  teardownFiche();
  state.kind = 'settings';
  view.cat = known ? cat : categories()[0]!.id;
  view.menuOnly = !known;
  view.pushed = false;
  document.title = tr('Réglages · Laststream');
  ed.loaded = false;
  ed.cfg = null;
  initSources([]);
  resetHouseholdList();
  detailEl.innerHTML = pageHTML(); // eslint-disable-line laststream/no-html-sink -- HTML de la page : libellés traduits, valeurs échappées par esc
  afterRender();
  const h1 = detailEl.querySelector('#svc-title');
  if (h1) (h1 as HTMLElement).focus({ preventScroll: true });
  mountLazyCards();
  if (isServerMode() && isMainProfile() && !isProfileLocked()) {
    refreshInvites();
    void refreshHouseholdInvites();
  }
  loadConfig();
}

// ---------- Lecture du formulaire ----------
function buildConfig(form: HTMLFormElement) {
  const cfg = JSON.parse(JSON.stringify(ed.cfg || {}));
  const f = form.elements as Json;
  // Langues : dérivées de la langue audio principale (« Audio et sous-titres »). VF/MULTI d'abord si le français est choisi,
  // VOSTFR accepté si les sous-titres sont activés, les autres langues toujours en dernier recours.
  const lp = getLangPrefs();
  const main = ['fr', 'en', 'es', 'de', 'it'].includes(lp.audio) ? lp.audio : 'original';
  cfg.languages = { preferred: [main, 'multi'], acceptVostfr: !!lp.subsOn, fallbackToOthers: true };
  // Résolution maximale seule réglable ; tailles et nombre de résultats : valeurs par défaut du serveur.
  cfg.resolutions = cfg.resolutions || {};
  delete cfg.resolutions.allowed;
  if (f.resMax && f.resMax.value) cfg.resolutions.max = f.resMax.value; else delete cfg.resolutions.max;
  delete cfg.size;
  delete cfg.maxResults;
  cfg.sources = serializeSources();
  cfg.onlyCached = isOn(f.onlyCached);
  // Les clés des débrideurs restent sur l'appareil (réglages ci-dessus) : la configuration serveur ne reçoit plus de clé.
  if (f.debridClear && isOn(f.debridClear)) delete cfg.debrid;
  // Plus de débrideur dans Laststream : les addons débrident eux-mêmes.
  delete cfg.onlyCached;
  delete cfg.debrid;
  return cfg;
}

const issuesText = (err: Json) => (err && err.issues && err.issues.length ? err.issues.join(' · ') : '');

async function encodeFromForm(form: HTMLFormElement) {
  const base = normalizeBase((form.elements as Json).base.value) || DEFAULT_BASE;
  const body = buildConfig(form);
  const config = await encodeConfig(body, getConfig() || undefined, base);
  return { base, config };
}

function showTests(kind: string, results: Json[]) {
  const box = detailEl.querySelector('#set-tests-' + kind);
  if (!box) return;
  box.innerHTML = results.length // eslint-disable-line laststream/no-html-sink -- résultats échappés par esc
    ? results.map((r: Json) => '<p class="set-test ' + (r.ok ? 'is-ok' : 'is-ko') + '"><strong>' + (r.ok ? '✓' : '✕') + '</strong> ' + esc(r.name) +
      (r.ok ? (r.note ? ' <em>' + esc(r.note) + '</em>' : '') : ' : ' + esc(r.error || tr('échec'))) + '</p>').join('')
    : '<p class="set-hint">' + tr('Rien à tester.') + '</p>';
}

async function runTest(kind: string, btn: HTMLButtonElement) {
  const form = detailEl.querySelector<HTMLFormElement>('#set-la');
  if (!form) return;
  const box = detailEl.querySelector('#set-tests-' + kind);
  if (box) box.innerHTML = '<p class="set-hint">' + tr('Test en cours…') + '</p>';
  btn.disabled = true;
  try {
    const { base, config } = await encodeFromForm(form);
    const res = await testConfig(config, base);
    const src = res.sources.filter((x) => x.type !== 'alldebrid');
    showTests('sources', src);
    applyTestResults(src);
  } catch (err) {
    if (box) box.innerHTML = '<p class="set-test is-ko">' + esc(issuesText(err) || tr('Test impossible : vérifie l’adresse et la configuration.')) + '</p>'; // eslint-disable-line laststream/no-html-sink -- message échappé par esc
  } finally {
    btn.disabled = false;
  }
}

/** « Serveur Laststream » s'applique tout de suite (l'application redémarre si le serveur change) ; « Mon propre serveur » attend « Enregistrer ». */
function chooseServerMode(mode: string) {
  if (mode === 'custom') { ed.srvMode = 'custom'; rerender(); return; }
  ed.srvMode = 'public';
  if (!switchServer({ mode: 'public' })) rerender();
}

/** Test d'un serveur perso : /health, message OK ou erreur. */
async function pingMessage(raw: string) {
  let base = '';
  try { base = normalizeBase(raw); } catch (err) { return (err as Error).message; }
  if (!base) return tr('Saisis l’adresse de ton serveur, par exemple http://192.168.1.20:7000.');
  return (await probeHealth(base, PUBLIC_PROBE_MS))
    ? tr('OK : lastAddon répond à cette adresse.')
    : tr('Erreur : serveur injoignable, ou ce n’est pas lastAddon. Vérifie l’adresse et que lastAddon tourne.');
}

/** Enregistrement automatique de la liste des sources (et de la qualité maximale) : même configuration chiffrée que
 * « Enregistrer », sans redessiner la page. Rien tant que la configuration enregistrée n'a pas été relue. */
async function autosaveSources() {
  const root = detailEl;
  const form = root.querySelector<HTMLFormElement>('#set-la');
  const base = getBase();
  const note = root.querySelector('#src-saved');
  const notReady = !form || !base || (getConfig() && !ed.loaded);
  if (notReady && note) note.textContent = ed.error || tr('Configuration pas encore chargée : réessaie dans un instant.');
  if (notReady) return;
  try {
    const body = buildConfig(form);
    body.sources = body.sources.filter((x: { type?: string; url?: string }) => x.type !== 'upstream' || x.url);
    const config = await encodeConfig(body, getConfig() || undefined, base);
    saveSettings({ base, config });
    pushConfig(config);
    clearCache();
    pruneCatalogsFor(body.sources);
    ed.cfg = Object.assign({}, ed.cfg, { sources: body.sources, resolutions: body.resolutions });
    if (note) note.textContent = tr('Enregistré à {time}.', { time: new Date().toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' }) });
  } catch (err) {
    if (note) note.textContent = tr('Enregistrement refusé :') + ' ' + (issuesText(err) || (err instanceof Error && err.message) || 'erreur');
  }
}

let autosaveTimer: number | undefined;
function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = window.setTimeout(() => { void autosaveSources(); }, 600);
}
setSourcesAutosave(scheduleAutosave);

async function save(form: HTMLFormElement) {
  const msg = detailEl.querySelector('#set-la-msg');
  if (msg) msg.textContent = tr('Enregistrement…');
  try {
    const choice = serverChoiceVisible() ? (ed.srvMode || getMode() || 'public') : null;
    if (choice === 'custom' && !(form.elements as Json).base.value.trim()) throw new Error(tr('Saisis l’adresse de ton serveur.'));
    const { base, config } = await encodeFromForm(form);
    if (choice) {
      // Serveur changé : l'application redémarre avec la config chiffrée de ce serveur.
      if (switchServer({ mode: choice, custom: choice === 'custom' ? base : undefined }, config)) return;
    } else {
      saveSettings({ base, config });
    }
    pushConfig(config);
    clearCache();
    pruneCatalogsFor(serializeSources());
    ed.cfg = rememberDecoded(config, await decodeConfig(config, base)) || ed.cfg;
    initSources(ed.cfg.sources);
    ed.loaded = true;
    ed.error = '';
    rerender();
    const m2 = detailEl.querySelector('#set-la-msg');
    if (m2) m2.textContent = tr('Configuration enregistrée.');
    toast(tr('Configuration enregistrée'));
  } catch (err) {
    if (msg) msg.textContent = tr('Enregistrement refusé :') + ' ' + (issuesText(err) || (err as Json)?.message || 'erreur');
  }
}

/** Après tout changement : aperçus à jour, mention « Enregistré », boutons de la télécommande resynchronisés. */
function afterChange() {
  refreshPreviews(detailEl);
  const saved = detailEl.querySelector('.set-saved');
  if (saved) saved.textContent = tr('Enregistré.');
  if (isTvDevice()) syncSteps(detailEl);
}

/** Choix segmenté : « Quand j'appuie sur Lire » (meilleure source d'office ou liste) et préréglage de qualité (plafond de résolution). */
function applySeg(group: HTMLElement, value: string) {
  const pref = group.dataset.setSeg;
  const desc = detailEl.querySelector('[data-seg-desc="' + pref + '"]');
  if (pref === 'autoplay') {
    setAutoplay(value === '1');
    setTimeout(pushPrefs, 0);
    if (desc) desc.textContent = startDesc(value === '1');
  } else if (pref === 'tv-width') {
    if (!(TV_WIDTHS as readonly string[]).includes(value)) return;
    setTvUiWidth(value as TvWidth);
  } else if (pref === 'perf') {
    // Propre à l'appareil, appliqué tout de suite (data-lite) ; les images déjà affichées gardent leur taille.
    setPerfMode(value as PerfMode);
    if (desc) desc.textContent = perfDesc();
  } else if (pref === 'quality') {
    const cap = capOfPreset(value);
    if (!cap) return;
    setResolutionCap(cap);
    syncQuality();
  } else return;
  setSeg(group, value);
  afterChange();
}

/** Le préréglage de qualité, sa légende et la liste « Résolution maximale » montrent le même plafond. */
function syncQuality() {
  const cap = getResolutionCap();
  const group = detailEl.querySelector('[data-set-seg="quality"]');
  const desc = detailEl.querySelector('[data-seg-desc="quality"]');
  const select = detailEl.querySelector<HTMLSelectElement>('[data-set-pref="max-resolution"]');
  const msg = detailEl.querySelector('#set-cap-msg');
  if (group) setSeg(group, qualityPresetOf(cap));
  if (desc) desc.textContent = qualityLine(cap, screenShortSide());
  if (select) select.value = cap;
  if (msg) msg.textContent = capStatus(cap);
}

/** Effet d'un interrupteur de lecture : même écriture qu'avant (préférences locales), puis synchronisation du compte. */
function applyToggle(pref: string, on: boolean) {
  // Mises à jour de l'interface : réglages propres à l'appareil, jamais envoyés au compte.
  if (pref === 'uiupdate-notify') { setUiUpdateNotify(on); return; }
  if (pref === 'tv-ui') { setTvMode(on); return; } // interface TV : propre à l'appareil, la page se recharge
  if (pref === 'owned-only') { void import('../mediaServers/owned').then((m) => m.setOwnedOnly(on)).catch(() => undefined); return; }
  if (pref === 'uiupdate-auto') { setUiUpdateAuto(on); return; }
  if (pref === 'push-recap') { void import('./settings-push').then((m) => m.togglePush(on)).catch(() => undefined); return; }
  if (pref === 'original-titles') { setOriginalTitles(on); location.reload(); return; } // titres déjà en cache : la page se recharge
  if (pref === 'ambient') { try { localStorage.setItem('laststream.ambient', on ? '1' : '0'); } catch (_) { /* stockage indisponible */ } return; }
  if (pref === 'peek-video') { setPeekVideoOn(on); return; }
  setTimeout(pushPrefs, 0);
  if (pref === 'autoplay') setAutoplay(on);
  else if (pref === 'skip-intro') setSkipPref('intro', on);
  else if (pref === 'skip-recap') setSkipPref('recap', on);
  else if (pref === 'skip-next') setSkipPref('nextEpisode', on);
  else if (pref === 'skip-filler') setSkipPref('filler', on);
  else if (pref === 'skip-late') setSkipPref('lateNight', on);
  else if (pref === 'hide-spoilers') setHideSpoilers(on);
  else if (pref.startsWith('sensitive-')) {
    const cat = pref.slice('sensitive-'.length) as Json;
    const sp = getSensitive();
    setSensitive({ ...sp, categories: on ? [...sp.categories, cat] : sp.categories.filter((c) => c !== cat) });
    // Première catégorie choisie : le modèle se télécharge tout de suite (sauf s'il est livré avec l'app), la première
    // lecture n'attend pas.
    if (on && !sp.categories.length) void import('../sensitive/bundled').then((m) => m.prefetchSensitiveModel()).catch(() => undefined);
  }
  else if (pref === 'trailer-autoplay') setTrailerAutoplay(on);
  else if (pref === 'dl-wifi' || pref === 'dl-after') applyDownloadToggle(pref, on);
  else if (pref === 'lang-subs' || pref === 'lang-learn') {
    setLangPrefs(pref === 'lang-subs' ? { subsOn: on } : { learn: on });
    syncLangRows();
  } else langRulesToggle(pref, on);
}

/** Les listes de langue des sous-titres et de la langue apprise se grisent avec leur interrupteur. */
function syncLangRows() {
  const lp = getLangPrefs();
  const subs = detailEl.querySelector<HTMLSelectElement>('[data-set-pref="lang-subtitles"]');
  const learn = detailEl.querySelector<HTMLSelectElement>('[data-set-pref="lang-learnlang"]');
  if (subs) subs.disabled = !lp.subsOn;
  if (learn) learn.disabled = !lp.learn;
}

// ---------- Événements (délégués, limités à la page) ----------
detailEl.addEventListener('click', async (e) => {
  const t = e.target;
  if (!(t instanceof Element) || !t.closest('.set-page')) return;
  const cat = t.closest<HTMLElement>('[data-set-cat]');
  if (cat) { e.preventDefault(); goCategory(cat.dataset.setCat as string); return; }
  if (t.closest('[data-set-menu]')) { e.preventDefault(); backToMenu(); return; }
  const more = t.closest('[data-set-more]');
  if (more) { e.preventDefault(); toggleMore(more); return; }
  const segBtn = t.closest<HTMLElement>('[data-set-seg] [data-val]');
  if (segBtn) { e.preventDefault(); applySeg(segBtn.closest<HTMLElement>('[data-set-seg]')!, segBtn.dataset.val as string); return; }
  const remoteBtn = t.closest('[data-remote-open]');
  if (remoteBtn) {
    void import('./remoteDialog').then((m) => m.openRemoteDialog(remoteBtn)).catch((err) => toastError(tr('Télécommande indisponible.'), err, 'telecommande'));
    return;
  }
  const tg = t.closest<HTMLButtonElement>('[data-set-toggle]');
  if (tg) {
    e.preventDefault();
    if (tg.disabled) return;
    const on = flip(tg);
    if (tg.dataset.setPref) applyToggle(tg.dataset.setPref, on);
    afterChange();
    return;
  }
  const swRow = t.closest('[data-sw-row]');
  if (swRow && !t.closest('button, a, input, select')) {
    const sw = swRow.querySelector<HTMLElement>('[data-set-toggle]');
    if (sw) sw.click();
    return;
  }
  if (t.closest('[data-set-ping]')) {
    const form = detailEl.querySelector<HTMLFormElement>('#set-la');
    const m = detailEl.querySelector('#set-la-msg');
    if (form && m) {
      const base = form.elements.namedItem('base') as HTMLInputElement;
      m.textContent = tr('Connexion en cours…');
      m.textContent = serverChoiceVisible() ? await pingMessage(base.value) : (await testServer(base.value)).message;
    }
    return;
  }
  const srvMode = t.closest<HTMLElement>('[data-set-srvmode]');
  if (srvMode) { e.preventDefault(); chooseServerMode(srvMode.dataset.setSrvmode as string); return; }
  // « Enregistrer » des Sources : tout s'enregistre déjà tout seul ; le bouton force l'enregistrement tout de suite et le confirme.
  const saveBtn = t.closest<HTMLButtonElement>('[data-src-save]');
  if (saveBtn) {
    e.preventDefault();
    clearTimeout(autosaveTimer);
    saveBtn.disabled = true;
    const note = detailEl.querySelector('#src-saved');
    if (note) note.textContent = tr('Enregistrement…');
    await autosaveSources();
    saveBtn.disabled = false;
    return;
  }
  const test = t.closest<HTMLButtonElement>('[data-set-test]');
  if (test) { e.preventDefault(); runTest(test.dataset.setTest as string, test); return; }
  if (t.closest('[data-set-bw]')) {
    e.preventDefault();
    const msg = detailEl.querySelector('#set-bw-msg');
    const btn = t.closest<HTMLButtonElement>('[data-set-bw]')!;
    btn.disabled = true;
    if (msg) msg.textContent = tr('Mesure en cours (3 s au plus)…');
    const kbps = await testBandwidthKbps();
    btn.disabled = false;
    if (msg) msg.textContent = kbps ? tr('Débit mesuré : {v} Mb/s (gardé 24 h).', { v: (kbps / 1000).toFixed(1).replace('.', ',') }) : tr('Mesure impossible : vérifie ta connexion.');
    return;
  }
  if (langRulesClick(t)) { e.preventDefault(); return; }
  if (t.closest('[data-set-login]')) { e.preventDefault(); openLogin(); return; }
  if (t.closest('[data-set-switch]')) { e.preventDefault(); openPicker(); return; }
  if (t.closest('[data-set-logout]')) { e.preventDefault(); await signOut(); location.hash = '#/'; location.reload(); return; }
  if (t.closest('[data-set-delete]')) { e.preventDefault(); const row = t.closest('.set-row'); void import('./account-delete').then((m) => m.openAccountDelete(row)); return; }
  if (t.closest('[data-set-clear]')) {
    e.preventDefault();
    clearCache();
    toast(tr('Cache vidé'));
  }
});

detailEl.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  if (!(t instanceof HTMLElement) || !t.closest('.set-page')) return;
  if (t instanceof HTMLSelectElement && t.name === 'resMax') { scheduleAutosave(); return; }
  const p = t.dataset.setPref;
  if (!p) return;
  setTimeout(afterChange, 0);
  setTimeout(pushPrefs, 0);
  if (p === 'lang-audio') setLangPrefs({ audio: t.value });
  else if (p === 'lang-audio2') setLangPrefs({ audio2: t.value });
  else if (p === 'lang-subtitles') setLangPrefs({ subs: t.value });
  else if (p === 'lang-learnlang') setLangPrefs({ learnLang: t.value });
  else if (langRulesChange(t)) { /* règles de langue par genre */ }
  else if (p === 'buffer-level') setBufferLevel(t.value as Json);
  else if (p === 'sensitive-mode') setSensitive({ ...getSensitive(), mode: t.value === 'hide' ? 'hide' : 'blur' });
  else if (p === 'bandwidth') setBandwidthSetting(t.value === 'auto' ? 'auto' : Number(t.value));
  else if (p === 'max-resolution') {
    setResolutionCap(t.value as Json);
    syncQuality();
  }
  else if (p === 'external-player') {
    if (playerOptions(detectPlatform()).some((o) => o.id === t.value && !o.disabled)) setExternalPlayer(t.value);
    syncPreferredPlayer();
  } else if (p === 'desktop-engine') {
    if (ENGINE_CHOICES.some(([c]) => c === t.value)) setDesktopEngine(t.value as Json);
  } else if (p === 'external-preferred') {
    if (playerOptions('ios').some((o) => o.id === t.value && isExternalChoice(o.id))) setPreferredExternal(t.value);
  }
  else if (p === 'uilang') {
    setLocaleSetting(t.value === 'auto' ? '' : t.value);
    toast(tr('Langue mise à jour : rechargement…'));
    setTimeout(() => location.reload(), 600);
  } else if (p === 'videolang') {
    setVideoLang(t.value);
    clearCache();
    toast(tr('Langue mise à jour : rechargement…'));
    setTimeout(() => location.reload(), 600);
  } else if (p === 'region') {
    setRegion(t.value);
    try { localStorage.removeItem('laststream.tvFilters'); } catch (_) { /* ignoré */ }
    clearCache();
    toast(tr('Région mise à jour : rechargement…'));
    setTimeout(() => location.reload(), 600);
  }
});

detailEl.addEventListener('submit', async (e) => {
  const target = e.target as Json;
  if (target && target.id === 'set-parental') {
    e.preventDefault();
    const pin = target.elements.pin.value.trim();
    const msg = detailEl.querySelector('#set-parental-msg')!;
    if (!/^\d{4}$/.test(pin)) { msg.textContent = tr('Le code compte 4 chiffres.'); return; }
    try {
      await saveProfile(auth.profile!.id, { pin });
      toast(tr('Code parental défini'));
      rerender();
    } catch (err) {
      msg.textContent = errorText(err);
    }
    return;
  }
  if (target && target.id === 'set-la') { e.preventDefault(); save(target); }
});

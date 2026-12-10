/* Page #/settings : lastAddon (schéma, clés, addons Stremio), lecture, apparence, région. */
import { rememberDecoded, rememberSources } from '../mediaServers/presence';
import { applyTestResults, boardSummaryHTML, initSources, serializeSources, setSourcesAutosave, sourcesHTML } from './settings-sources.js';
import { pruneCatalogsFor } from './addonCatalogSettings';
import { decodeConfig, encodeConfig, testConfig } from '../data/configApi';
import { testServer } from '../data/serverTest';
import { DEFAULT_BASE, getBase, getConfig, getCustom, getMode, isAndroidApp, isConfigured, normalizeBase, saveSettings } from '../data/config';
import { laststreamBase, PUBLIC_PROBE_MS, probeHealth, serverChoiceVisible, switchServer } from '../data/serverMode';
import { clearCache } from '../data/transport';
import {
  BANDWIDTH_PRESETS_MBPS, getUiUpdateAuto, getUiUpdateNotify, setUiUpdateAuto, setUiUpdateNotify, getAutoplay, getBandwidthSetting, getRegion, getSkipPref, getHideSpoilers, setHideSpoilers, getVideoLangSetting, REGIONS, VIDEO_LANGS, setVideoLang,
  setAutoplay, setBandwidthSetting, getResolutionCap, setResolutionCap, RESOLUTION_CAPS, setRegion, setSkipPref, getTrailerAutoplay, setTrailerAutoplay,
  getPreferredExternal, setExternalPlayer, setPreferredExternal, getDesktopEngine, setDesktopEngine,
} from '../data/prefs';
import { getSensitive, setSensitive, SENSITIVE_CATEGORIES } from '../data/sensitivePrefs';
import { testBandwidthKbps, readStoredBandwidth } from '../data/sources';
import { capHeightOf, capLabel, screenShortSide } from '../sources/resolutionCap';
import { getBufferLevel, setBufferLevel } from '../player/bufferLevel';
import { currentPlayer, detectPlatform, isExternalChoice, playerOptions } from '../player/external';
import { shellHasLibvlc } from '../player/shell';
import { getLangPrefs, LANG_CHOICES, LANG_MAIN, LANG_NONE, LANG_VO, setLangPrefs } from '../data/langPrefs';
import { langRulesCard, langRulesChange, langRulesClick, langRulesToggle } from './settings-langrules';
import { userStore } from '../data/userStore';
import { auth, canAdmin, isKidProfile, isMainProfile, isProfileLocked, isServerMode, parentalCodeMissing, pushConfig, pushPrefs, saveProfile, signOut } from '../data/auth';
import { errorText, openLogin, openPicker } from './auth-ui.js';
import { creditsLinkHTML } from './credits';
import { homePanelHTML } from './homeprefs';
import { updateSupported } from '../data/appUpdate';
import { tvPanelHTML } from './settingsTv';
import { appearancePanel } from './settings-appearance';
import { invitesCard, refreshInvites } from './invites.js';
import { migrationCard } from './migration.js';
import { householdInvitesCard, refreshHouseholdInvites, resetHouseholdList } from './household.js';
import {
  CATEGORIES, card, fieldRow, flip, isOn, navHTML, panelHTML, rowHTML, switchRow,
} from './settings-ui';
import { bindSettingsNav, syncNav } from './settings-nav';
import { detailEl, toast, toastError } from './dom.js';
import { ambientOn } from './constants';
import { esc } from './util';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments';
import { applyDownloadToggle, downloadsStorageCard } from './settings-downloads';
import { state } from './state.js';
import { t as tr, availableLocales, getLocaleSetting, setLocaleSetting } from '../i18n';


/**
 * État de la page : configuration en cours d'édition (secrets masqués) et configuration chiffrée de départ. Les clés des
 * services ne se règlent plus ici mais dans l'administration (Plateforme > Clés des services) ; celles déjà enregistrées
 * dans le compte restent dans la configuration (le serveur s'en sert en dernier recours).
 */
const ed = { cfg: null, loaded: false, error: '', loading: false, token: 0 };

const stackInput = (label, desc, attrs) => fieldRow(label, desc, (id) => '<input class="set-input" id="' + id + '" ' + attrs + '>', { stack: true });
const msgP = (id, text) => '<p class="set-msg" id="' + id + '" role="status">' + esc(text || '') + '</p>';
const actions = (inner) => '<div class="set-actions">' + inner + '</div>';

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
  const p = userStore.currentProfile();
  const lib = userStore.getLibrary().length;
  const data = card(tr('Données de ce navigateur'), rowHTML(tr('Bibliothèque'), tr('Titres gardés pour le profil « {name} » dans ce navigateur.', { name: p.name }), () => '<span class="set-val">' + tr('{lib} titre(s)', { lib }) + '</span>') +
    rowHTML(tr('Vider le cache'), tr('Supprime les réponses mémorisées du catalogue ; rien d’autre n’est effacé.'), () => '<button type="button" class="btn btn-ghost btn-sm" data-set-clear>' + tr('Vider le cache') + '</button>'));
  if (!isServerMode()) {
    return card(tr('Compte'), '<p class="set-hint">' + (auth.status === 'offline'
      ? tr('lastAddon est injoignable : la bibliothèque et la progression restent dans ce navigateur.')
      : tr('La bibliothèque et la progression restent dans ce navigateur. Un compte lastAddon les garde sur ton serveur, avec des profils.')) + '</p>' +
      actions('<button type="button" class="btn btn-primary" data-set-login>' + tr('Se connecter ou créer un compte') + '</button>')) + data + migrationCard();
  }
  const pr = auth.profile;
  // Billets, invitations du foyer, import et changement de profil : réservés au profil principal (ni profil du foyer, ni session verrouillée).
  const owner = isMainProfile() && !isProfileLocked();
  return card(tr('Compte et profils'),
    rowHTML(tr('Connecté en tant que'), '', () => '<span class="set-val">' + esc(auth.username) + '</span>') +
    rowHTML(tr('Profil actif'), pr.isKid ? tr('Profil enfant') : '', () => '<span class="set-val">' + esc(pr.name) + '</span>' +
      (owner ? '<button type="button" class="btn btn-ghost btn-sm" data-set-switch>' + tr('Changer de profil') + '</button>' : '')) +
    rowHTML(tr('Session'), '', () => '<button type="button" class="btn btn-ghost btn-sm" data-set-logout>' + tr('Se déconnecter') + '</button>') +
    (owner && !auth.isOwner ? rowHTML(tr('Supprimer le compte'), '', () => '<button type="button" class="btn btn-ghost btn-sm sub-danger" data-set-delete>' + tr('Supprimer') + '</button>') : '')) + '<div data-bill-slot></div>' + parentalCard() + adminCard() +
    // Trakt (LAST-1684) : propre à chaque profil, y compris les profils du foyer.
    '<div data-sync-slot></div>' +
    // Notifications push de cet appareil (LAST-1701), carte chargée à la demande (settings-push.ts).
    '<div data-push-slot></div>' +
    (owner ? invitesCard() + householdInvitesCard() : '') + data +
    (owner ? migrationCard() : '');
}

/** Langue de l'interface : « Automatique » (langue du navigateur) ou une des langues disponibles, nommée dans sa propre langue. */
function uiLangCard() {
  const cur = getLocaleSetting();
  const opts = availableLocales().map((l) => [l.code, l.name]).sort((a, b) => a[1].localeCompare(b[1]));
  return card(tr('Interface'), fieldRow(tr('Langue de l’interface'), tr('Langue des menus et des textes de Laststream. En automatique, celle de ton navigateur.'), (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="uilang"><option value="auto"' + (!cur ? ' selected' : '') + '>' + esc(tr('Automatique')) + '</option>' +
    opts.map(([c, n]) => '<option value="' + esc(c) + '" lang="' + esc(c) + '"' + (cur === c ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select>'));
}

function regionPanel() {
  const r = getRegion();
  const vl = getVideoLangSetting();
  return uiLangCard() + card(tr('Région'), fieldRow(tr('Pays'), tr('Disponibilités en streaming, classification par âge et sorties selon le pays.'), (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="region">' + REGIONS.map((x) => '<option value="' + x.code + '"' + (x.code === r.code ? ' selected' : '') + '>' + esc(x.label) + '</option>').join('') + '</select>')) +
    card(tr('Bandes-annonces et synopsis'), fieldRow(tr('Langue'), tr('Les vidéos dans cette langue passent en premier, puis l’anglais.'), (id) =>
      '<select class="set-input" id="' + id + '" data-set-pref="videolang"><option value="auto"' + (vl === 'auto' ? ' selected' : '') + '>' + tr('Automatique (selon la région)') + '</option>' +
      VIDEO_LANGS.map(([c, l]) => '<option value="' + c + '"' + (vl === c ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>'));
}

/** Libellés du plafond de résolution (ODY-236). */
const CAP_LABELS = { auto: tr('Automatique (selon l’écran)'), '720p': '720p', '1080p': tr('1080p · Full HD'), '1440p': '1440p · 2K', '2160p': '2160p · 4K' };
/** Ligne d'état sous le réglage : plafond en vigueur (écran détecté en automatique). */
function capStatus(cap) {
  const h = capHeightOf(cap, screenShortSide());
  if (cap !== 'auto') return tr('Plafond : {h}.', { h: capLabel(h) });
  return h === null ? tr('Écran non détecté : aucun plafond.') : tr('Écran détecté : {screenShortSide} px de hauteur → plafond {h}.', { screenShortSide: screenShortSide(), h: capLabel(h) });
}

/** Mises à jour de l'interface (Windows et web) : réglages locaux à l'appareil. Absents sur Android, qui a sa propre bannière. */
function uiUpdateCard() {
  if (updateSupported()) return '';
  return card(tr('Mises à jour de l’interface'),
    switchRow(tr('Prévenir des mises à jour de l’interface'), tr('Affiche une bannière en bas quand une nouvelle version est disponible.'), getUiUpdateNotify(), 'data-set-pref="uiupdate-notify"') +
    switchRow(tr('Mettre à jour automatiquement quand l’app est inactive'), tr('Recharge l’interface après 5 minutes sans interaction, hors lecture et plein écran.'), getUiUpdateAuto(), 'data-set-pref="uiupdate-auto"'));
}

// ---- Lecteur par appareil (hors synchronisation du compte) ----
const WEB_PLAYER_DESC = tr('Le lecteur intégré lit la plupart des formats ; la playlist .m3u s’ouvre dans ton lecteur habituel.');
/** Description de la ligne « Lecteur » selon la plateforme où tourne l'app. */
const PLAYER_DESC = {
  ios: tr('Les liens débridés en MKV ne se lisent pas dans Safari : ouvre-les dans une app comme VLC ou Infuse.'),
  shell: tr('Le lecteur intégré lit tout ; VLC ou ton lecteur par défaut s’ouvrent à côté de Laststream.'),
  'android-app': tr('Le lecteur intégré (libVLC) lit tout.'),
  web: WEB_PLAYER_DESC,
  'web-android': WEB_PLAYER_DESC,
};

/** Carte « Lecteur sur cet appareil » : les options de la plateforme. Une option grisée affiche son motif entre parenthèses. */
function playerCardHTML(platform) {
  const cur = currentPlayer(platform);
  const opts = playerOptions(platform).map((o) => '<option value="' + o.id + '"' + (o.disabled ? ' disabled' : '') + (o.id === cur ? ' selected' : '') + '>' +
    esc(o.disabled && o.hint ? o.label + ' (' + o.hint + ')' : o.label) + '</option>').join('');
  return card(tr('Lecteur sur cet appareil'), fieldRow(tr('Lecteur'), PLAYER_DESC[platform], (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="external-player">' + opts + '</select>'), { attrs: 'data-player-card' });
}

/** Moteurs de lecture de la coque Windows et de l'app Android : libellés des choix (réglage « laststream.desktopEngine »). */
const ENGINE_CHOICES = [['auto', tr('Automatique')], ['mpv', 'mpv'], ['libvlc', tr('VLC intégré')]];

/** APK avec mpv (LAST-1755) : test sans charger Capacitor dans ce module. */
const androidHasMpv = () => { try { return !!globalThis.Capacitor?.isPluginAvailable?.('LaststreamMpv'); } catch (_) { return false; } };

/**
 * Carte « Moteur de lecture » : dans la coque Windows qui annonce libVLC (ancienne coque : mpv seul), et dans l'app Android avec mpv
 * (VLC y est l'ancien lecteur natif).
 */
function engineCardHTML(platform) {
  const android = platform === 'android-app' && androidHasMpv();
  if (!android && (platform !== 'shell' || !shellHasLibvlc())) return '';
  const cur = getDesktopEngine();
  const desc = android
    ? tr('Automatique : mpv, avec toutes les fonctions du lecteur, puis l’ancien lecteur VLC si la vidéo ne démarre pas. Appliqué à la prochaine lecture.')
    : tr('Automatique : mpv, puis VLC si la vidéo ne démarre pas. Appliqué à la prochaine lecture.');
  return card(tr('Moteur de lecture'), fieldRow(tr('Moteur'), desc, (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="desktop-engine">' +
    ENGINE_CHOICES.map(([c, l]) => '<option value="' + c + '"' + (c === cur ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select>'), { attrs: 'data-engine-card' });
}

/** Lecteur externe préféré, proposé sur iPhone et iPad quand le lecteur est « auto » : les schémas d'applis, sans « intégré ». */
function preferredCardHTML() {
  const pref = getPreferredExternal();
  const opts = playerOptions('ios').filter((o) => isExternalChoice(o.id))
    .map((o) => '<option value="' + o.id + '"' + (o.id === pref ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('');
  return card(tr('Lecteur externe'), fieldRow(tr('Lecteur externe préféré'), tr('Utilisé quand une source ne peut pas être lue dans Safari.'), (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="external-preferred">' + opts + '</select>'), { attrs: 'data-player-pref' });
}

const showPreferredPlayer = (platform) => platform === 'ios' && currentPlayer(platform) === 'auto';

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

/** Téléphone télécommande (LAST-1690) : comptes du serveur seulement (l'appairage passe par le compte de l'écran). */
function remoteCardHTML() {
  if (!isServerMode()) return '';
  return card(tr('Télécommande'), rowHTML(tr('Piloter avec mon téléphone'), tr('Un QR code à scanner : ton téléphone devient la télécommande de cet écran, sans compte à saisir.'),
    () => '<button type="button" class="btn btn-ghost btn-sm" data-remote-open>' + tr('Afficher le QR code') + '</button>') +
    rowHTML(tr('Connecter un appareil'), tr('Une TV ou un ordinateur affiche un QR code sur sa page de connexion : scanne-le, ou saisis son code.'), () => '<a class="btn btn-ghost btn-sm" href="#/appareil">' + tr('Saisir un code') + '</a>'));
}

function playbackPanel() {
  const platform = detectPlatform();
  const bw = getBandwidthSetting();
  const stored = readStoredBandwidth();
  const mbps = stored && stored.expiresAt > Date.now() ? (stored.kbps / 1000).toFixed(1).replace('.', ',') + ' Mb/s' : '';
  return card(tr('Lancement'), switchRow(tr('Lancer la meilleure source'), tr('Démarre la lecture sans passer par la liste des sources.'), getAutoplay(), 'data-set-pref="autoplay"') +
    switchRow(tr('Lancer automatiquement après la bande-annonce'), tr('Sur la fiche d’un titre, la bande-annonce se lance puis enchaîne sur la lecture.'),
      getTrailerAutoplay(isKidProfile()), 'data-set-pref="trailer-autoplay"') +
    // Propre à l'appareil (données mobiles, TV modeste) : jamais envoyé au compte.
    switchRow(tr('Bandes-annonces en fond'), tr('Aperçus vidéo muets au survol d’une affiche, sur l’accueil et derrière la fiche. Toujours coupés en économie de données.'),
      ambientOn(), 'data-set-pref="ambient"')) +
    playerCardHTML(platform) + (showPreferredPlayer(platform) ? preferredCardHTML() : '') + engineCardHTML(platform) + remoteCardHTML() +
    card(tr('Résolution'),
      fieldRow(tr('Résolution maximale'), tr('La source choisie d’office, en lecture comme en téléchargement, ne dépasse pas ce plafond tant qu’une source plus légère existe (moins de données). Tu peux toujours choisir une autre source à la main.'), (id) =>
        '<select class="set-input" id="' + id + '" data-set-pref="max-resolution">' + RESOLUTION_CAPS.map((c) => '<option value="' + c + '"' + (c === getResolutionCap() ? ' selected' : '') + '>' + esc(CAP_LABELS[c]) + '</option>').join('') + '</select>') +
      msgP('set-cap-msg', capStatus(getResolutionCap()))) +
    card(tr('Connexion'),
      fieldRow(tr('Débit de ma connexion'), tr('Sert à choisir une source que ta connexion peut lire.'), (id) =>
        '<select class="set-input" id="' + id + '" data-set-pref="bandwidth"><option value="auto"' + (bw === 'auto' ? ' selected' : '') + '>' + tr('Automatique (mesure)') + '</option>' +
        BANDWIDTH_PRESETS_MBPS.map((n) => '<option value="' + n + '"' + (bw === n ? ' selected' : '') + '>' + n + ' Mb/s</option>').join('') + '</select>') +
      rowHTML(tr('Mesurer maintenant'), '', () => '<button type="button" class="btn btn-ghost btn-sm" data-set-bw>' + tr('Tester ma connexion') + '</button>') +
      msgP('set-bw-msg', mbps ? tr('Dernière mesure : {mbps}', { mbps }) : '')) +
    card(tr('Mémoire tampon'),
      fieldRow(tr('Taille de la mémoire tampon'), tr('Sur cet appareil. Un tampon plus grand évite les saccades de chargement sur une source lente, mais utilise plus de mémoire et, sur Android, retarde le démarrage et les sauts de quelques secondes (jusqu’à 30 s en Maximum). Appliqué à la prochaine lecture.'), (id) =>
        '<select class="set-input" id="' + id + '" data-set-pref="buffer-level">' + BUFFER_CHOICES.map(([c, l]) => '<option value="' + c + '"' + (c === getBufferLevel() ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select>')) +
    card(tr('Séries et épisodes'),
      switchRow(tr('Passer l’intro'), tr('Saute le générique d’ouverture quand il est repéré.'), getSkipPref('intro'), 'data-set-pref="skip-intro"') +
      switchRow(tr('Passer le récapitulatif'), tr('Saute le « précédemment » quand il est repéré.'), getSkipPref('recap'), 'data-set-pref="skip-recap"') +
      switchRow(tr('Enchaîner l’épisode suivant'), tr('Lance l’épisode suivant à la fin du générique.'), getSkipPref('nextEpisode'), 'data-set-pref="skip-next"') +
      switchRow(tr('Rappel tard le soir'), tr('Tard le soir, l’épisode suivant ne se lance pas tout seul : la carte dit à quelle heure il finirait et te demande si tu continues.'), getSkipPref('lateNight'), 'data-set-pref="skip-late"') +
      switchRow(tr('Passer les épisodes filler (anime)'), tr('L’enchaînement et « prochain non vu » sautent les épisodes filler et récap repérés. Ils restent lançables à la main.'), getSkipPref('filler'), 'data-set-pref="skip-filler"') +
      switchRow(tr('Masquer les spoilers'), tr('Floute le résumé et l’image des épisodes que tu n’as pas encore vus. « Révéler » les affiche.'), getHideSpoilers(), 'data-set-pref="hide-spoilers"')) +
    sensitiveCard() +
    downloadsStorageCard();
}

/** Floutage des scènes sensibles (LAST-1736) : désactivé par défaut, une catégorie à la fois, propre au profil. */
const SENSITIVE_ROWS = {
  nudity: () => [tr('Nudité'), tr('Corps nus, scènes de sexe.')],
  suggestive: () => [tr('Scènes suggestives'), tr('Sous-vêtements, maillots, scènes de lit sans nudité.')],
  blood: () => [tr('Sang et blessures'), tr('Plaies, sang, scènes gore.')],
  monster: () => [tr('Monstres'), tr('Créatures et visages effrayants.')],
};
function sensitiveCard() {
  const sp = getSensitive();
  const rows = SENSITIVE_CATEGORIES.map((c) => {
    const [label, desc] = SENSITIVE_ROWS[c]();
    return switchRow(label, desc, sp.categories.includes(c), 'data-set-pref="sensitive-' + c + '"');
  }).join('');
  const mode = fieldRow(tr('Masquage'), tr('Flouter garde les couleurs et les formes ; cacher remplace l’image par du noir.'), (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="sensitive-mode"><option value="blur"' + (sp.mode === 'blur' ? ' selected' : '') + '>' + esc(tr('Flouter')) + '</option>' +
    '<option value="hide"' + (sp.mode === 'hide' ? ' selected' : '') + '>' + esc(tr('Cacher')) + '</option></select>');
  return card(tr('Scènes sensibles'), rows + mode, {
    desc: tr('Pendant la lecture, l’image est analysée sur ton appareil et floutée dès qu’une scène choisie apparaît. Rien n’est envoyé. Le modèle (31 Mo) se télécharge une seule fois, dès que tu actives une catégorie.'),
  });
}

const langOptions = (value, extra) => extra.map(([c, l]) => [c, l]).concat(LANG_CHOICES).map(([c, l]) => '<option value="' + c + '"' + (c === value ? ' selected' : '') + '>' + esc(l) + '</option>').join('');
const langSelect = (pref, value, extra, disabled) => (id) => '<select class="set-input" id="' + id + '" data-set-pref="' + pref + '"' + (disabled ? ' disabled' : '') + '>' + langOptions(value, extra) + '</select>';

/** Niveaux de la mémoire tampon : valeurs du contrat partagé (voir player/bufferLevel.ts). */
const BUFFER_CHOICES = [['standard', tr('Standard')], ['large', tr('Grand')], ['max', tr('Maximum')]];

/** Langues audio et sous-titres du profil : appliquées au démarrage de chaque lecture (voir player/langPolicy.ts). */
function audioPanel() {
  const lp = getLangPrefs();
  return card(tr('Langue audio'),
    fieldRow(tr('Langue audio principale'), tr('La piste utilisée en priorité. Dans cette langue, seuls les sous-titres forcés restent affichés.'), langSelect('lang-audio', lp.audio, [])) +
    fieldRow(tr('Langue audio secondaire'), tr('Utilisée quand la principale manque dans la source. « Version originale » prend la langue d’origine du titre.'), langSelect('lang-audio2', lp.audio2, [[LANG_VO, tr('Version originale')], [LANG_NONE, tr('Aucune')]]))) +
    card(tr('Sous-titres'),
      switchRow(tr('Sous-titres hors langue principale'), tr('Les active quand l’audio n’est pas dans la langue principale.'), lp.subsOn, 'data-set-pref="lang-subs"') +
      fieldRow(tr('Langue des sous-titres'), tr('Pistes du fichier d’abord, puis sous-titres externes.'), langSelect('lang-subtitles', lp.subs, [[LANG_MAIN, tr('Identique à la langue principale')]], !lp.subsOn)), { attrs: 'data-lang-subs-card' }) +
    card(tr('Apprendre une langue'),
      switchRow(tr('Mode apprentissage'), tr('Audio dans la langue apprise quand elle existe, avec deux sous-titres : la langue apprise en haut, en karaoké, et ta langue dessous. Touche un mot pour sa traduction, il rejoint ton carnet de révisions.'), lp.learn, 'data-set-pref="lang-learn"') +
      fieldRow(tr('Langue apprise'), '', langSelect('lang-learnlang', lp.learnLang, [], !lp.learn)) +
      '<div class="set-row"><a class="btn btn-ghost" href="#/mots">' + tr('Mon carnet de mots et révisions') + '</a></div>') +
    langRulesCard();
}

/** Choix du serveur (Android et pages servies par lastAddon) : Laststream par défaut, ou un serveur perso. */
function serverChoiceHTML() {
  const mode = ed.srvMode || getMode() || 'public';
  const laststream = laststreamBase();
  const btn = (id, label) => '<button type="button" class="btn ' + (mode === id ? 'btn-primary' : 'btn-ghost') + ' btn-sm" data-set-srvmode="' + id + '" aria-pressed="' + (mode === id) + '">' + label + '</button>';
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
  return card(tr('Adresse'), choice ? serverChoiceHTML() : stackInput(tr('Adresse du serveur'), tr('Le serveur qui fournit le catalogue, les notes, la TV et les sources.'),
    'type="url" name="base" value="' + esc(base) + '" placeholder="http://localhost:7000"') +
    actions('<button type="button" class="btn btn-ghost btn-sm" data-set-ping>' + tr('Tester l’adresse') + '</button>'));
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
    '<p class="set-hint src-saved" id="src-saved" role="status">' + tr('Enregistré tout seul : pas besoin de bouton « Enregistrer ».') + '</p>',
  { desc: tr('Ta médiathèque (dossier, NAS, Plex, Jellyfin…) et tes extensions Stremio. Ton débrideur se règle dans l’extension elle-même.') }) +
    '<section id="tv-sources" class="src-tv" aria-labelledby="tv-sources-h"><h3 class="src-tv-h" id="tv-sources-h">' + tr('TV et chaînes') + '</h3>' +
    '<p class="set-hint">' + tr('Elles ne servent pas aux films et séries : elles remplissent l’onglet TV.') + '</p>' + tvPanelHTML() + '</section>' +
    card(tr('Préférences de lecture'),
      fieldRow(tr('Qualité maximale'), tr('Les sources au-dessus de cette qualité sont masquées.'), (id) => '<select class="set-input" id="' + id + '" name="resMax">' +
        maxChoices.map(([v, l]) => '<option value="' + v + '"' + ((res.max || '') === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>'));
}

function serverFormHTML(cats) {
  const status = ed.loading ? tr('Chargement de la configuration…') : ed.error ? ed.error : ed.loaded ? tr('Configuration chargée.') : isConfigured() ? '' : tr('Aucune configuration enregistrée : renseigne l’adresse puis enregistre.');
  const cat = (id) => cats.find((c) => c.id === id);
  return '<form id="set-la" class="set-form" autocomplete="off">' +
    panelHTML(cat('server'), tr('Adresse du serveur. Les clés des services se règlent dans l’administration.'), serverPanelInner()) +
    panelHTML(cat('sources'), tr('Tout ce que Laststream peut lire, au même endroit : tes films, tes extensions et tes chaînes TV.'), sourcesPanelInner()) +
    '<div class="set-savebar"><div class="set-savebar-t">' + msgP('set-la-msg', status) +
    '<p class="set-note">' + tr('Les clés sont chiffrées par le serveur ; ce navigateur ne garde que la configuration chiffrée.') + '</p></div>' +
    '<button type="submit" class="btn btn-primary">' + tr('Enregistrer') + '</button></div></form>';
}

const PANEL_DESC = {
  account: tr('Ton compte, ton profil actif et les données gardées dans ce navigateur.'),
  appearance: tr('Thème et couleur d’accent de l’application.'),
  region: tr('Pays, disponibilités et langue des bandes-annonces.'),
  playback: tr('Lancement des sources, connexion et enchaînement des épisodes.'),
  audio: tr('Langues de l’audio et des sous-titres, appliquées au début de chaque lecture sur ce profil.'),
  home: tr('Ce qui est proposé, ou non, sur l’accueil de ce profil.'),
};

let activeCat = 'account';
let lockUntil = 0;

function categories() {
  // Session verrouillée (profil invité au foyer) : pas d'extensions (Sources) ni de serveur lastAddon.
  const main = isMainProfile() && !isKidProfile() && !isProfileLocked();
  return CATEGORIES.filter((c) => (c.id !== 'home' || !isKidProfile()) && (main || (c.id !== 'server' && c.id !== 'sources')));
}

/** Pastilles du menu : uniquement des états réels (serveur injoignable ou non configuré). */
function navBadges() {
  return ed.error || !isConfigured() ? { server: ed.error ? tr('serveur injoignable') : tr('configuration manquante') } : {};
}

function pageHTML() {
  const cats = categories();
  const cat = (id) => cats.find((c) => c.id === id);
  if (!cat(activeCat)) activeCat = cats[0].id;
  const panels = [
    panelHTML(cat('account'), PANEL_DESC.account, accountPanel() + uiUpdateCard()),
    panelHTML(cat('appearance'), PANEL_DESC.appearance, appearancePanel()),
    panelHTML(cat('region'), PANEL_DESC.region, regionPanel()),
    panelHTML(cat('playback'), PANEL_DESC.playback, playbackPanel()),
    panelHTML(cat('audio'), PANEL_DESC.audio, audioPanel()),
    cat('home') ? panelHTML(cat('home'), PANEL_DESC.home, homePanelHTML()) : '',
    cat('server') ? serverFormHTML(cats) : '',
  ].join('');
  return topBar(false) +
    '<article class="svc-page set-page" aria-labelledby="svc-title"><header class="set-head">' +
    '<p class="set-eyebrow">Laststream</p><h1 class="set-title" id="svc-title" tabindex="-1">' + tr('Réglages') + '</h1></header>' +
    '<div class="set-layout">' + navHTML(cats, activeCat, navBadges()) + '<div class="set-main">' + panels + '</div></div><p class="set-foot">' + creditsLinkHTML() + '</p></article>';
}

function setActive(id) {
  activeCat = id;
  syncNav(detailEl, id);
}

bindSettingsNav(detailEl, (id) => goCategory(id));

/** Ancre : active la catégorie tout de suite (sans attendre le défilement) et amène son panneau en haut. */
export function goCategory(id) {
  const panel = detailEl.querySelector('#set-p-' + id);
  if (!panel) return;
  setActive(id);
  lockUntil = Date.now() + 800;
  if (typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  panel.focus({ preventScroll: true });
}

/** Scrollspy : la catégorie active est celle du dernier panneau dont le haut a passé la ligne de lecture. */
export function syncActiveCategory() {
  if (state.kind !== 'settings' || Date.now() < lockUntil) return;
  const panels = Array.from(detailEl.querySelectorAll('.set-panel'));
  if (!panels.length) return;
  let cur = panels[0];
  panels.forEach((p) => { if (p.getBoundingClientRect().top <= 140) cur = p; });
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = panels[panels.length - 1];
  if (cur.dataset.cat !== activeCat) setActive(cur.dataset.cat);
}

let spyFrame = 0;
window.addEventListener('scroll', () => {
  if (state.kind !== 'settings' || spyFrame) return;
  spyFrame = requestAnimationFrame(() => { spyFrame = 0; syncActiveCategory(); });
}, { passive: true });
function rerender() {
  const scroll = window.scrollY;
  detailEl.innerHTML = pageHTML();
  mountLazyCards();
  window.scrollTo(0, scroll);
}

/** Module de la carte « Ma médiathèque », une fois chargé : la carte est alors posée dès le rendu de la page. */
let mediaCards = null;

/**
 * Cartes chargées à la demande (hors budget de démarrage) : « Abonnement de soutien » et « Ma médiathèque ».
 * À rappeler après CHAQUE rendu de la page : `rerender()` remplace tout le contenu, emplacements compris. Sans cela,
 * la carte des serveurs de médias disparaissait dès que la configuration du serveur finissait de charger (LAST-1675).
 */
function mountLazyCards() {
  if (isServerMode()) void import('./subscribe-ui.js').then((m) => m.refreshBillingCard()).catch(() => undefined);
  if (isServerMode()) void import('./syncTrakt').then((m) => m.mountSyncCard()).catch(() => undefined);
  if (isServerMode()) void import('./settings-push').then((m) => m.mountPushCard()).catch(() => undefined);
  if (!detailEl.querySelector('#ms-card')) return;
  void import('./settings-media.js').then((m) => { mediaCards = m; m.mountMediaServers(); }).catch(() => undefined);
}

/** Efface la clé de débrideur résiduelle de la configuration serveur (jamais affichée), sans toucher au reste. */
async function dropServerDebridKey(decoded, enc, base) {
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

export async function showSettings() {
  teardownFiche();
  state.kind = 'settings';
  activeCat = 'account';
  document.title = tr('Réglages · Laststream');
  ed.loaded = false;
  ed.cfg = null;
  initSources([]);
  resetHouseholdList();
  detailEl.innerHTML = pageHTML();
  const h1 = detailEl.querySelector('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
  mountLazyCards();
  if (isServerMode() && isMainProfile() && !isProfileLocked()) {
    refreshInvites();
    void refreshHouseholdInvites();
  }
  loadConfig();
}

// ---------- Lecture du formulaire ----------
function buildConfig(form) {
  const cfg = JSON.parse(JSON.stringify(ed.cfg || {}));
  const f = form.elements;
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

const issuesText = (err) => (err && err.issues && err.issues.length ? err.issues.join(' · ') : '');

async function encodeFromForm(form) {
  const base = normalizeBase(form.elements.base.value) || DEFAULT_BASE;
  const body = buildConfig(form);
  const config = await encodeConfig(body, getConfig() || undefined, base);
  return { base, config };
}

function showTests(kind, results) {
  const box = detailEl.querySelector('#set-tests-' + kind);
  if (!box) return;
  box.innerHTML = results.length
    ? results.map((r) => '<p class="set-test ' + (r.ok ? 'is-ok' : 'is-ko') + '"><strong>' + (r.ok ? '✓' : '✕') + '</strong> ' + esc(r.name) +
      (r.ok ? (r.note ? ' <em>' + esc(r.note) + '</em>' : '') : ' : ' + esc(r.error || tr('échec'))) + '</p>').join('')
    : '<p class="set-hint">' + tr('Rien à tester.') + '</p>';
}

async function runTest(kind, btn) {
  const form = detailEl.querySelector('#set-la');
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
    if (box) box.innerHTML = '<p class="set-test is-ko">' + esc(issuesText(err) || tr('Test impossible : vérifie l’adresse et la configuration.')) + '</p>';
  } finally {
    btn.disabled = false;
  }
}

/** « Serveur Laststream » s'applique tout de suite (l'application redémarre si le serveur change) ; « Mon propre serveur » attend « Enregistrer ». */
function chooseServerMode(mode) {
  if (mode === 'custom') { ed.srvMode = 'custom'; rerender(); return; }
  ed.srvMode = 'public';
  if (!switchServer({ mode: 'public' })) rerender();
}

/** Test d'un serveur perso : /health, message OK ou erreur. */
async function pingMessage(raw) {
  let base = '';
  try { base = normalizeBase(raw); } catch (err) { return err.message; }
  if (!base) return tr('Saisis l’adresse de ton serveur, par exemple http://192.168.1.20:7000.');
  return (await probeHealth(base, PUBLIC_PROBE_MS))
    ? tr('OK : lastAddon répond à cette adresse.')
    : tr('Erreur : serveur injoignable, ou ce n’est pas lastAddon. Vérifie l’adresse et que lastAddon tourne.');
}

/** Enregistrement automatique de la liste des sources (et de la qualité maximale) : même configuration chiffrée que
 * « Enregistrer », sans redessiner la page. Rien tant que la configuration enregistrée n'a pas été relue. */
async function autosaveSources() {
  const root = /** @type {HTMLElement} */ (detailEl);
  const form = root.querySelector('#set-la');
  const base = getBase();
  if (!form || !base || (getConfig() && !ed.loaded)) return;
  const note = root.querySelector('#src-saved');
  try {
    const body = buildConfig(form);
    body.sources = body.sources.filter((/** @type {{ type?: string, url?: string }} */ x) => x.type !== 'upstream' || x.url);
    const config = await encodeConfig(body, getConfig() || undefined, base);
    saveSettings({ base, config });
    pushConfig(config);
    clearCache();
    pruneCatalogsFor(body.sources);
    ed.cfg = Object.assign({}, ed.cfg, { sources: body.sources, resolutions: body.resolutions });
    if (note) note.textContent = tr('Enregistré.');
  } catch (err) {
    if (note) note.textContent = tr('Enregistrement refusé :') + ' ' + (issuesText(err) || (err instanceof Error && err.message) || 'erreur');
  }
}

/** @type {ReturnType<typeof setTimeout> | undefined} */
let autosaveTimer;
function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => { void autosaveSources(); }, 600);
}
setSourcesAutosave(scheduleAutosave);

async function save(form) {
  const msg = detailEl.querySelector('#set-la-msg');
  if (msg) msg.textContent = tr('Enregistrement…');
  try {
    const choice = serverChoiceVisible() ? (ed.srvMode || getMode() || 'public') : null;
    if (choice === 'custom' && !form.elements.base.value.trim()) throw new Error(tr('Saisis l’adresse de ton serveur.'));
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
    if (msg) msg.textContent = tr('Enregistrement refusé :') + ' ' + (issuesText(err) || (err && err.message) || 'erreur');
  }
}

/** Effet d'un interrupteur de lecture : même écriture qu'avant (préférences locales), puis synchronisation du compte. */
function applyToggle(pref, on) {
  // Mises à jour de l'interface : réglages propres à l'appareil, jamais envoyés au compte.
  if (pref === 'uiupdate-notify') { setUiUpdateNotify(on); return; }
  if (pref === 'owned-only') { void import('../mediaServers/owned').then((m) => m.setOwnedOnly(on)).catch(() => undefined); return; }
  if (pref === 'uiupdate-auto') { setUiUpdateAuto(on); return; }
  if (pref === 'push-recap') { void import('./settings-push').then((m) => m.togglePush(on)).catch(() => undefined); return; }
  if (pref === 'ambient') { try { localStorage.setItem('laststream.ambient', on ? '1' : '0'); } catch (_) { /* stockage indisponible */ } return; }
  setTimeout(pushPrefs, 0);
  if (pref === 'autoplay') setAutoplay(on);
  else if (pref === 'skip-intro') setSkipPref('intro', on);
  else if (pref === 'skip-recap') setSkipPref('recap', on);
  else if (pref === 'skip-next') setSkipPref('nextEpisode', on);
  else if (pref === 'skip-filler') setSkipPref('filler', on);
  else if (pref === 'skip-late') setSkipPref('lateNight', on);
  else if (pref === 'hide-spoilers') setHideSpoilers(on);
  else if (pref.startsWith('sensitive-')) {
    const cat = pref.slice('sensitive-'.length);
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
  const subs = detailEl.querySelector('[data-set-pref="lang-subtitles"]');
  const learn = detailEl.querySelector('[data-set-pref="lang-learnlang"]');
  if (subs) subs.disabled = !lp.subsOn;
  if (learn) learn.disabled = !lp.learn;
}

// ---------- Événements (délégués, limités à la page) ----------
detailEl.addEventListener('click', async (e) => {
  const t = e.target;
  if (!(t instanceof Element) || !t.closest('.set-page')) return;
  const cat = t.closest('[data-set-cat]');
  if (cat) { e.preventDefault(); goCategory(cat.dataset.setCat); return; }
  const remoteBtn = t.closest('[data-remote-open]');
  if (remoteBtn) {
    void import('./remoteDialog').then((m) => m.openRemoteDialog(remoteBtn)).catch((err) => toastError(tr('Télécommande indisponible.'), err, 'telecommande'));
    return;
  }
  const tg = t.closest('[data-set-toggle]');
  if (tg) {
    e.preventDefault();
    if (tg.disabled) return;
    const on = flip(tg);
    if (tg.dataset.setPref) applyToggle(tg.dataset.setPref, on);
    return;
  }
  const swRow = t.closest('[data-sw-row]');
  if (swRow && !t.closest('button, a, input, select')) {
    const sw = swRow.querySelector('[data-set-toggle]');
    if (sw) sw.click();
    return;
  }
  if (t.closest('[data-set-ping]')) {
    const form = detailEl.querySelector('#set-la');
    const m = detailEl.querySelector('#set-la-msg');
    if (form && m) {
      m.textContent = tr('Connexion en cours…');
      m.textContent = serverChoiceVisible() ? await pingMessage(form.elements.base.value) : (await testServer(form.elements.base.value)).message;
    }
    return;
  }
  const srvMode = t.closest('[data-set-srvmode]');
  if (srvMode) { e.preventDefault(); chooseServerMode(srvMode.dataset.setSrvmode); return; }
  const test = t.closest('[data-set-test]');
  if (test) { e.preventDefault(); runTest(test.dataset.setTest, test); return; }
  if (t.closest('[data-set-bw]')) {
    e.preventDefault();
    const msg = detailEl.querySelector('#set-bw-msg');
    const btn = t.closest('[data-set-bw]');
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
  const t = e.target;
  if (!(t instanceof HTMLElement) || !t.closest('.set-page')) return;
  if (t instanceof HTMLSelectElement && t.name === 'resMax') { scheduleAutosave(); return; }
  const p = t.dataset.setPref;
  if (!p) return;
  setTimeout(pushPrefs, 0);
  if (p === 'lang-audio') setLangPrefs({ audio: t.value });
  else if (p === 'lang-audio2') setLangPrefs({ audio2: t.value });
  else if (p === 'lang-subtitles') setLangPrefs({ subs: t.value });
  else if (p === 'lang-learnlang') setLangPrefs({ learnLang: t.value });
  else if (langRulesChange(t)) { /* règles de langue par genre */ }
  else if (p === 'buffer-level') setBufferLevel(t.value);
  else if (p === 'sensitive-mode') setSensitive({ ...getSensitive(), mode: t.value === 'hide' ? 'hide' : 'blur' });
  else if (p === 'bandwidth') setBandwidthSetting(t.value === 'auto' ? 'auto' : Number(t.value));
  else if (p === 'max-resolution') {
    setResolutionCap(t.value);
    const msg = document.getElementById('set-cap-msg');
    if (msg) msg.textContent = capStatus(getResolutionCap());
  }
  else if (p === 'external-player') {
    if (playerOptions(detectPlatform()).some((o) => o.id === t.value && !o.disabled)) setExternalPlayer(t.value);
    syncPreferredPlayer();
  } else if (p === 'desktop-engine') {
    if (ENGINE_CHOICES.some(([c]) => c === t.value)) setDesktopEngine(t.value);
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
  if (e.target && e.target.id === 'set-parental') {
    e.preventDefault();
    const pin = e.target.elements.pin.value.trim();
    const msg = detailEl.querySelector('#set-parental-msg');
    if (!/^d{4}$/.test(pin)) { msg.textContent = tr('Le code compte 4 chiffres.'); return; }
    try {
      await saveProfile(auth.profile.id, { pin });
      toast(tr('Code parental défini'));
      rerender();
    } catch (err) {
      msg.textContent = errorText(err);
    }
    return;
  }
  if (e.target && e.target.id === 'set-la') { e.preventDefault(); save(e.target); }
});

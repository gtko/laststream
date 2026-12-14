/* Panneaux des Réglages qui ne dépendent que des préférences (HTML pur) : Lecture, Langues, Cet appareil, et la carte des
 * scènes sensibles. La page (ui/settings.ts) les assemble et traite leurs événements. */
import { isKidProfile, isServerMode } from '../data/auth';
import { updateSupported } from '../data/appUpdate';
import { getLangPrefs, LANG_CHOICES, LANG_MAIN, LANG_NONE, LANG_VO } from '../data/langPrefs';
import {
  BANDWIDTH_PRESETS_MBPS, getAutoplay, getBandwidthSetting, getDesktopEngine, getHideSpoilers, getOriginalTitles, getPreferredExternal, getRegion, getResolutionCap, getSkipPref,
  getTrailerAutoplay, getUiUpdateAuto, getUiUpdateNotify, getVideoLangSetting, REGIONS, RESOLUTION_CAPS, VIDEO_LANGS, type ResolutionCap,
} from '../data/prefs';
import { getSensitive, SENSITIVE_CATEGORIES, type SensitiveCategory } from '../data/sensitivePrefs';
import { readStoredBandwidth } from '../data/sources';
import { userStore } from '../data/userStore';
import { availableLocales, getLocaleSetting, t as tr } from '../i18n';
import { getBufferLevel } from '../player/bufferLevel';
import { currentPlayer, detectPlatform, isExternalChoice, playerOptions } from '../player/external';
import { shellHasLibvlc } from '../player/shell';
import { capHeightOf, capLabel, screenShortSide } from '../sources/resolutionCap';
import { ambientOn } from './constants';
import { isAndroidTvApp, isTvDevice, peekVideoOn, tvUiWidth, type TvWidth } from './device';
import { deviceIsModest, perfMode } from './perf';
import { langRulesCard } from './settings-langrules';
import { card, fieldRow, moreHTML, rowHTML, segRow, switchRow } from './settings-ui';
import { downloadsStorageCard } from './settings-downloads';
import { langPreviewHTML, playbackPreviewHTML, qualityLine, qualityPresetOf } from './settingsPreview';
import { esc } from './util';

type Choices = ReadonlyArray<readonly [string, string]>;
type Platform = ReturnType<typeof detectPlatform>;

export const msgP = (id: string, text?: string): string => '<p class="set-msg" id="' + id + '" role="status">' + esc(text || '') + '</p>';

/** Données gardées sur cet appareil : bibliothèque locale du profil et cache du catalogue. */
function dataCard(): string {
  const p = userStore.currentProfile();
  const lib = userStore.getLibrary().length;
  return card(tr('Données de cet appareil'), rowHTML(tr('Bibliothèque'), tr('Titres gardés pour le profil « {name} » sur cet appareil.', { name: p.name }), () => '<span class="set-val">' + tr('{lib} titre(s)', { lib }) + '</span>') +
    rowHTML(tr('Vider le cache'), tr('Supprime les réponses mémorisées du catalogue ; rien d’autre n’est effacé.'), () => '<button type="button" class="btn btn-ghost btn-sm" data-set-clear>' + tr('Vider le cache') + '</button>'));
}

/** Langue de l'interface : « Automatique » (langue du navigateur) ou une des langues disponibles, nommée dans sa propre langue. */
function uiLangRow(): string {
  const cur = getLocaleSetting();
  const opts = availableLocales().map((l): [string, string] => [l.code, l.name]).sort((a, b) => a[1].localeCompare(b[1]));
  return fieldRow(tr('Langue de l’interface'), tr('Langue des menus et des textes de Laststream. En automatique, celle de ton navigateur.'), (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="uilang"><option value="auto"' + (!cur ? ' selected' : '') + '>' + esc(tr('Automatique')) + '</option>' +
    opts.map(([c, n]) => '<option value="' + esc(c) + '" lang="' + esc(c) + '"' + (cur === c ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select>');
}

/** Pays (disponibilités, classification, sorties). */
function regionRow(): string {
  const r = getRegion();
  return fieldRow(tr('Pays'), tr('Disponibilités en streaming, classification par âge et sorties selon le pays.'), (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="region">' + REGIONS.map((x) => '<option value="' + x.code + '"' + (x.code === r.code ? ' selected' : '') + '>' + esc(x.label) + '</option>').join('') + '</select>');
}

/** Langue des bandes-annonces et des synopsis. */
function videoLangCard(): string {
  const vl = getVideoLangSetting();
  return card(tr('Bandes-annonces et synopsis'), fieldRow(tr('Langue'), tr('Les vidéos dans cette langue passent en premier, puis l’anglais.'), (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="videolang"><option value="auto"' + (vl === 'auto' ? ' selected' : '') + '>' + tr('Automatique (selon la région)') + '</option>' +
    VIDEO_LANGS.map(([c, l]) => '<option value="' + c + '"' + (vl === c ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>') +
    switchRow(tr('Titres originaux'), tr('Titre et logo en version originale (alphabet latin) au lieu du titre utilisé dans ton pays. Le titre traduit reste dans les infos de la fiche.'), getOriginalTitles(), 'data-set-pref="original-titles"'));
}

/** Libellés du plafond de résolution (ODY-236). */
const CAP_LABELS: Record<ResolutionCap, string> = { auto: tr('Automatique (selon l’écran)'), '720p': '720p', '1080p': tr('1080p · Full HD'), '1440p': '1440p · 2K', '2160p': '2160p · 4K' };
/** Ligne d'état sous le réglage : plafond en vigueur (écran détecté en automatique). */
export function capStatus(cap: ResolutionCap): string {
  const h = capHeightOf(cap, screenShortSide());
  if (h === null) return tr('Écran non détecté : aucun plafond.');
  if (cap !== 'auto') return tr('Plafond : {h}.', { h: capLabel(h) });
  return tr('Écran détecté : {screenShortSide} px de hauteur → plafond {h}.', { screenShortSide: screenShortSide(), h: capLabel(h) });
}

/** Mises à jour de l'interface (Windows et web) : réglages locaux à l'appareil. Absents sur Android, qui a sa propre bannière. */
function uiUpdateCard(): string {
  if (updateSupported()) return '';
  return card(tr('Mises à jour de l’interface'),
    switchRow(tr('Prévenir des mises à jour de l’interface'), tr('Affiche une bannière en bas quand une nouvelle version est disponible.'), getUiUpdateNotify(), 'data-set-pref="uiupdate-notify"') +
    switchRow(tr('Mettre à jour automatiquement quand l’app est inactive'), tr('Recharge l’interface après 5 minutes sans interaction, hors lecture et plein écran.'), getUiUpdateAuto(), 'data-set-pref="uiupdate-auto"'));
}

// ---- Lecteur par appareil (hors synchronisation du compte) ----
const WEB_PLAYER_DESC = tr('Le lecteur intégré lit la plupart des formats ; la playlist .m3u s’ouvre dans ton lecteur habituel.');
/** Description de la ligne « Lecteur » selon la plateforme où tourne l'app. */
const PLAYER_DESC: Record<string, string> = {
  ios: tr('Les liens débridés en MKV ne se lisent pas dans Safari : ouvre-les dans une app comme VLC ou Infuse.'),
  shell: tr('Le lecteur intégré lit tout ; VLC ou ton lecteur par défaut s’ouvrent à côté de Laststream.'),
  'android-app': tr('Le lecteur intégré (libVLC) lit tout.'),
  web: WEB_PLAYER_DESC,
  'web-android': WEB_PLAYER_DESC,
};

/** Carte « Lecteur sur cet appareil » : les options de la plateforme. Une option grisée affiche son motif entre parenthèses. */
function playerCardHTML(platform: Platform): string {
  const cur = currentPlayer(platform);
  const opts = playerOptions(platform).map((o) => '<option value="' + o.id + '"' + (o.disabled ? ' disabled' : '') + (o.id === cur ? ' selected' : '') + '>' +
    esc(o.disabled && o.hint ? o.label + ' (' + o.hint + ')' : o.label) + '</option>').join('');
  return card(tr('Lecteur sur cet appareil'), fieldRow(tr('Lecteur'), PLAYER_DESC[platform], (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="external-player">' + opts + '</select>'), { attrs: 'data-player-card' });
}

/** Moteurs de lecture de la coque Windows et de l'app Android : libellés des choix (réglage « laststream.desktopEngine »). */
export const ENGINE_CHOICES: ReadonlyArray<readonly [string, string]> = [['auto', tr('Automatique')], ['mpv', 'mpv'], ['libvlc', tr('VLC intégré')]];

/** APK avec mpv (LAST-1755) : test sans charger Capacitor dans ce module. */
const androidHasMpv = (): boolean => {
  try { return !!(globalThis as { Capacitor?: { isPluginAvailable?: (name: string) => boolean } }).Capacitor?.isPluginAvailable?.('LaststreamMpv'); } catch (_) { return false; }
};

/**
 * Carte « Moteur de lecture » : dans la coque Windows qui annonce libVLC (ancienne coque : mpv seul), et dans l'app Android avec mpv
 * (VLC y est l'ancien lecteur natif).
 */
function engineCardHTML(platform: Platform): string {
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
export function preferredCardHTML(): string {
  const pref = getPreferredExternal();
  const opts = playerOptions('ios').filter((o) => isExternalChoice(o.id))
    .map((o) => '<option value="' + o.id + '"' + (o.id === pref ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('');
  return card(tr('Lecteur externe'), fieldRow(tr('Lecteur externe préféré'), tr('Utilisé quand une source ne peut pas être lue dans Safari.'), (id) =>
    '<select class="set-input" id="' + id + '" data-set-pref="external-preferred">' + opts + '</select>'), { attrs: 'data-player-pref' });
}

export const showPreferredPlayer = (platform: Platform): boolean => platform === 'ios' && currentPlayer(platform) === 'auto';

/** Téléphone télécommande (LAST-1690) : comptes du serveur seulement (l'appairage passe par le compte de l'écran). */
function remoteCardHTML(): string {
  if (!isServerMode()) return '';
  return card(tr('Télécommande'), rowHTML(tr('Piloter avec mon téléphone'), tr('Un QR code à scanner : ton téléphone devient la télécommande de cet écran, sans compte à saisir.'),
    () => '<button type="button" class="btn btn-ghost btn-sm" data-remote-open>' + tr('Afficher le QR code') + '</button>') +
    rowHTML(tr('Connecter un appareil'), tr('Une TV ou un ordinateur affiche un QR code sur sa page de connexion : scanne-le, ou saisis son code.'), () => '<a class="btn btn-ghost btn-sm" href="#/appareil">' + tr('Saisir un code') + '</a>'));
}

/** Choix du préréglage de qualité : écrit le plafond de résolution de l'appareil (réglage fin sous « Plus de réglages »). */
const QUALITY_CHOICES: ReadonlyArray<readonly [string, string]> = [['eco', tr('Économie')], ['balanced', tr('Équilibrée')], ['best', tr('Meilleure')]];
const START_CHOICES: ReadonlyArray<readonly [string, string]> = [['1', tr('Démarrer')], ['0', tr('Choisir la source')]];
export const startDesc = (on: boolean): string => (on ? tr('Avec la meilleure source, sans passer par la liste.') : tr('La liste des sources s’ouvre d’abord.'));

/** Lecture : l'essentiel (séries, lancement, qualité) puis les réglages fins repliés. */
export function playbackPanel(): string {
  const bw = getBandwidthSetting();
  const stored = readStoredBandwidth();
  const mbps = stored && stored.expiresAt > Date.now() ? (stored.kbps / 1000).toFixed(1).replace('.', ',') + ' Mb/s' : '';
  const cap = getResolutionCap();
  return playbackPreviewHTML() +
    card(tr('Séries'),
      switchRow(tr('Passer l’intro'), tr('Saute le générique d’ouverture quand il est repéré.'), getSkipPref('intro'), 'data-set-pref="skip-intro"') +
      switchRow(tr('Passer le récapitulatif'), tr('Saute le « précédemment » quand il est repéré.'), getSkipPref('recap'), 'data-set-pref="skip-recap"') +
      switchRow(tr('Enchaîner l’épisode suivant'), tr('Lance l’épisode suivant à la fin du générique.'), getSkipPref('nextEpisode'), 'data-set-pref="skip-next"') +
      switchRow(tr('Rappel tard le soir'), tr('Tard le soir, l’épisode suivant ne se lance pas tout seul : la carte dit à quelle heure il finirait et te demande si tu continues.'), getSkipPref('lateNight'), 'data-set-pref="skip-late"')) +
    card(tr('Lancement'), segRow(tr('Quand j’appuie sur Lire'), startDesc(getAutoplay()), { pref: 'autoplay', choices: START_CHOICES, value: getAutoplay() ? '1' : '0' })) +
    card(tr('Qualité sur cet appareil'), segRow(tr('Qualité'), qualityLine(cap, screenShortSide()), { pref: 'quality', choices: QUALITY_CHOICES, value: qualityPresetOf(cap) })) +
    moreHTML(
      card(tr('Lancement'),
        switchRow(tr('Lancer automatiquement après la bande-annonce'), tr('Sur la fiche d’un titre, la bande-annonce se lance puis enchaîne sur la lecture.'),
          getTrailerAutoplay(isKidProfile()), 'data-set-pref="trailer-autoplay"') +
        // Propre à l'appareil (données mobiles, TV modeste) : jamais envoyé au compte.
        switchRow(tr('Bandes-annonces en fond'), tr('Aperçus vidéo muets au survol d’une affiche, sur l’accueil et derrière la fiche. Coupés d’office en mode économie et en économie de données.'),
          ambientOn(), 'data-set-pref="ambient"')) +
      card(tr('Séries et épisodes'),
        switchRow(tr('Passer les épisodes filler (anime)'), tr('L’enchaînement et « prochain non vu » sautent les épisodes filler et récap repérés. Ils restent lançables à la main.'), getSkipPref('filler'), 'data-set-pref="skip-filler"') +
        switchRow(tr('Masquer les spoilers'), tr('Floute le résumé et l’image des épisodes que tu n’as pas encore vus. « Révéler » les affiche.'), getHideSpoilers(), 'data-set-pref="hide-spoilers"')) +
      card(tr('Résolution'),
        fieldRow(tr('Résolution maximale'), tr('La source choisie d’office, en lecture comme en téléchargement, ne dépasse pas ce plafond tant qu’une source plus légère existe (moins de données). Tu peux toujours choisir une autre source à la main.'), (id) =>
          '<select class="set-input" id="' + id + '" data-set-pref="max-resolution">' + RESOLUTION_CAPS.map((c) => '<option value="' + c + '"' + (c === cap ? ' selected' : '') + '>' + esc(CAP_LABELS[c]) + '</option>').join('') + '</select>') +
        msgP('set-cap-msg', capStatus(cap))) +
      card(tr('Connexion'),
        fieldRow(tr('Débit de ma connexion'), tr('Sert à choisir une source que ta connexion peut lire.'), (id) =>
          '<select class="set-input" id="' + id + '" data-set-pref="bandwidth"><option value="auto"' + (bw === 'auto' ? ' selected' : '') + '>' + tr('Automatique (mesure)') + '</option>' +
          BANDWIDTH_PRESETS_MBPS.map((n) => '<option value="' + n + '"' + (bw === n ? ' selected' : '') + '>' + n + ' Mb/s</option>').join('') + '</select>') +
        rowHTML(tr('Mesurer maintenant'), '', () => '<button type="button" class="btn btn-ghost btn-sm" data-set-bw>' + tr('Tester ma connexion') + '</button>') +
        msgP('set-bw-msg', mbps ? tr('Dernière mesure : {mbps}', { mbps }) : '')) +
      card(tr('Mémoire tampon'),
        fieldRow(tr('Taille de la mémoire tampon'), tr('Sur cet appareil. Un tampon plus grand évite les saccades de chargement sur une source lente, mais utilise plus de mémoire et, sur Android, retarde le démarrage et les sauts de quelques secondes (jusqu’à 30 s en Maximum). Appliqué à la prochaine lecture.'), (id) =>
          '<select class="set-input" id="' + id + '" data-set-pref="buffer-level">' + BUFFER_CHOICES.map(([c, l]) => '<option value="' + c + '"' + (c === getBufferLevel() ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select>')));
}

const PERF_CHOICES: ReadonlyArray<readonly [string, string]> = [['auto', tr('Automatique')], ['lite', tr('Activé')], ['full', tr('Désactivé')]];
/** Légende du mode économie : ce qu'il fait et, en automatique, s'il est actif ici. */
export function perfDesc(): string {
  const what = tr('Images plus légères, sans flous, animations ni vidéos en fond : plus fluide sur un petit appareil ou une connexion lente.');
  if (perfMode() !== 'auto') return what;
  return what + ' ' + (deviceIsModest() ? tr('Actif sur cet appareil.') : tr('Inactif sur cet appareil.'));
}

/** Interface TV : navigation aux flèches de la télécommande, à essayer aussi au clavier d'un ordinateur. Mode économie (ui/perf.ts). */
function tvUiCardHTML(): string {
  return card(tr('Affichage'), segRow(tr('Mode économie'), perfDesc(), { pref: 'perf', choices: PERF_CHOICES, value: perfMode() }) +
    switchRow(tr('Interface TV'), tr('Navigation aux flèches, comme avec une télécommande : sur un ordinateur, essaie-la au clavier (flèches, Entrée, Retour arrière). Raccourci : Ctrl+Alt+T. La page se recharge.'),
    isTvDevice(), 'data-set-pref="tv-ui"') +
    (isAndroidTvApp()
      ? segRow(tr('Taille de l’interface'), tr('Plus petit : plus de titres à l’écran.'), { pref: 'tv-width', choices: tvWidthChoices(), value: tvUiWidth() }) +
        switchRow(tr('Aperçus vidéo sur l’accueil'), tr('Joue la bande-annonce dans l’aperçu des affiches ; coupé par défaut sur box TV pour garder 60 images par seconde.'), peekVideoOn(), 'data-set-pref="peek-video"')
      : ''));
}

/** Taille de l'interface sur une box Android TV : largeur de mise en page (ui/device.ts). */
const tvWidthChoices = (): ReadonlyArray<readonly [TvWidth, string]> => [['1280', tr('Grande')], ['1600', tr('Moyenne')], ['1920', tr('Petite')]];

/** Cet appareil : lecteur, télécommande, interface TV, téléchargements, puis les données et mises à jour repliées. */
export function devicePanel(): string {
  const platform = detectPlatform();
  return playerCardHTML(platform) + (showPreferredPlayer(platform) ? preferredCardHTML() : '') + remoteCardHTML() + tvUiCardHTML() + downloadsStorageCard() +
    moreHTML(engineCardHTML(platform) + uiUpdateCard() + dataCard());
}

/** Floutage des scènes sensibles (LAST-1736) : désactivé par défaut, une catégorie à la fois, propre au profil. */
const SENSITIVE_ROWS: Record<SensitiveCategory, () => [string, string]> = {
  nudity: () => [tr('Nudité'), tr('Corps nus, scènes de sexe.')],
  suggestive: () => [tr('Scènes suggestives'), tr('Sous-vêtements, maillots, scènes de lit sans nudité.')],
  blood: () => [tr('Sang et blessures'), tr('Plaies, sang, scènes gore.')],
  monster: () => [tr('Monstres'), tr('Créatures et visages effrayants.')],
};
export function sensitiveCard(): string {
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

const langOptions = (value: string, extra: Choices): string => extra.concat(LANG_CHOICES).map(([c, l]) => '<option value="' + c + '"' + (c === value ? ' selected' : '') + '>' + esc(l) + '</option>').join('');
const langSelect = (pref: string, value: string, extra: Choices, disabled = false) => (id: string): string => '<select class="set-input" id="' + id + '" data-set-pref="' + pref + '"' + (disabled ? ' disabled' : '') + '>' + langOptions(value, extra) + '</select>';

/** Niveaux de la mémoire tampon : valeurs du contrat partagé (voir player/bufferLevel.ts). */
const BUFFER_CHOICES: Choices = [['standard', tr('Standard')], ['large', tr('Grand')], ['max', tr('Maximum')]];

/** Langues : audio et sous-titres du profil (appliqués au démarrage de chaque lecture, voir player/langPolicy.ts), langue
 * de l'application et pays ; l'apprentissage et les règles par genre sont repliés. */
export function audioPanel(): string {
  const lp = getLangPrefs();
  return langPreviewHTML() +
    card(tr('Audio'),
      fieldRow(tr('Langue audio principale'), tr('La piste utilisée en priorité. Dans cette langue, seuls les sous-titres forcés restent affichés.'), langSelect('lang-audio', lp.audio, [])) +
      fieldRow(tr('Langue audio secondaire'), tr('Utilisée quand la principale manque dans la source. « Version originale » prend la langue d’origine du titre.'), langSelect('lang-audio2', lp.audio2, [[LANG_VO, tr('Version originale')], [LANG_NONE, tr('Aucune')]]))) +
    card(tr('Sous-titres'),
      switchRow(tr('Sous-titres hors langue principale'), tr('Les active quand l’audio n’est pas dans la langue principale.'), lp.subsOn, 'data-set-pref="lang-subs"') +
      fieldRow(tr('Langue des sous-titres'), tr('Pistes du fichier d’abord, puis sous-titres externes.'), langSelect('lang-subtitles', lp.subs, [[LANG_MAIN, tr('Identique à la langue principale')]], !lp.subsOn)), { attrs: 'data-lang-subs-card' }) +
    card(tr('Application'), uiLangRow() + regionRow()) +
    moreHTML(
      langRulesCard() +
      card(tr('Apprendre une langue'),
        switchRow(tr('Mode apprentissage'), tr('Audio dans la langue apprise quand elle existe, avec deux sous-titres : la langue apprise en haut, en karaoké, et ta langue dessous. Touche un mot pour sa traduction, il rejoint ton carnet de révisions.'), lp.learn, 'data-set-pref="lang-learn"') +
        fieldRow(tr('Langue apprise'), '', langSelect('lang-learnlang', lp.learnLang, [], !lp.learn)) +
        '<div class="set-row"><a class="btn btn-ghost" href="#/mots">' + tr('Mon carnet de mots et révisions') + '</a></div>') +
      videoLangCard());
}


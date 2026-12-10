/* Catalogue des sources proposées dans « Que veux-tu ajouter ? » (Réglages > Sources > Ma médiathèque, LAST-1677).
 * Une seule grille, rangée par catégories, avec le vrai logo de chaque service. Chaque entrée dit ce qu'elle fait sur
 * cette plateforme : `ready` (on peut l'ajouter), `soon` (prévue, avec ce qu'elle fera et où), `off` (impossible ici,
 * avec la raison). Rien n'est caché sans explication : une source indisponible reste visible, grisée, avec son motif. */
import { BRAND_LOGOS } from './brandLogos';
import { detectPlatform } from '../player/external';
import { t as tr } from '../i18n';
import { channelsOn } from '../data/flags';

const svg = (d: string) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';

/** Pictogrammes génériques (pas de marque) : dossier, partage réseau, lien, TV, nuage (OneDrive, voir brandLogos.js). */
const GENERIC: Record<string, string> = {
  folder: svg('<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'),
  share: svg('<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6"/>'),
  link: svg('<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>'),
  m3u: svg('<rect x="3" y="5" width="18" height="12.5" rx="2.2"/><path d="M8.5 21h7M9 2.8l3 2.2 3-2.2"/><path d="M10.4 9v5l4-2.5z" fill="currentColor" stroke="none"/>'),
  cloud: svg('<path d="M7 18.5h10.2a4.3 4.3 0 0 0 .6-8.56A6 6 0 0 0 6.3 11a3.8 3.8 0 0 0 .7 7.5z"/>'),
  youtube: svg('<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M10 9.2v5.6l4.8-2.8z" fill="currentColor" stroke="none"/>'),
  twitch: svg('<path d="M5 3.5h15v10l-4 4h-4l-3 3v-3H5z"/><path d="M11 8v4M15.5 8v4"/>'),
};

/** Logo d'une source : celui de la marque, sinon le pictogramme générique. */
export function logoOf(id: string) {
  return (BRAND_LOGOS as Record<string, string>)[id] || GENERIC[id] || GENERIC.folder;
}

const isDesktop = (p: string) => p === 'shell';
const isBrowser = (p: string) => p === 'web' || p === 'web-android' || p === 'ios';

/** WebDAV (partage, Nextcloud, pCloud) : lu et relayé par l'app ordinateur, qui garde le mot de passe hors des adresses. */
const davStatus = (p: string) => (isDesktop(p) ? { state: 'ready', note: '' }
  : { state: 'off', note: tr('Dans l’app ordinateur pour l’instant : ici, une vidéo protégée par un mot de passe ne peut pas être lue.') });

/** Bibliothèque d'un débrideur. Real-Debrid et TorBox ferment leur API aux pages web (CORS) : apps ordinateur et Android. */
const debridStatus = (needsApp: boolean) => (p: string) => (!needsApp || !isBrowser(p) ? { state: 'ready', note: '' }
  : { state: 'off', note: tr('Dans les apps ordinateur et Android : ce débrideur refuse les appels d’un navigateur.') });

/**
 * Les catégories et leurs sources. `status(p)` renvoie { state, note } pour la plateforme `p` (voir detectPlatform) :
 * `note` est la phrase affichée sous le nom quand elle remplace la description (indisponible) ou la complète (bientôt).
 */
function catalog() {
  const ready = () => ({ state: 'ready', note: '' });
  const soon = (note = '') => () => ({ state: 'soon', note });
  return [
    {
      id: 'files', title: tr('Tes fichiers'),
      items: [
        { id: 'folder', kw: 'nas disque usb synology qnap', name: tr('Un dossier ou un NAS'), desc: tr('Les vidéos de cet ordinateur, d’un disque externe ou d’un NAS.'),
          status: (p: string) => (isDesktop(p) ? ready() : { state: 'off', note: tr('Disponible dans l’app ordinateur (Windows, macOS, Linux) : un navigateur ou un téléphone ne peut pas lire tes dossiers.') }) },
        { id: 'share', kw: 'nas samba smb webdav ftp synology qnap freebox box', name: tr('Partage réseau'), desc: tr('Ton NAS, ta box ou ton serveur, en WebDAV, FTP ou SMB.'),
          status: davStatus },
        { id: 'link', kw: 'url magnet torrent http', name: tr('Lien direct'), desc: tr('L’adresse d’une vidéo ou un lien magnet, lu tout de suite.'),
          status: (p: string) => (isBrowser(p) ? { state: 'ready', note: tr('Dans un navigateur, l’adresse doit commencer par https.') } : ready()) },
      ],
    },
    {
      id: 'servers', title: tr('Serveurs de médias'),
      items: [
        { id: 'plex', name: 'Plex', desc: tr('Connexion avec ton compte Plex, sans saisir ton mot de passe ici.'), status: ready },
        { id: 'jellyfin', name: 'Jellyfin', desc: tr('L’adresse de ton serveur, ton nom d’utilisateur et ton mot de passe.'), status: ready },
        { id: 'emby', name: 'Emby', desc: tr('L’adresse de ton serveur, ton nom d’utilisateur et ton mot de passe.'), status: ready },
        { id: 'kodi', kw: 'xbmc', name: 'Kodi', desc: tr('La bibliothèque de ton Kodi : ses films et séries, lus depuis Kodi allumé.'),
          status: (p: string) => (isDesktop(p) ? ready() : { state: 'off', note: tr('Dans l’app ordinateur pour l’instant : Kodi n’accepte pas les appels d’un navigateur.') }) },
      ],
    },
    {
      id: 'cloud', title: tr('Stockage en ligne'),
      items: [
        { id: 'gdrive', kw: 'cloud google drive', name: 'Google Drive', desc: tr('Les vidéos de ton Drive, avec ton compte Google.'), status: soon() },
        { id: 'onedrive', kw: 'cloud microsoft', name: 'OneDrive', desc: tr('Les vidéos de ton OneDrive, avec ton compte Microsoft.'), status: soon() },
        { id: 'dropbox', kw: 'cloud', name: 'Dropbox', desc: tr('Les vidéos de ta Dropbox, avec ton compte Dropbox.'), status: soon() },
        { id: 'pcloud', kw: 'cloud', name: 'pCloud', desc: tr('Les vidéos de ton pCloud, avec ton adresse e-mail et ton mot de passe.'), status: davStatus },
        { id: 'nextcloud', kw: 'cloud webdav owncloud', name: 'Nextcloud', desc: tr('Ton propre cloud : son adresse et un mot de passe d’application.'), status: davStatus },
      ],
    },
    {
      id: 'addons', title: tr('Extensions et débrideurs'),
      items: [
        { id: 'stremio', kw: 'addon torrentio', name: tr('Extension Stremio'), desc: tr('L’adresse d’une extension (addon) : elle cherche des sources pour chaque titre.'), status: ready },
        { id: 'realdebrid', kw: 'debrid débrideur rd', name: 'Real-Debrid', desc: tr('Les films et séries déjà dans ton compte, lus tout de suite.'), status: debridStatus(true) },
        { id: 'alldebrid', kw: 'debrid débrideur ad', name: 'AllDebrid', desc: tr('Les films et séries déjà dans ton compte, lus tout de suite.'), status: debridStatus(false) },
        { id: 'torbox', kw: 'debrid débrideur', name: 'TorBox', desc: tr('Les films et séries déjà dans ton compte, lus tout de suite.'), status: debridStatus(true) },
      ],
    },
    ...(channelsOn() ? [{
      id: 'channels', title: tr('Chaînes vidéo'),
      items: [
        { id: 'youtube', kw: 'youtube chaîne abonnements vidéos', name: tr('Chaînes YouTube'), desc: tr('Les nouvelles vidéos de tes chaînes, dans le lecteur officiel.'), status: ready },
        { id: 'twitch', kw: 'twitch live stream streamer direct', name: 'Twitch', desc: tr('Les lives des streamers que tu suis, avec leur chat.'), status: ready },
      ],
    }] : []),
    {
      id: 'tv', title: tr('TV en direct'),
      items: [
        { id: 'm3u', kw: 'iptv m3u8 xtream tv chaînes', name: tr('Liste IPTV (M3U)'), desc: tr('L’adresse d’une playlist M3U, avec son guide des programmes si tu l’as.'),
          status: (p: string) => (isBrowser(p) ? { state: 'ready', note: tr('Dans un navigateur, la plupart des playlists ne se lisent pas : préfère les apps Windows et Android.') } : ready()) },
      ],
    },
  ];
}

/** Catalogue résolu pour la plateforme courante (ou celle donnée, pour les tests). */
export function sourceCatalog(platform: string = detectPlatform()) {
  return catalog().map((cat) => ({ ...cat, items: cat.items.map(({ status, ...it }) => ({ ...it, ...status(platform) })) }));
}

/** Ce que fera une source « bientôt », affiché quand on la touche (une phrase, plus où elle marchera). */
export function soonDetail(id: string) {
  const where: Record<string, string> = {
    gdrive: tr('Connexion par la page Google, sans saisir ton mot de passe ici. Les vidéos restent dans ton Drive.'),
    onedrive: tr('Connexion par la page Microsoft, sans saisir ton mot de passe ici. Les vidéos restent dans ton OneDrive.'),
    dropbox: tr('Connexion par la page Dropbox, sans saisir ton mot de passe ici. Les vidéos restent dans ta Dropbox.'),
  };
  return where[id] || '';
}

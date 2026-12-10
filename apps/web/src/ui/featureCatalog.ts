/* Tableau des fonctions (#/fonctions) : texte, icône et lien de chaque fonction, et ce qui la rend disponible ici.
 * Identifiants et groupes dans data/featuresCore.ts ; déblocage dans data/features.ts. */
import { hasCommunity, isServerMode } from '../data/auth';
import type { FeatureGroup, FeatureId } from '../data/featuresCore';
import { t as tr } from '../i18n';
import { ICON } from './icons';

export interface FeatureInfo {
  title: string;
  /** Ce que la fonction apporte, en une phrase. */
  desc: string;
  /** Comment s'en servir (et donc débloquer le badge). */
  how: string;
  icon: string;
  /** Page où l'essayer, s'il y en a une. */
  go?: string;
}

const svg = (d: string): string => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';

/** Icônes propres au tableau (les autres viennent de icons.ts). */
const ART = {
  face: svg('<circle cx="12" cy="9" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/><path d="M3 3h3M3 3v3M21 3h-3M21 3v3"/>'),
  spark: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>'),
  quote: svg('<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>'),
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  rewind: svg('<path d="M11 6l-7 6 7 6zM20 6l-7 6 7 6z"/>'),
  skip: svg('<path d="M5 5l9 7-9 7zM18 5v14"/>'),
  moon: svg('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'),
  wand: svg('<path d="M4 20L16 8M14 4v3M18 6h3M19 11v2M9 5h2"/><path d="M16 8l2 2"/>'),
  clip: svg('<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>'),
  phone: svg('<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>'),
  later: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/><path d="M17 3.5l2.5 2.5"/>'),
  voice: svg('<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 8.5l4 7M21 8.5l-4 7"/>'),
  palette: svg('<path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.6-1 1-2-.7-1.1 0-2.5 1.4-2.5H17a4 4 0 0 0 4-4C21 7 17 3 12 3z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7" r="1"/>'),
  blur: svg('<circle cx="12" cy="12" r="8"/><path d="M8 9h.01M12 8h.01M16 9h.01M7 13h.01M11 12h.01M15 13h.01M9 16h.01M13 16h.01"/>'),
  eyeOff: svg('<path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a16 16 0 0 1-2.7 3.3M6.3 7.6A16 16 0 0 0 3 12s4 6 9 6a9 9 0 0 0 3.4-.7"/><path d="M9.9 10a3 3 0 0 0 4.1 4.1"/>'),
  server: svg('<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>'),
  sync: svg('<path d="M20 11a8 8 0 0 0-14.7-4M4 4v4h4M4 13a8 8 0 0 0 14.7 4M20 20v-4h-4"/>'),
  book: svg('<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7M8 11h5"/>'),
  heart: svg('<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>'),
  scene: svg('<path d="M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 8l2-4h3l-2 4M10 8l2-4h3l-2 4M16 8l2-4h2v4"/>'),
};

/** Textes et icône de chaque fonction (traduits à l'appel : la langue peut changer pendant la session). */
export function featureInfo(id: FeatureId): FeatureInfo {
  const all: Record<FeatureId, FeatureInfo> = {
    'qui-ecran': { title: tr('Qui est à l’écran ?'), desc: tr('Les acteurs et personnages de la scène, reconnus sur l’image.'), how: tr('Mets un film en pause : les visages s’entourent, touche-en un.'), icon: ART.face },
    'demander-ia': { title: tr('Demander à l’IA'), desc: tr('Une question sur la scène en pause : personnage, anecdote, lieu.'), how: tr('En pause, ouvre « Qui est à l’écran ? » puis « Demander à l’IA ».'), icon: ART.spark },
    dialogues: { title: tr('Retrouver une réplique'), desc: tr('Cherche un mot dans les dialogues et saute au moment exact.'), how: tr('Pendant la lecture, touche D ou le bouton « Chercher une réplique ».'), icon: ART.quote },
    karaoke: { title: tr('Sous-titres karaoké'), desc: tr('Les mots s’allument au rythme des voix, une couleur par personnage.'), how: tr('Lance un film avec des sous-titres : le karaoké démarre tout seul.'), icon: ART.mic },
    precedemment: { title: tr('Précédemment'), desc: tr('Un résumé sans spoiler avant de reprendre une série laissée de côté.'), how: tr('Reprends une série après une pause : le résumé s’affiche avant l’épisode.'), icon: ART.rewind },
    'passer-intro': { title: tr('Passer l’intro'), desc: tr('Saute le générique et le récap en un geste, ou tout seul.'), how: tr('Touche « Passer l’intro » quand le bouton apparaît.'), icon: ART.skip },
    'mode-nuit': { title: tr('Mode nuit'), desc: tr('Les explosions moins fortes, les voix plus claires : idéal quand tout le monde dort.'), how: tr('Dans les réglages du lecteur, section Son, active « Mode nuit ».'), icon: ART.moon },
    image: { title: tr('Image améliorée'), desc: tr('Une image plus nette pour les dessins animés et les vieux films.'), how: tr('Dans les réglages du lecteur, section Image, choisis un réglage.'), icon: ART.wand },
    clip: { title: tr('Clip de 15 s'), desc: tr('Partage un moment du film en vidéo ou en GIF, avec les sous-titres.'), how: tr('Dans le lecteur, touche « Partager » et choisis le passage.'), icon: ART.clip },
    telecommande: { title: tr('Téléphone télécommande'), desc: tr('Ton téléphone pilote la lecture sur la TV ou l’ordinateur.'), how: tr('Dans les réglages, « Piloter avec mon téléphone » : scanne le QR code.'), icon: ART.phone, go: '#/settings/device' },
    'watch-party': { title: tr('Watch party'), desc: tr('Regarde à plusieurs, chacun chez soi, parfaitement synchronisés.'), how: tr('Ouvre Ensemble et lance une séance avec tes amis.'), icon: ICON.party, go: '#/ensemble' },
    forum: { title: tr('Forum'), desc: tr('Discute des films et des séries avec la communauté.'), how: tr('Ouvre le forum depuis le menu.'), icon: ICON.forum, go: '#/forum' },
    famille: { title: tr('Toute la famille'), desc: tr('Un profil par personne : chacun sa liste, ses reprises et ses goûts.'), how: tr('Ajoute un membre du foyer dans les réglages.'), icon: ICON.users, go: '#/settings/account' },
    'ce-soir': { title: tr('Ce soir ?'), desc: tr('Laststream choisit pour toi selon ton humeur et ton temps.'), how: tr('Touche « Ce soir ? » et laisse-toi guider.'), icon: ICON.dice, go: '#/choisir' },
    'recherche-ia': { title: tr('Recherche par description'), desc: tr('« Le film avec un robot qui nettoie la Terre » : on le retrouve.'), how: tr('Dans la recherche, décris le film avec tes mots.'), icon: ICON.search, go: '#/search' },
    scenes: { title: tr('Scènes cultes'), desc: tr('Les scènes mythiques du jour, à revoir en un clic.'), how: tr('Ouvre Scènes cultes depuis le menu.'), icon: ART.scene, go: '#/scenes' },
    'plus-tard': { title: tr('À regarder plus tard'), desc: tr('Une liste à part pour les envies du moment.'), how: tr('Sur une fiche, touche le bouton horloge.'), icon: ART.later },
    vf: { title: tr('Prévenir quand la VF sort'), desc: tr('Un épisode en VO ? On te prévient le jour de la version française.'), how: tr('Sur un épisode en VOSTFR, touche « Prévenir quand la VF sort ».'), icon: ART.voice },
    calendrier: { title: tr('Calendrier'), desc: tr('Les prochains épisodes et sorties de tes séries.'), how: tr('Ouvre le Calendrier depuis le menu.'), icon: ICON.calendar, go: '#/calendar' },
    retro: { title: tr('Rétrospective'), desc: tr('Ton année de films et de séries, racontée en images.'), how: tr('Ouvre ta rétrospective depuis Statistiques.'), icon: ICON.stats, go: '#/retro' },
    gout: { title: tr('Carte du goût'), desc: tr('Tes genres, tes époques, tes acteurs préférés sur une carte.'), how: tr('Ouvre la carte du goût depuis Statistiques.'), icon: ART.heart, go: '#/gout' },
    mots: { title: tr('Carnet de mots'), desc: tr('Les mots appris en VO, à réviser comme des cartes.'), how: tr('Touche un mot des sous-titres karaoké pour le garder.'), icon: ART.book, go: '#/mots' },
    themes: { title: tr('Thème à ton image'), desc: tr('Couleurs et formes de l’app, propres à ton profil.'), how: tr('Dans les réglages, Apparence, choisis une ambiance.'), icon: ART.palette, go: '#/settings/appearance' },
    accueil: { title: tr('Accueil sur mesure'), desc: tr('Range, masque ou crée les rangées de ta page d’accueil.'), how: tr('Sur l’accueil, touche « Personnaliser l’accueil ».'), icon: ICON.grid, go: '#/accueil/modifier' },
    floutage: { title: tr('Floutage des scènes sensibles'), desc: tr('Nudité, sang ou monstres floutés à l’écran, sans rien envoyer.'), how: tr('Dans les réglages, Famille, choisis ce qu’il faut flouter.'), icon: ART.blur, go: '#/settings/family' },
    'zero-spoiler': { title: tr('Zéro spoiler'), desc: tr('Résumés et images des épisodes à venir cachés.'), how: tr('Dans les réglages, active « Masquer les spoilers ».'), icon: ART.eyeOff, go: '#/settings/playback' },
    mediatheque: { title: tr('Ta médiathèque'), desc: tr('Plex, Jellyfin, Emby ou un dossier du NAS, au même endroit.'), how: tr('Dans Sources, ajoute ton serveur ou ton dossier.'), icon: ART.server, go: '#/settings/sources' },
    telechargements: { title: tr('Téléchargements'), desc: tr('Emporte un film pour le regarder sans connexion.'), how: tr('Sur une fiche, touche « Télécharger ».'), icon: ICON.download, go: '#/downloads' },
    trakt: { title: tr('Synchro Trakt / Simkl'), desc: tr('Ton historique suit ton compte Trakt ou Simkl.'), how: tr('Dans les réglages, connecte Trakt ou Simkl.'), icon: ART.sync, go: '#/settings/account' },
  };
  return all[id];
}

/** Titre de chaque groupe. */
export function groupTitle(g: FeatureGroup): string {
  return { film: tr('Pendant le film'), ensemble: tr('À plusieurs'), trouver: tr('Trouver quoi regarder'), perso: tr('Ton Laststream') }[g];
}

/** Fonctions proposées ici : le forum demande le service en ligne ; foyer, télécommande et synchro, un compte. */
export function featureAvailable(id: FeatureId): boolean {
  if (id === 'forum') return hasCommunity();
  if (id === 'famille' || id === 'telecommande' || id === 'trakt') return isServerMode();
  return true;
}

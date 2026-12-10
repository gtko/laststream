/* Contenu des étapes du parcours d'accueil (« Premiers pas ») : textes, gestes à faire, vidéo de démonstration et
 * élément de l'interface à montrer (« Montre-moi où »). Les vidéos sont de vrais enregistrements de l'app (mode démo,
 * apps/web/scripts/onboarding-videos/record.mjs), dans public/onboarding/<langue>/<étape>.mp4. */
import type { StepId } from '../data/onboardingCore';
import { getLocale, t as tr } from '../i18n';

export interface StepContent {
  id: StepId;
  /** Titre court (liste des étapes, carte de l'accueil). */
  label: string;
  /** Titre de l'étape ouverte. */
  title: string;
  /** Pourquoi le faire, en une phrase. */
  why: string;
  /** Les gestes, dans l'ordre. */
  howto: string[];
  /** Bouton qui mène à l'endroit (absent : rien à montrer). */
  go?: string;
  /** Fichier de la vidéo (sans extension), absent : illustration animée. */
  video?: string;
}

export function stepContents(): StepContent[] {
  return [
    {
      id: 'compte',
      label: tr('Ton compte'),
      title: tr('Ton compte est prêt'),
      why: tr('Tu es connecté : ta liste, tes reprises et tes réglages te suivent sur l’ordinateur, le téléphone et la TV.'),
      howto: [tr('Sur un autre écran, ouvre Laststream et connecte-toi avec le même identifiant.'), tr('Tout est déjà là : rien à refaire.')],
    },
    {
      id: 'membres',
      label: tr('Ta famille'),
      title: tr('Ajoute les membres de ton foyer'),
      why: tr('Chacun son profil : sa liste, ses reprises et ses recommandations. Les enfants ont un espace protégé.'),
      howto: [tr('Ouvre le choix des profils.'), tr('Appuie sur « Ajouter un profil ».'), tr('Donne un prénom, choisis un avatar, coche « Enfant » si besoin.')],
      go: tr('Ajouter un profil'),
      video: 'membres',
    },
    {
      id: 'sources',
      label: tr('Tes films'),
      title: tr('Branche tes films'),
      why: tr('Dis à Laststream où sont tes films : un dossier ou un NAS, Plex, Jellyfin, Emby, ou une extension Stremio.'),
      howto: [tr('Ouvre Réglages, puis Sources.'), tr('Appuie sur « Ajouter une source ».'), tr('Choisis ce que tu as et suis les indications.')],
      go: tr('Ajouter une source'),
      video: 'sources',
    },
    {
      id: 'film',
      label: tr('Premier film'),
      title: tr('Lance ton premier film'),
      why: tr('Pas encore de source ? Les « Classiques libres » de l’accueil se regardent tout de suite, gratuitement.'),
      howto: [tr('Choisis une affiche sur l’accueil.'), tr('Appuie sur « Lecture ».'), tr('Pendant le film, la barre du bas règle le son, les sous-titres et la qualité.')],
      go: tr('Choisir un film'),
      video: 'film',
    },
  ];
}

/** Langue des vidéos : français pour le français, anglais sinon (l'interface filmée est dans cette langue). */
export function videoLang(locale: string = getLocale()): 'fr' | 'en' {
  return locale.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

/** Adresse de la vidéo d'une étape, et de son image d'attente. */
export function videoUrl(name: string, lang: 'fr' | 'en' = videoLang()): { src: string; poster: string } {
  const base = '/onboarding/' + lang + '/' + name;
  return { src: base + '.mp4', poster: base + '.jpg' };
}

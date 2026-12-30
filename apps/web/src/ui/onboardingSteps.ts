import type { StepId } from '../data/onboardingCore';
import { getLocale, t as tr } from '../i18n';

export interface StepContent {
  id: StepId;
  label: string;
  title: string;
  why: string;
  howto: string[];
  go?: string;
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

export function videoLang(locale: string = getLocale()): 'fr' | 'en' {
  return locale.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

export function videoUrl(name: string, lang: 'fr' | 'en' = videoLang()): { src: string; poster: string } {
  const base = '/onboarding/' + lang + '/' + name;
  return { src: base + '.mp4', poster: base + '.jpg' };
}

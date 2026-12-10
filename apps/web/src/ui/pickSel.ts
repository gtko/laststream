/* Choisir pour moi (LAST-1693) : sélection en cours, partagée par les vues (réglages, swipe, duel). */
import { auth, isKidProfile, isServerMode } from '../data/auth';

/** Sélection en cours (gardée tant que l'app est ouverte : retour depuis une fiche, nouvelle partie). */
export const sel = { media: 'movie', mood: '', length: '' };
export const filters = () => ({ media: sel.media === 'tv' ? 'tv' : 'movie', ...(sel.mood ? { mood: sel.mood } : {}), ...(sel.length ? { length: sel.length } : {}) });
/** Profil serveur actif (séances à plusieurs) ; vide en mode local et pour un profil enfant (piles d'adultes). */
export const profileId = () => (isServerMode() && !isKidProfile() && auth.profile ? auth.profile.id : '');

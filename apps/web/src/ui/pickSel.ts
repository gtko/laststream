import { auth, isKidProfile, isServerMode } from '../data/auth';

export const sel = { media: 'movie', mood: '', length: '' };
export const filters = () => ({ media: sel.media === 'tv' ? 'tv' : 'movie', ...(sel.mood ? { mood: sel.mood } : {}), ...(sel.length ? { length: sel.length } : {}) });
export const profileId = () => (isServerMode() && !isKidProfile() && auth.profile ? auth.profile.id : '');

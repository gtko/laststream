/* Vidéos YouTube commencées (espace Streaming, flag « youtube-twitch ») : position de reprise par profil, sur l'appareil.
 * Lues par « Reprendre la lecture » de l'accueil (petit module, sans le code des chaînes) et écrites par le lecteur YouTube. */
import { auth } from './auth';

export interface VideoResume {
  /** Identifiant de la vidéo YouTube. */
  id: string;
  /** Titre et chaîne (coupés). */
  t: string;
  c: string;
  /** Position et durée, en secondes. */
  pos: number;
  dur: number;
  /** Dernière lecture (ms). */
  at: number;
}

const MAX = 12;
const ID = /^[A-Za-z0-9_-]{11}$/;
const key = (): string => 'laststream.ytResume.' + (auth.profile?.id ?? 'local');
export const RESUME_EVENT = 'laststream:ytresume';

function read(): VideoResume[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key()) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((x): x is VideoResume => !!x && typeof x === 'object' && ID.test((x as VideoResume).id) &&
      Number.isFinite((x as VideoResume).pos) && Number.isFinite((x as VideoResume).dur) && Number.isFinite((x as VideoResume).at));
  } catch {
    return [];
  }
}

function write(list: VideoResume[]): void {
  try { localStorage.setItem(key(), JSON.stringify(list.slice(0, MAX))); } catch { /* stockage plein ou indisponible */ }
  try { window.dispatchEvent(new Event(RESUME_EVENT)); } catch { /* hors navigateur */ }
}

/** Vidéos à reprendre : entamées (plus de 30 s, moins de 95 %), la plus récente d'abord. */
export function videoResumeList(): VideoResume[] {
  return read().filter((v) => v.dur > 0 && v.pos >= 30 && v.pos / v.dur < 0.95).sort((a, b) => b.at - a.at);
}

/** Position de reprise d'une vidéo (0 si rien à reprendre). */
export function videoResumeAt(id: string): number {
  const v = videoResumeList().find((x) => x.id === id);
  return v ? Math.max(0, Math.floor(v.pos - 3)) : 0;
}

/** Enregistre la position ; une vidéo presque finie quitte la liste. */
export function saveVideoResume(v: Omit<VideoResume, 'at'>): void {
  if (!ID.test(v.id) || !(v.dur > 0)) return;
  const rest = read().filter((x) => x.id !== v.id);
  if (v.pos / v.dur >= 0.95 || v.pos < 30) { if (rest.length !== read().length) write(rest); return; }
  write([{ id: v.id, t: v.t.slice(0, 90), c: v.c.slice(0, 40), pos: Math.round(v.pos), dur: Math.round(v.dur), at: Date.now() }, ...rest]);
}

export function removeVideoResume(id: string): void {
  const list = read();
  const rest = list.filter((x) => x.id !== id);
  if (rest.length !== list.length) write(rest);
}

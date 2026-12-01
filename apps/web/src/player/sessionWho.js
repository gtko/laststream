/* « Qui est à l'écran ? » (LAST-1692) côté session : disponibilité du bouton, ouverture du calque, fermeture du lecteur. */
import { isTvDevice } from '../ui/device.js';
import { S } from './sessionState.js';
import { closePlayer } from './sessionClose.js';
import { minimizePlayer } from './sessionUi.js';

/** Casting du titre avec photo : la reconnaissance ne compare qu'à ces personnes. */
function castOf(p) {
  const m = p && p.model;
  return m && Array.isArray(m.cast) ? m.cast.filter((c) => c && c.photo && c.id != null) : [];
}

/**
 * Lecteur web seulement pour l'instant : l'image de mpv (coque PC) et du lecteur natif Android n'est pas dans la page,
 * et la TV est trop lente (repli : casting dans Infos).
 */
export function whoAvailable(p) {
  return !!(p && p.engine && p.engine.kind === 'html' && !isTvDevice() && castOf(p).length);
}

export function isWhoOpen() {
  return !!(S.who && S.who.open);
}

export function closeWho() {
  if (S.who) S.who.close();
  S.who = null;
}

export async function toggleWho() {
  const p = S.P;
  if (!p || !whoAvailable(p)) return;
  if (isWhoOpen()) { closeWho(); return; }
  // On analyse l'image figée : pause d'abord (le calque se ferme à la reprise).
  if (!p.engine.state().paused) p.engine.pause();
  S.ui.closePanel(true);
  S.whoUsed = true;
  const { openWho } = await import('./whoView');
  if (S.P !== p || isWhoOpen()) return;
  S.who = openWho(S.ui.root, S.ui.video, castOf(p), {
    person: openPerson,
    cast: () => S.ui.openPanel('info'),
    closed: () => { if (S.who && !S.who.open) S.who = null; },
  });
}

/** Filmographie d'un acteur : le lecteur passe en vignette (ou se ferme si la vignette n'existe pas ici). */
export function openPerson(id) {
  if (!id) return;
  closeWho();
  if (!minimizePlayer()) closePlayer();
  location.hash = '#/person/' + id;
}

/** Fermeture du lecteur : calque retiré et empreintes du casting oubliées (rien ne survit à la lecture). */
export function forgetWho() {
  closeWho();
  // Le moteur n'est importé que s'il a servi : sinon, rien à oublier et rien à charger.
  if (S.whoUsed) void import('../faces/recognize').then((m) => m.forget()).catch(() => {});
}

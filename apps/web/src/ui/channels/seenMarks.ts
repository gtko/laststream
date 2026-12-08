/* Marques « Vu » des cartes vidéo YouTube (data/videoSeen) : pastille « VU » et image assombrie, barre rouge des vidéos
 * entamées (data/videoResume), bouton coche pour marquer vu / pas vu, import de l'historique Google Takeout.
 * Les cartes sont rendues en HTML par cards.js ; paintSeen() remet à jour celles déjà affichées quand l'état change. */
import { getChannels } from '../../data/channels';
import { addSeenVideos, isVideoSeen, parseWatchHistory, pickWatched, SEEN_EVENT, setVideoSeen } from '../../data/videoSeen';
import { RESUME_EVENT, videoResumeList } from '../../data/videoResume';
import { t as tr } from '../../i18n';
import { toast, toastError } from '../dom.js';
import { ICON } from '../icons.js';
import { esc } from '../util.js';

const seenLabel = (on: boolean): string => (on ? tr('Marquer comme pas vu') : tr('Marquer comme vu'));

/** Part regardée (0 à 100) d'une vidéo entamée, 0 sinon. */
export function watchedPct(id: string): number {
  const v = videoResumeList().find((x) => x.id === id);
  return v ? Math.max(2, Math.min(100, Math.round((v.pos / v.dur) * 100))) : 0;
}

/** Ce qui se pose sur l'image : pastille « VU », ou barre de progression d'une vidéo entamée. */
export function seenThumbHTML(id: string): string {
  if (isVideoSeen(id)) return '<span class="ch-badge is-seen">' + ICON.check + tr('VU') + '</span>';
  const pct = watchedPct(id);
  return pct ? '<span class="ch-prog" aria-hidden="true"><span style="width:' + pct + '%"></span></span>' : '';
}

/** Bouton coche de la carte. */
export function seenButtonHTML(id: string): string {
  const on = isVideoSeen(id);
  const label = seenLabel(on);
  return '<button type="button" class="ch-seen" data-ch-seen="' + esc(id) + '" aria-pressed="' + on + '" aria-label="' + esc(label) + '" data-tip="' + esc(label) + '">' + ICON.check + '</button>';
}

/** Remet à jour les cartes affichées sous `root` : classe is-seen, pastille, barre, bouton, « Nouveau » masqué si vue. */
export function paintSeen(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-ch-video]').forEach((card) => {
    const id = card.getAttribute('data-ch-video') || '';
    const on = isVideoSeen(id);
    card.classList.toggle('is-seen', on);
    const thumb = card.querySelector('.ch-thumb');
    if (thumb) {
      thumb.querySelectorAll('.is-seen, .ch-prog').forEach((el) => el.remove());
      // eslint-disable-next-line laststream/no-html-sink -- HTML fixe (icône, texte traduit, pourcentage entier)
      thumb.insertAdjacentHTML('beforeend', seenThumbHTML(id));
      thumb.querySelector<HTMLElement>('.is-new')?.toggleAttribute('hidden', on);
    }
    const b = card.querySelector('[data-ch-seen]');
    if (b) {
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', seenLabel(on));
      b.setAttribute('data-tip', seenLabel(on));
    }
  });
}

/** Bascule vu / pas vu d'une vidéo, avec un message. */
export async function toggleSeen(id: string): Promise<boolean> {
  const on = !isVideoSeen(id);
  try {
    await setVideoSeen(id, on);
    toast(on ? tr('Marquée comme vue') : tr('Marquée comme pas vue'));
  } catch (err) {
    toastError(tr('Impossible d’enregistrer cette vidéo comme vue.'), err, 'chaines');
  }
  return isVideoSeen(id);
}

/** Import de watch-history.json / .html : message à afficher et s'il s'agit d'une erreur. */
export async function importWatchHistory(file: Blob): Promise<{ msg: string; err: boolean }> {
  try {
    const entries = parseWatchHistory(await file.text());
    if (!entries.length) return { msg: tr('Aucune vidéo YouTube trouvée dans ce fichier.'), err: true };
    const added = await addSeenVideos(pickWatched(entries, new Set(getChannels().filter((c) => c.p === 'yt').map((c) => c.id))));
    return { msg: tr('{n} vidéos marquées comme vues.', { n: added }), err: false };
  } catch (err) {
    const msg = tr('Impossible de lire ce fichier.');
    toastError(msg, err, 'chaines');
    return { msg, err: true };
  }
}

function onClick(e: Event): void {
  const b = e.target instanceof Element ? e.target.closest('[data-ch-seen]') : null;
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  void toggleSeen(b.getAttribute('data-ch-seen') || '');
}

let wired = false;
/** Branche le bouton coche et la mise à jour des cartes (une seule fois). */
export function wireSeenMarks(): void {
  if (wired) return;
  wired = true;
  document.addEventListener('click', onClick, true);
  const repaint = (): void => paintSeen();
  window.addEventListener(SEEN_EVENT, repaint);
  window.addEventListener(RESUME_EVENT, repaint);
}
wireSeenMarks();

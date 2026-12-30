import { userStore } from '../data/userStore';
import { IMG } from './constants';
import { progressResume } from './resume';

export function episodeImage(still: string | null | undefined, backdropPath: string | null | undefined, size = 'w500', posterPath: string | null | undefined = '') {
  const src = IMG(size, still);
  if (src) return { src, fallback: false };
  return { src: IMG('w780', backdropPath) || IMG('w500', posterPath), fallback: true };
}

export function focusEpisode(eps: Array<{ air_date?: string | null; episode_number: number }>, { today, isSeen, inProgress }: { today: string; isSeen: (n: number) => boolean; inProgress: (n: number) => boolean }) {
  if (!eps.length) return null;
  const aired = eps.filter((e) => !e.air_date || e.air_date <= today);
  const cur = aired.find((e) => !isSeen(e.episode_number) && inProgress(e.episode_number));
  if (cur) return cur.episode_number;
  const next = aired.find((e) => !isSeen(e.episode_number));
  if (next) return next.episode_number;
  const last = (aired[aired.length - 1] || eps[0]) as { episode_number: number };
  return last.episode_number;
}

export function centerLeft({ cardLeft, cardWidth, viewWidth, scrollWidth }: { cardLeft: number; cardWidth: number; viewWidth: number; scrollWidth: number }) {
  const max = Math.max(0, scrollWidth - viewWidth);
  return Math.min(max, Math.max(0, Math.round(cardLeft - (viewWidth - cardWidth) / 2)));
}

export function scrollToCard(list: HTMLElement, card: Element) {
  const apply = () => {
    if (!list.isConnected || !card.isConnected) return;
    const lr = list.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    const left = centerLeft({ cardLeft: cr.left - lr.left + list.scrollLeft, cardWidth: cr.width, viewWidth: list.clientWidth, scrollWidth: list.scrollWidth });
    const prev = list.style.scrollBehavior;
    list.style.scrollBehavior = 'auto';
    list.scrollLeft = left;
    list.style.scrollBehavior = prev;
  };
  apply();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply);
}

export function inProgressRef(key: string) {
  const p = userStore.continueWatching().find((x) => x.key === key && x.season != null && x.episode != null && !x.finished && !x.suggested);
  return p ? { s: p.season, e: p.episode } : null;
}

export const hasResume = (key: string, s: number, e: number) => !!progressResume(userStore.getProgress(key, s, e));

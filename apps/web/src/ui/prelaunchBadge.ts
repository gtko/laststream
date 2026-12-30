import { t } from '../i18n';

const BOLT = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>';
const EVENT = 'ls:prelaunch';
const TTL_MS = 10 * 60_000;

const ready = new Map<string, number>();
let keyOf: (btn: HTMLElement) => string | null = () => null;
let now = () => Date.now();

export function setReadyKeyOf(fn: (btn: HTMLElement) => string | null): void { keyOf = fn; }

export function resetReadyBadges(clock?: () => number): void {
  ready.clear();
  now = clock || (() => Date.now());
}

export function isReady(key: string): boolean {
  const at = ready.get(key);
  return at !== undefined && now() - at < TTL_MS;
}

export function syncReadyBadges(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-play]:not([data-play-key])').forEach((btn) => {
    const key = keyOf(btn);
    const on = !!key && isReady(key);
    btn.classList.toggle('is-prepared', on);
    const badge = btn.querySelector('.play-ready');
    if (on && !badge) {
      const span = document.createElement('span');
      span.className = 'play-ready';
      span.title = t('Lecture préparée : démarrage immédiat');
      span.innerHTML = BOLT + '<span>' + t('Prêt') + '</span>'; // eslint-disable-line laststream/no-html-sink
      btn.appendChild(span);
    } else if (!on && badge) badge.remove();
  });
}

let expiry: ReturnType<typeof setTimeout> | undefined;

export function onPrelaunch(detail: { key?: unknown; status?: unknown } | null | undefined): void {
  if (!detail || typeof detail.key !== 'string') return;
  if (detail.status === 'ready') ready.set(detail.key, now());
  else ready.delete(detail.key);
  syncReadyBadges();
  clearTimeout(expiry);
  if (ready.size) expiry = setTimeout(() => syncReadyBadges(), TTL_MS + 50);
}

window.addEventListener(EVENT, (e) => onPrelaunch((e as CustomEvent).detail));

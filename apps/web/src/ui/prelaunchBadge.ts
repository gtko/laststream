/*
 * Badge « Prêt » sur les boutons « Lecture » : la lecture a été préparée d'avance (sources, choix et lien, voir player/prelaunch.ts),
 * le clic lance l'image sans attente. Ce module n'importe pas le lecteur : il écoute l'événement `ls:prelaunch` qu'il émet.
 */
import { t } from '../i18n';

const BOLT = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>';
/** Même nom que l'événement de player/prelaunch.ts, recopié pour ne pas tirer le lecteur au démarrage. */
const EVENT = 'ls:prelaunch';
/** Même durée que PRELAUNCH_TTL_MS : au-delà, la préparation n'est plus reprise au clic. */
const TTL_MS = 10 * 60_000;

/** Préparations prêtes : clé de demande (type:id:saison:épisode) → instant où elle l'est devenue. */
const ready = new Map<string, number>();
/** Clé de demande d'un bouton « Lecture » (null : titre inconnu). Posée par ui/sources-ui.ts. */
let keyOf: (btn: HTMLElement) => string | null = () => null;
let now = () => Date.now();

export function setReadyKeyOf(fn: (btn: HTMLElement) => string | null): void { keyOf = fn; }

/** Tests : horloge remplaçable et état vidé. */
export function resetReadyBadges(clock?: () => number): void {
  ready.clear();
  now = clock || (() => Date.now());
}

/** Vrai si la lecture de `key` est prête et encore valable. */
export function isReady(key: string): boolean {
  const at = ready.get(key);
  return at !== undefined && now() - at < TTL_MS;
}

/** Pose ou retire le badge sur chaque bouton « Lecture » de la page (fiche, épisodes, carte au survol). */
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
      span.innerHTML = BOLT + '<span>' + t('Prêt') + '</span>'; // eslint-disable-line laststream/no-html-sink -- icône et texte fixes
      btn.appendChild(span);
    } else if (!on && badge) badge.remove();
  });
}

let expiry: ReturnType<typeof setTimeout> | undefined;

/** Changement d'état d'une préparation (événement du lecteur). */
export function onPrelaunch(detail: { key?: unknown; status?: unknown } | null | undefined): void {
  if (!detail || typeof detail.key !== 'string') return;
  if (detail.status === 'ready') ready.set(detail.key, now());
  else ready.delete(detail.key);
  syncReadyBadges();
  clearTimeout(expiry);
  if (ready.size) expiry = setTimeout(() => syncReadyBadges(), TTL_MS + 50);
}

window.addEventListener(EVENT, (e) => onPrelaunch((e as CustomEvent).detail));

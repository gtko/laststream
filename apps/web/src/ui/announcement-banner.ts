import { fetchPublicAnnouncements, type PublicAnnouncement } from '../data/announcements';
import '../styles/announcement-banner.css';
import { t } from '../i18n';

export const DISMISSED_KEY = 'ls.announcements.dismissed';
const MAX_DISMISSED = 50;
const ADMIN_ROUTE = /^#\/admin(?:[/?]|$)/;

export function readDismissed(storage: Storage | null = globalThis.localStorage): string[] {
  try {
    const raw = storage ? storage.getItem(DISMISSED_KEY) : null;
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').slice(-MAX_DISMISSED) : [];
  } catch (_) {
    return [];
  }
}

export function rememberDismissed(id: string, storage: Storage | null = globalThis.localStorage): void {
  try {
    const next = [...readDismissed(storage).filter((x) => x !== id), id].slice(-MAX_DISMISSED);
    (storage as Storage).setItem(DISMISSED_KEY, JSON.stringify(next));
  } catch (_) {
  }
}

export function pickAnnouncement(list: unknown, dismissed: string[]): PublicAnnouncement | null {
  const closed = new Set(dismissed);
  const items: PublicAnnouncement[] = Array.isArray(list) ? list : [];
  return items.find((a) => a && typeof a.id === 'string' && !closed.has(a.id)) || null;
}

const isAdminRoute = (hash = location.hash) => ADMIN_ROUTE.test(hash);

const setBannerHeight = (doc: Document, px: number): void => { doc.documentElement.style.setProperty('--ann-h', px + 'px'); };

function bannerEl(a: PublicAnnouncement, onClose: () => void): HTMLElement {
  const warning = a.level === 'warning';
  const root = document.createElement('section');
  root.className = 'ann-banner is-' + (warning ? 'warning' : 'info');
  root.setAttribute('aria-label', t('Annonce'));
  root.dataset.annId = a.id;
  const body = document.createElement('div');
  body.className = 'ann-body';
  const kind = document.createElement('p');
  kind.className = 'ann-kind';
  kind.textContent = warning ? t('Attention') : t('Information');
  const title = document.createElement('p');
  title.className = 'ann-title';
  title.textContent = typeof a.title === 'string' ? a.title : '';
  const message = document.createElement('p');
  message.className = 'ann-msg';
  message.textContent = typeof a.message === 'string' ? a.message : '';
  body.append(kind, title, message);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'ann-close';
  close.setAttribute('aria-label', t('Fermer l’annonce'));
  close.textContent = '×';
  close.addEventListener('click', onClose);
  root.append(body, close);
  return root;
}

interface BannerDeps { load?: () => Promise<unknown>; storage?: Storage | null; document?: Document }

export async function initAnnouncementBanner(deps: BannerDeps = {}): Promise<HTMLElement | null> {
  const load = deps.load || fetchPublicAnnouncements;
  const storage = deps.storage === undefined ? globalThis.localStorage : deps.storage;
  const doc = deps.document || document;
  let list: unknown;
  try {
    list = await load();
  } catch (_) {
    return null;
  }
  if (!Array.isArray(list) || !list.length) return null;

  let el: HTMLElement | null = null;
  const ro = typeof globalThis.ResizeObserver === 'function'
    ? new globalThis.ResizeObserver(() => { if (el) setBannerHeight(doc, el.offsetHeight); })
    : null;
  const remove = () => {
    if (el) { if (ro) ro.unobserve(el); el.remove(); el = null; }
    setBannerHeight(doc, 0);
  };
  const place = () => {
    remove();
    if (isAdminRoute()) return;
    const next = pickAnnouncement(list, readDismissed(storage));
    if (!next) return;
    const banner = bannerEl(next, () => { rememberDismissed(next.id, storage); place(); });
    el = banner;
    doc.body.prepend(banner);
    setBannerHeight(doc, banner.offsetHeight);
    if (ro) ro.observe(banner);
  };
  const onHash = () => {
    if (isAdminRoute()) remove();
    else if (!el) place();
  };
  if (teardown) teardown();
  globalThis.addEventListener('hashchange', onHash);
  teardown = () => { globalThis.removeEventListener('hashchange', onHash); remove(); };
  place();
  return el;
}

let teardown: (() => void) | null = null;

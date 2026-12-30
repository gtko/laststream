import { AVATAR_BACKGROUNDS, parseAvatar, parseColAvatar, parseHero } from '../data/avatars';
import { avatarImageUrl } from '../data/avatar-catalog';
import { heroDataUri } from '../data/heroes/render';

const cache = new Map<string, string>();
let corePromise: Promise<typeof import('@dicebear/core')> | null = null;
let collectionPromise: Promise<typeof import('@dicebear/collection/async')> | null = null;

const camel = (id: string): string => id.replace(/-([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
const loadCore = () => corePromise || (corePromise = import('@dicebear/core'));
const loadCollection = () => collectionPromise || (collectionPromise = import('@dicebear/collection/async'));

export const AVATAR_SCALE = 70;

const fitSvg = (svg: string): string => svg.replace(/<svg\b([^>]*)>/, (_m, attrs: string) => '<svg' + attrs.replace(/\s(?:width|height)="[^"]*"/g, '') + ' width="100%" height="100%">');

export async function avatarUri(value: string | null | undefined): Promise<string> {
  const hero = heroUri(value);
  if (hero) return hero;
  const parsed = parseAvatar(value);
  if (!parsed) return '';
  const hit = cache.get(value as string);
  if (hit) return hit;
  try {
    const [core, coll] = await Promise.all([loadCore(), loadCollection()]);
    const loader = (coll as unknown as Record<string, unknown>)[camel(parsed.style.id)] as (() => Promise<Parameters<typeof core.createAvatar>[0]>) | undefined;
    if (typeof loader !== 'function') return '';
    const style = await loader();
    const svg = fitSvg(core.createAvatar(style, { seed: parsed.seed, backgroundColor: [...AVATAR_BACKGROUNDS], scale: AVATAR_SCALE }).toString());
    const uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    cache.set(value as string, uri);
    return uri;
  } catch {
    return '';
  }
}

function heroUri(value: string | null | undefined): string {
  const hit = cache.get(value as string);
  if (hit) return hit;
  const hero = parseHero(value);
  if (!hero) return '';
  const uri = heroDataUri(hero.family, hero.seed);
  cache.set(value as string, uri);
  return uri;
}

export const cachedAvatarUri = (value: string | null | undefined): string => heroUri(value) || cache.get(value as string) || '';

export const resetAvatarCache = () => cache.clear();

const attrEsc = (s: unknown): string => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function avatarAttrs(avatar: string | null | undefined, color: string | null | undefined): string {
  const bg = 'background:' + attrEsc(color || '#94a3b8');
  if (parseColAvatar(avatar)) return ' data-avatar="' + attrEsc(avatar) + '" style="' + bg + '"';
  if (!parseAvatar(avatar) && !parseHero(avatar)) return ' style="' + bg + '"';
  const uri = cachedAvatarUri(avatar);
  return ' data-avatar="' + attrEsc(avatar) + '"' + (uri ? ' data-art="1"' : '') +
    ' style="' + bg + (uri ? ';background-image:url(&quot;' + attrEsc(uri) + '&quot;)' : '') + '"';
}

function attachColArt(node: HTMLElement, value: string | undefined) {
  const col = parseColAvatar(value);
  const src = col ? avatarImageUrl(col.colId, col.charId) : '';
  if (!src || !node.isConnected) return;
  const img = document.createElement('img');
  img.setAttribute('alt', '');
  img.setAttribute('loading', 'lazy');
  img.setAttribute('decoding', 'async');
  img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit;';
  if (getComputedStyle(node).position === 'static') node.style.position = 'relative';
  img.addEventListener('load', () => {
    delete node.dataset.artPending;
    node.dataset.art = '1';
  });
  img.addEventListener('error', () => {
    img.remove();
    delete node.dataset.artPending;
    delete node.dataset.art;
    node.dataset.artFailed = '1';
  });
  node.dataset.artPending = '1';
  node.append(img);
  img.src = src;
}

export async function hydrateAvatars(root: ParentNode = document): Promise<void> {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>('[data-avatar]:not([data-art]):not([data-art-pending]):not([data-art-failed])'));
  await Promise.all(nodes.map(async (node) => {
    if (parseColAvatar(node.dataset.avatar)) {
      attachColArt(node, node.dataset.avatar);
      return;
    }
    const uri = await avatarUri(node.dataset.avatar);
    if (!uri || !node.isConnected) return;
    node.style.backgroundImage = 'url("' + uri + '")';
    node.dataset.art = '1';
  }));
}

let pending = false;
const queued = new Set<ParentNode>();
const flush = () => {
  pending = false;
  const roots = Array.from(queued);
  queued.clear();
  for (const r of roots) {
    if (r instanceof HTMLElement && r.matches('[data-avatar]') && !r.dataset.art && !r.dataset.artPending && !r.dataset.artFailed) {
      void hydrateAvatars(r.parentElement ?? document);
    } else {
      void hydrateAvatars(r);
    }
  }
};
const onMut = (records: MutationRecord[]) => {
  for (const rec of records) {
    for (const n of rec.addedNodes) {
      if (n instanceof HTMLElement && (n.matches('[data-avatar]') || n.firstElementChild)) queued.add(n);
    }
  }
  if (!queued.size || pending) return;
  pending = true;
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush); else setTimeout(flush, 0);
};

export function observeAvatars(root: HTMLElement): () => void {
  void hydrateAvatars(root);
  if (typeof MutationObserver === 'undefined') return () => undefined;
  const mo = new MutationObserver(onMut);
  mo.observe(root, { childList: true, subtree: true });
  return () => mo.disconnect();
}

if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
  const start = () => {
    const mo = new MutationObserver(onMut);
    const targets = [document.getElementById('app'), document.getElementById('detail'), document.getElementById('modal'), document.getElementById('tv-rail')]
      .filter((n): n is HTMLElement => !!n);
    if (targets.length) targets.forEach((n) => mo.observe(n, { childList: true, subtree: true }));
    else mo.observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
}

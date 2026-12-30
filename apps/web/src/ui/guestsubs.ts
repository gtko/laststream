import { LI } from '../player/icons';
import { activeCue, cueHtml, parseCues, readSubStyle, type Cue } from '../player/subs';
import { t as tr } from '../i18n';

export const SUBS_KEY = 'laststream.party.subs';
const MAX_TRACKS = 8;

interface GuestTrack { id: string; lang: string; label: string; vtt: string }
interface GuestControls {
  root: HTMLElement; subtitleLayer: HTMLElement; sideSlot: HTMLElement;
  addMenuButton(o: { id: string; icon: string; label: string; onClick: () => void }): HTMLElement;
}
const CC_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
  '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10.2 10.3a2 2 0 1 0 0 3.4M16.2 10.3a2 2 0 1 0 0 3.4"/></svg>';

export function cleanTracks(list: unknown): GuestTrack[] {
  if (!Array.isArray(list)) return [];
  const out: GuestTrack[] = [];
  for (const t of list) {
    if (out.length >= MAX_TRACKS) break;
    if (!t || typeof t.id !== 'string' || !t.id || typeof t.vtt !== 'string') continue;
    const lang = typeof t.lang === 'string' ? t.lang : '';
    const label = typeof t.label === 'string' && t.label.trim() ? t.label.trim() : lang || tr('Sous-titres');
    out.push({ id: t.id, lang, label, vtt: t.vtt });
  }
  return out;
}

function readRemembered() {
  try {
    const v = globalThis.localStorage?.getItem(SUBS_KEY);
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}

function writeRemembered(lang: string) {
  try {
    globalThis.localStorage?.setItem(SUBS_KEY, lang);
  } catch {
  }
}

export function createGuestSubs(controls: GuestControls, { onOpen }: { onOpen?: () => void } = {}) {
  const doc = controls.root.ownerDocument;
  const layer = controls.subtitleLayer;
  const style = readSubStyle();
  layer.classList.add('lp-subs', 'c-' + style.color, 'bg-' + style.background);
  layer.style.setProperty('--subsize', String(style.size / 100));

  const pop = doc.createElement('div');
  pop.className = 'gs-pop';
  pop.hidden = true;
  pop.innerHTML = '<h3>' + tr('Sous-titres') + '</h3><div class="gs-list" role="menu"></div>';
  controls.sideSlot.appendChild(pop);
  const list = pop.querySelector('.gs-list') as HTMLElement;

  const btn = controls.addMenuButton({ id: 'subs', icon: CC_ICON, label: tr('Sous-titres'), onClick: toggle });
  btn.hidden = true;
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');

  let tracks: GuestTrack[] = [];
  let selected: string | null = null;
  let cues: Cue[] | null = null;
  let cache = new Map<string, Cue[]>();
  let lastPos = 0;
  let lastHtml = '';
  let open = false;
  let destroyed = false;
  const listeners: [EventTarget, string, EventListener, boolean][] = [];
  const listen = (target: EventTarget, type: string, fn: EventListener, capture = false) => {
    target.addEventListener(type, fn, capture);
    listeners.push([target, type, fn, capture]);
  };

  function cuesOf(t: GuestTrack) {
    let c = cache.get(t.id);
    if (!c) {
      try {
        c = parseCues(t.vtt);
      } catch {
        c = [];
      }
      cache.set(t.id, c);
    }
    return c;
  }

  function paint() {
    const cue = cues ? activeCue(cues, lastPos) : null;
    const html = cue ? cueHtml(cue.text) : '';
    if (html === lastHtml) return;
    lastHtml = html;
    layer.innerHTML = html ? '<span>' + html + '</span>' : ''; // eslint-disable-line laststream/no-html-sink
  }

  function item(id: string | null, label: string) {
    const checked = id === selected;
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'gs-item';
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', checked ? 'true' : 'false');
    b.innerHTML = '<span class="gs-check" aria-hidden="true">' + (checked ? LI.check : '') + '</span><span class="gs-label"></span>'; // eslint-disable-line laststream/no-html-sink
    (b.querySelector('.gs-label') as HTMLElement).textContent = label;
    b.addEventListener('click', () => choose(id));
    return b;
  }

  function renderList() {
    list.textContent = '';
    list.appendChild(item(null, tr('Désactivés')));
    for (const t of tracks) list.appendChild(item(t.id, t.label));
  }

  function select(t: GuestTrack | null) {
    selected = t ? t.id : null;
    cues = t ? cuesOf(t) : null;
    layer.innerHTML = '';
    lastHtml = '';
    renderList();
    paint();
  }

  function choose(id: string | null) {
    if (destroyed) return;
    const t = id === null ? null : tracks.find((x) => x.id === id) ?? null;
    select(t);
    if (!t) writeRemembered('');
    else if (t.lang) writeRemembered(t.lang);
    closeMenu();
  }

  function setTracks(list: unknown) {
    if (destroyed) return;
    tracks = cleanTracks(list);
    cache = new Map();
    const remembered = readRemembered();
    const pick = remembered ? tracks.find((t) => t.lang === remembered) ?? null : null;
    btn.hidden = tracks.length === 0;
    if (tracks.length === 0) closeMenu();
    select(pick);
  }

  function tick(pos: number) {
    if (destroyed) return;
    lastPos = Number.isFinite(pos) ? pos : 0;
    paint();
  }

  function openMenu() {
    if (destroyed || open || tracks.length === 0) return;
    open = true;
    pop.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    onOpen?.();
  }

  function closeMenu() {
    if (!open) return;
    open = false;
    pop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  }

  function toggle() {
    if (open) closeMenu();
    else openMenu();
  }

  listen(doc, 'pointerdown', (e: Event) => {
    if (!open) return;
    const t = e.target instanceof Node ? e.target : null;
    if (t && (pop.contains(t) || btn.contains(t))) return;
    closeMenu();
  });
  listen(doc, 'keydown', (e: Event) => {
    if (open && (e as KeyboardEvent).key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    }
  }, true);

  select(null);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    for (const [t, type, fn, capture] of listeners) t.removeEventListener(type, fn, capture);
    listeners.length = 0;
    open = false;
    pop.remove();
    btn.remove();
    layer.innerHTML = '';
    layer.classList.remove('lp-subs', 'c-' + style.color, 'bg-' + style.background);
  }

  return { setTracks, tick, closeMenu, destroy };
}

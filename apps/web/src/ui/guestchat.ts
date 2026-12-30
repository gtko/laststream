import { CHAT_MAX_CHARS, REACTIONS } from '../party/protocol';
import { LI } from '../player/icons';
import { pad2 } from '../data/format';
import { t as tr } from '../i18n';
import type { Json } from '../data/lt';

type ChatLine = { id?: unknown; from?: unknown; text?: unknown; at?: unknown };
interface ChatPort {
  chat?: readonly ChatLine[] | null;
  on(ev: string, fn: (p: Json) => void): () => void;
  sendChat(text: string): boolean;
  sendReact(emoji: string): boolean;
}
interface GuestChatControls {
  root: HTMLElement;
  sideSlot: HTMLElement;
  addMenuButton(o: { id: string; icon: string; label: string; onClick: () => void }): HTMLElement;
  setChatBadge(n: number): void;
}
type Listener = [target: EventTarget, type: string, fn: (e: Json) => void, capture: boolean];

const CHAT_KEEP = 200;
export const FLOAT_MS = 1800;
const FLOAT_MAX = 12;
export const REACTION_BAR = REACTIONS.slice(0, 6);
const CHAT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/></svg>';

export function clockOf(at: unknown) {
  if (!Number.isFinite(at)) return '';
  const d = new Date(at as number);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function drawerHtml() {
  return '<header class="gc-head"><h3>' + tr('Chat du salon') + '</h3>' +
    '<button type="button" class="lp-btn lp-btn-s gc-close" data-gc="close" aria-label="' + tr('Fermer le chat') + '" data-tip="' + tr('Fermer le chat') + '">' + LI.close + '</button></header>' +
    '<div class="gc-log" role="log" aria-live="polite" aria-label="' + tr('Messages du salon') + '"></div>' +
    '<div class="gc-react" role="group" aria-label="' + tr('Réactions') + '"></div>' +
    '<form class="gc-form" autocomplete="off">' +
    '<input class="gc-input" type="text" name="message" maxlength="' + CHAT_MAX_CHARS + '" placeholder="' + tr('Écrire un message') + '" aria-label="' + tr('Message') + '" enterkeyhint="send">' +
    '<button type="submit" class="btn btn-primary btn-sm">' + tr('Envoyer') + '</button></form>' +
    '<p class="gc-status" role="status" hidden></p>';
}

export function createGuestChat(controls: GuestChatControls, { onOpen }: { onOpen?: () => void } = {}) {
  const doc = controls.root.ownerDocument;
  const drawer = doc.createElement('section');
  drawer.className = 'gc';
  drawer.hidden = true;
  drawer.setAttribute('aria-label', tr('Chat du salon'));
  drawer.innerHTML = drawerHtml(); // eslint-disable-line laststream/no-html-sink
  controls.sideSlot.appendChild(drawer);
  const log = drawer.querySelector('.gc-log') as HTMLElement;
  const form = drawer.querySelector('.gc-form') as HTMLFormElement;
  const input = drawer.querySelector('.gc-input') as HTMLInputElement;
  const send = form.querySelector('button') as HTMLButtonElement;
  const status = drawer.querySelector('.gc-status') as HTMLElement;
  const reactBar = drawer.querySelector('.gc-react') as HTMLElement;
  const closeBtn = drawer.querySelector('[data-gc="close"]') as HTMLElement;

  const fx = doc.createElement('div');
  fx.className = 'gc-fx';
  fx.setAttribute('aria-hidden', 'true');
  controls.root.appendChild(fx);

  const btn = controls.addMenuButton({ id: 'chat', icon: CHAT_ICON, label: tr('Chat du salon'), onClick: toggle });
  btn.setAttribute('aria-expanded', 'false');

  let port: ChatPort | null = null;
  let portOff: (() => void)[] = [];
  let open = false;
  let unread = 0;
  let counting = false;
  let destroyed = false;
  const shown = new Set<string>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const listeners: Listener[] = [];
  const listen = (target: EventTarget, type: string, fn: (e: Json) => void, capture = false) => {
    target.addEventListener(type, fn, capture);
    listeners.push([target, type, fn, capture]);
  };

  for (const e of REACTION_BAR) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'gc-emoji';
    b.textContent = e;
    b.setAttribute('aria-label', tr('Réagir avec {e}', { e }));
    listen(b, 'click', () => react(e));
    reactBar.appendChild(b);
  }

  function setStatus(msg: string) {
    status.textContent = msg || '';
    status.hidden = !msg;
  }

  function setEnabled(enabled: boolean) {
    input.disabled = !enabled;
    send.disabled = !enabled;
    for (const b of reactBar.querySelectorAll('button')) b.disabled = !enabled;
    input.placeholder = enabled ? tr('Écrire un message') : tr('Chat indisponible hors salon');
  }

  function showBadge() {
    if (!destroyed) controls.setChatBadge(unread);
  }

  function lineEl(l: ChatLine, key: string) {
    const el = doc.createElement('div');
    el.className = 'gc-msg';
    el.dataset.id = key;
    const meta = doc.createElement('div');
    meta.className = 'gc-meta';
    const who = doc.createElement('span');
    who.className = 'gc-who';
    who.textContent = String(l.from ?? '');
    const time = doc.createElement('time');
    time.className = 'gc-time';
    time.textContent = clockOf(l.at);
    meta.append(who, time);
    const text = doc.createElement('p');
    text.className = 'gc-text';
    text.textContent = String(l.text ?? '');
    el.append(meta, text);
    return el;
  }

  function append(l: ChatLine | null | undefined, count: boolean) {
    const key = String(l?.id ?? '');
    if (!key || shown.has(key)) return;
    shown.add(key);
    log.appendChild(lineEl(l!, key));
    while (log.childElementCount > CHAT_KEEP) {
      const old = log.firstElementChild as HTMLElement;
      shown.delete(old.dataset.id || '');
      old.remove();
    }
    if (open) log.scrollTop = log.scrollHeight;
    else if (count) {
      unread += 1;
      showBadge();
    }
  }

  function onWelcome() {
    if (!port) return;
    for (const l of port.chat ?? []) append(l, counting);
    counting = true;
  }

  function onChat(l: ChatLine) {
    append(l, true);
  }

  function onRemoved(p: { messageId?: unknown } | null) {
    const key = String(p?.messageId ?? '');
    if (!key || !shown.has(key)) return;
    shown.delete(key);
    for (const el of Array.from(log.children) as HTMLElement[]) if (el.dataset.id === key) el.remove();
  }

  function onReact(r: { emoji?: unknown } | null) {
    const emoji = r?.emoji;
    if (typeof emoji === 'string' && (REACTIONS as readonly string[]).includes(emoji)) float(emoji);
  }

  function float(emoji: string) {
    if (destroyed) return;
    while (fx.childElementCount >= FLOAT_MAX) fx.firstElementChild!.remove();
    const el = doc.createElement('span');
    el.className = 'gc-fl';
    el.textContent = emoji;
    el.style.left = Math.round(Math.random() * 80) + '%';
    fx.appendChild(el);
    const id = setTimeout(() => {
      timers.delete(id);
      el.remove();
    }, FLOAT_MS);
    timers.add(id);
  }

  function sendText(e: Event) {
    e.preventDefault();
    if (destroyed) return;
    if (!port) {
      setStatus(tr('Chat indisponible : rejoins le salon.'));
      return;
    }
    const text = input.value.trim().slice(0, CHAT_MAX_CHARS);
    if (!text) return;
    if (port.sendChat(text)) {
      input.value = '';
      setStatus('');
    } else {
      setStatus(tr('Message non envoyé : connexion au salon en cours.'));
    }
  }

  function react(emoji: string) {
    if (destroyed || !port) return;
    setStatus(port.sendReact(emoji) ? '' : tr('Réaction non envoyée : connexion au salon en cours.'));
  }

  function openDrawer() {
    if (destroyed || open) return;
    open = true;
    drawer.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    unread = 0;
    showBadge();
    log.scrollTop = log.scrollHeight;
    onOpen?.();
  }

  function closeDrawer() {
    if (!open) return;
    open = false;
    drawer.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  }

  function toggle() {
    if (open) closeDrawer();
    else openDrawer();
  }

  function bind(p: ChatPort | null) {
    unbind();
    if (destroyed || !p) return;
    port = p;
    counting = false;
    portOff = [
      p.on('welcome', onWelcome),
      p.on('chat', onChat),
      p.on('react', onReact),
      p.on('removed', onRemoved),
    ];
    for (const l of p.chat ?? []) append(l, false);
    setEnabled(true);
    if (!open && doc.defaultView?.matchMedia?.('(orientation: portrait) and (max-width: 599px)').matches) openDrawer();
  }

  function unbind() {
    for (const off of portOff) off();
    portOff = [];
    port = null;
    counting = false;
    shown.clear();
    log.textContent = '';
    unread = 0;
    showBadge();
    setStatus('');
    setEnabled(false);
  }

  listen(form, 'submit', sendText);
  listen(closeBtn, 'click', closeDrawer);
  listen(doc, 'keydown', (e: KeyboardEvent) => {
    if (open && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeDrawer();
    }
  }, true);

  setEnabled(false);

  function destroy() {
    if (destroyed) return;
    unbind();
    destroyed = true;
    for (const [t, type, fn, capture] of listeners) t.removeEventListener(type, fn, capture);
    listeners.length = 0;
    for (const id of timers) clearTimeout(id);
    timers.clear();
    drawer.remove();
    fx.remove();
    btn.remove();
  }

  return { bind, unbind, open: openDrawer, close: closeDrawer, destroy };
}

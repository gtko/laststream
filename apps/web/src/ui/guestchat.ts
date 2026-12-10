/* Chat du salon, côté invité d'une watch party : tiroir latéral droit (controls.sideSlot) ouvert par le bouton « Chat » de la barre,
 * pastille de messages non lus tant qu'il est fermé, envoi (500 caractères au plus, Entrée), réactions emoji et affichage flottant
 * bref dans le cadre. Les messages sont posés en texte (textContent) : aucun balisage venu du salon n'est interprété.
 * Le port vient de GuestRelaySession.chatPort() (client du salon) ; rien d'autre (ni jeton, ni adresse) n'entre ici. */
import { CHAT_MAX_CHARS, REACTIONS } from '../party/protocol';
import { LI } from '../player/icons';
import { pad2 } from '../data/format';
import { t as tr } from '../i18n';
import type { Json } from '../data/lt';

/** Ligne du chat du salon. */
type ChatLine = { id?: unknown; from?: unknown; text?: unknown; at?: unknown };
/** Client du salon vu par le chat (GuestRelaySession.chatPort()). */
interface ChatPort {
  chat?: readonly ChatLine[] | null;
  on(ev: string, fn: (p: Json) => void): () => void;
  sendChat(text: string): boolean;
  sendReact(emoji: string): boolean;
}
/** Barre du lecteur invité (createGuestControls). */
interface GuestChatControls {
  root: HTMLElement;
  sideSlot: HTMLElement;
  addMenuButton(o: { id: string; icon: string; label: string; onClick: () => void }): HTMLElement;
  setChatBadge(n: number): void;
}
type Listener = [target: EventTarget, type: string, fn: (e: Json) => void, capture: boolean];

/** Lignes gardées à l'écran (miroir de CHAT_MEMORY_LINES du client). */
const CHAT_KEEP = 200;
/** Durée d'un emoji flottant (ms) et nombre maximal à l'écran. */
export const FLOAT_MS = 1800;
const FLOAT_MAX = 12;
/** Barre de réactions : les six premières de la liste du salon. */
export const REACTION_BAR = REACTIONS.slice(0, 6);
const CHAT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/></svg>';

/** Heure locale HH:MM d'un horodatage en millisecondes ; vide si illisible. */
export function clockOf(at: unknown) {
  if (!Number.isFinite(at)) return '';
  const d = new Date(at as number);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

/** Structure statique du tiroir (aucune donnée du salon ici). */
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

/**
 * Crée le tiroir, le bouton « Chat » (badge des non-lus) et les emojis flottants dans `controls` (createGuestControls).
 * Retourne : bind(port) (à appeler après GuestRelaySession.start()), unbind(), open(), close(), destroy().
 * onOpen() est appelé à l'ouverture du chat (le menu des sous-titres se referme alors).
 */
export function createGuestChat(controls: GuestChatControls, { onOpen }: { onOpen?: () => void } = {}) {
  const doc = controls.root.ownerDocument;
  const drawer = doc.createElement('section');
  drawer.className = 'gc';
  drawer.hidden = true;
  drawer.setAttribute('aria-label', tr('Chat du salon'));
  drawer.innerHTML = drawerHtml(); // eslint-disable-line laststream/no-html-sink -- structure statique, aucune donnée du salon
  controls.sideSlot.appendChild(drawer);
  const log = drawer.querySelector('.gc-log') as HTMLElement;
  const form = drawer.querySelector('.gc-form') as HTMLFormElement;
  const input = drawer.querySelector('.gc-input') as HTMLInputElement;
  const send = form.querySelector('button') as HTMLButtonElement;
  const status = drawer.querySelector('.gc-status') as HTMLElement;
  const reactBar = drawer.querySelector('.gc-react') as HTMLElement;
  const closeBtn = drawer.querySelector('[data-gc="close"]') as HTMLElement;

  /** Emojis flottants, au-dessus de la barre (le cadre ignore les clics sur ce calque). */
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
  /** Vrai une fois le premier « bienvenue » de cette liaison reçu : les lignes suivantes comptent comme non lues. */
  let counting = false;
  let destroyed = false;
  /** Identifiants des lignes affichées (évite les doublons entre l'historique et les événements). */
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

  /** Une ligne du salon : pseudo, heure locale, texte (posés avec textContent). */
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
    // Historique à la (re)connexion : au premier accueil il ne compte pas ; ensuite, les lignes manquées comptent.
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

  /** Emoji flottant bref dans le cadre ; le plus ancien part quand il y en a trop. */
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

  /** Lie le chat au client du salon : historique affiché, événements écoutés, saisie activée. */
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
    // Téléphone tenu droit : le chat a sa place sous la vidéo (voir partyjoin.css), il s'ouvre de lui-même au lieu de la laisser vide.
    if (!open && doc.defaultView?.matchMedia?.('(orientation: portrait) and (max-width: 599px)').matches) openDrawer();
  }

  /** Délie du salon et vide le tiroir (la séance est finie ou quittée). */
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
  // Phase de capture sur la page : Échap ferme le tiroir (où qu'est le focus) avant le gestionnaire global (events.js) qui quitterait la page.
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

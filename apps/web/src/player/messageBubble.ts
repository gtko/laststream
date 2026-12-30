import { MESSAGE_MAX, type SocialState } from '../data/socialStore';
import type { Message, SocialMe, Status } from '../data/socialV2Api';
import { requestWake } from './idle';
import { FALLBACK_COLOR, safeColor } from './notesTimeline';
import { advanceBubble, emptyQueue, initialOf, isTouchLayout, pushBubble, type BubbleQueue } from './playbackSocial';
import { t as tr } from '../i18n';

export const BUBBLE_MS = 6_000;
export const BUBBLE_TEXT_MAX = 120;
export const RECENT_MS = 30_000;
export const SEND_FAILED = tr('Message non envoyé, réessaie plus tard');
export const SEND_LIMIT = tr('Trop de messages : réessaie dans une minute');
export const REPLY_EMOJIS: ReadonlyArray<{ e: string; label: string }> = [{ e: '😂', label: 'rire' }, { e: '❤️', label: tr('cœur') }];

export interface BubbleDeps {
  getState(): SocialState;
  subscribe(fn: (s: SocialState) => void): () => void;
  send(pid: string, body: string): Promise<unknown>;
  openConversation(pid: string): void;
  now?(): number;
  enabled?(): boolean;
  touch?(): boolean;
}

export interface MessageBubble {
  readonly el: HTMLElement;
  start(): void;
  stop(): void;
  isReplying(): boolean;
  lastPeer(): { pid: string; who: string } | null;
}

export function shouldShowBubble(msg: Message | null | undefined, me: Pick<SocialMe, 'pid'> | null, status: Status): boolean {
  if (!msg || !me || status === 'dnd') return false;
  return msg.from !== me.pid && msg.to === me.pid;
}

export function truncateText(text: string, max = BUBBLE_TEXT_MAX): string {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(t);
  if (chars.length <= max) return t;
  return chars.slice(0, Math.max(0, max - 1)).join('').trimEnd() + '…';
}

export function knownMessages(s: SocialState): Message[] {
  const byId = new Map<string, Message>();
  for (const c of s.conversations) if (c.last) byId.set(c.last.id, c.last);
  for (const list of Object.values(s.messages)) for (const m of list) byId.set(m.id, m);
  return [...byId.values()];
}

const avatarOf = (a: unknown): string | undefined => (typeof a === 'string' && a !== '' && a.length <= 200 ? a : undefined);

export function senderOf(s: SocialState, pid: string): { who: string; color: string; avatar?: string } {
  const f = [...s.friends, ...s.household].find((x) => x.pid === pid);
  if (f) return { who: f.handle.name, color: safeColor(f.avatarColor), avatar: avatarOf(f.avatar) };
  const c = s.conversations.find((x) => x.pid === pid);
  if (c) return { who: c.handle.name, color: safeColor(c.avatarColor), avatar: avatarOf((c as { avatar?: unknown }).avatar) };
  return { who: tr('Un ami'), color: FALLBACK_COLOR };
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

function isTyping(t: EventTarget | null): boolean {
  return t instanceof Element && t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null;
}

function otherUiOpen(): boolean {
  return document.querySelector('#modal:not([hidden]), .lp-react:not([hidden]), .lp-cinema-menu:not([hidden])') !== null;
}

function replay(node: HTMLElement, cls: string): void {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
}

const CLOSE_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const SEND_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';

export function createMessageBubble(host: HTMLElement, deps: BubbleDeps): MessageBubble {
  const now = deps.now ?? (() => Date.now());
  const touch = deps.touch ?? isTouchLayout;

  const vig = el('div', 'lp-bubble-vig');
  vig.setAttribute('aria-hidden', 'true');
  vig.hidden = true;

  const root = el('div', 'lp-bubble');
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.hidden = true;

  const card = el('div', 'lp-bubble-card');
  const main = el('button', 'lp-bubble-main');
  main.type = 'button';
  const av = el('span', 'lp-bubble-av');
  const col = el('span', 'lp-bubble-col');
  const head = el('span', 'lp-bubble-head');
  const who = el('b', 'lp-bubble-who');
  const when = el('span', 'lp-bubble-when', tr('à l’instant'));
  head.append(who, when);
  const text = el('span', 'lp-bubble-txt');
  col.append(head, text);
  main.append(av, col);

  const form = el('form', 'lp-bubble-form');
  form.hidden = true;
  const input = el('input', 'lp-bubble-in');
  input.type = 'text';
  input.maxLength = MESSAGE_MAX;
  input.autocomplete = 'off';
  input.placeholder = tr('Répondre…');
  input.setAttribute('aria-label', tr('Réponse, {MESSAGE_MAX} caractères au plus', { MESSAGE_MAX }));
  const send = el('button', 'lp-bubble-send');
  send.type = 'submit';
  send.disabled = true;
  send.setAttribute('aria-label', tr('Envoyer'));
  // eslint-disable-next-line laststream/no-html-sink
  send.innerHTML = SEND_ICON;
  const emojiBtns = REPLY_EMOJIS.map(({ e, label }) => {
    const b = el('button', 'lp-bubble-emo', e);
    b.type = 'button';
    b.setAttribute('aria-label', tr('Répondre par un emoji : {label}', { label }));
    return b;
  });
  const dismiss = el('button', 'lp-bubble-x');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', tr('Masquer'));
  // eslint-disable-next-line laststream/no-html-sink
  dismiss.innerHTML = CLOSE_ICON;
  const open = el('button', 'lp-bubble-open', tr('Ouvrir la discussion'));
  open.type = 'button';
  const err = el('p', 'lp-bubble-err');
  err.setAttribute('role', 'alert');
  err.hidden = true;
  const hint = el('p', 'lp-bubble-hint', tr('La bulle reste tant que la souris est dessus · R pour répondre au clavier'));
  form.append(input, send, ...emojiBtns, dismiss, err, hint, open);
  card.append(main, form);

  const stackEl = el('div', 'lp-bubble-stack');
  stackEl.hidden = true;
  const stackAv = el('span', 'lp-bubble-av lp-bubble-av-s');
  const stackWho = el('b', 'lp-bubble-who');
  const stackTxt = el('span', 'lp-bubble-stack-txt');
  stackEl.append(stackAv, stackWho, stackTxt);

  root.append(card, stackEl);
  host.append(vig, root);

  let q: BubbleQueue = emptyQueue();
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let replying = false;
  let hovering = false;
  let sending = false;
  let running = false;
  let unsub: (() => void) | null = null;
  let seen = new Set<string>();
  let since = 0;
  let lastFrom: string | null = null;

  const clearTimer = (): void => {
    clearTimeout(hideTimer);
    hideTimer = undefined;
  };
  const locked = (): boolean => hovering || sending || root.contains(document.activeElement) || input.value.trim() !== '';
  const allowed = (s: SocialState): boolean => (!deps.enabled || deps.enabled()) && s.status !== 'dnd';

  function paintAvatar(node: HTMLElement, pid: string): string {
    const from = senderOf(deps.getState(), pid);
    node.style.backgroundImage = '';
    node.style.backgroundColor = from.color;
    node.textContent = initialOf(from.who);
    for (const k of ['art', 'artPending', 'artFailed']) delete node.dataset[k];
    if (from.avatar) node.dataset.avatar = from.avatar; else delete node.dataset.avatar;
    return from.who;
  }

  function paintStack(): void {
    const n = q.next[0];
    stackEl.hidden = !n || q.current === null;
    if (!n) return;
    stackWho.textContent = paintAvatar(stackAv, n.from);
    stackTxt.textContent = truncateText(n.body, 60);
    replay(stackEl, 'is-in');
  }

  function showForm(on: boolean): void {
    form.hidden = !on;
    card.classList.toggle('is-open', on);
  }

  function endReply(): void {
    replying = false;
    sending = false;
    showForm(false);
    err.hidden = true;
    input.value = '';
    send.disabled = true;
  }

  function armTimer(): void {
    clearTimer();
    if (locked()) return;
    hideTimer = setTimeout(() => {
      hideTimer = undefined;
      if (!locked()) hide();
    }, BUBBLE_MS);
  }

  function relax(): void {
    if (locked()) return;
    replying = false;
    showForm(false);
    if (q.current) armTimer();
  }

  function render(m: Message): void {
    const name = paintAvatar(av, m.from);
    who.textContent = name;
    when.textContent = touch() ? tr('toucher pour répondre') : tr('à l’instant');
    text.textContent = truncateText(m.body);
    input.placeholder = tr('Répondre à {name}…', { name });
    lastFrom = m.from;
    vig.hidden = false;
    root.hidden = false;
    requestWake(root);
    for (const [node, cls] of [[vig, 'is-in'], [av, 'is-in'], [who.parentElement as HTMLElement, 'is-in'], [text, 'is-in']] as Array<[HTMLElement, string]>) replay(node, cls);
    paintStack();
    armTimer();
  }

  function hide(): void {
    clearTimer();
    endReply();
    hovering = false;
    q = advanceBubble(q);
    if (q.current && running) {
      render(q.current);
      return;
    }
    conceal();
  }

  function conceal(): void {
    clearTimer();
    endReply();
    hovering = false;
    q = emptyQueue();
    vig.hidden = true;
    root.hidden = true;
    stackEl.hidden = true;
  }

  function offer(m: Message): void {
    if (deps.enabled && !deps.enabled()) return;
    const s = deps.getState();
    if (!shouldShowBubble(m, s.me, s.status)) return;
    const free = q.current === null;
    q = pushBubble(q, m, replying);
    if (free && q.current === m) render(m);
    else paintStack();
  }

  function openReply(): void {
    if (!q.current || replying) return;
    replying = true;
    clearTimer();
    input.value = '';
    send.disabled = true;
    err.hidden = true;
    showForm(true);
    input.focus({ preventScroll: true });
  }

  function onDocKey(e: KeyboardEvent): void {
    if (e.key !== 'r' && e.key !== 'R') return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    if (root.hidden || isTyping(e.target) || otherUiOpen()) return;
    if (replying) {
      if (root.contains(document.activeElement)) return;
      e.preventDefault();
      input.focus({ preventScroll: true });
      return;
    }
    e.preventDefault();
    openReply();
  }

  function onState(s: SocialState): void {
    const fresh: Message[] = [];
    for (const m of knownMessages(s)) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      if (m.createdAt < since - RECENT_MS || !shouldShowBubble(m, s.me, s.status)) continue;
      fresh.push(m);
    }
    if (!allowed(s)) {
      if (q.current) conceal();
      return;
    }
    if (!fresh.length) return;
    fresh.sort((a, b) => a.createdAt - b.createdAt);
    const latest = fresh.at(-1);
    if (latest) offer(latest);
  }

  function submitBody(body: string): void {
    const m = q.current;
    const t = body.trim();
    if (!m || !t || sending) return;
    sending = true;
    send.disabled = true;
    err.hidden = true;
    deps.send(m.from, t).then(() => {
      if (running) hide();
    }, (x: unknown) => {
      if (!running) return;
      sending = false;
      send.disabled = input.value.trim() === '';
      err.textContent = (x as { status?: number } | null)?.status === 429 ? SEND_LIMIT : SEND_FAILED;
      err.hidden = false;
    });
  }

  card.addEventListener('mouseenter', () => {
    hovering = true;
    clearTimer();
    if (!touch()) showForm(true);
  });
  card.addEventListener('mouseleave', () => {
    hovering = false;
    relax();
  });
  card.addEventListener('focusin', () => {
    clearTimer();
    if (!touch()) showForm(true);
  });
  card.addEventListener('focusout', (e) => {
    const to = (e as FocusEvent).relatedTarget;
    if (to instanceof Node && card.contains(to)) return;
    relax();
  });

  main.addEventListener('click', () => {
    const m = q.current;
    if (!m) return;
    if (touch()) {
      if (!replying) { replying = true; clearTimer(); showForm(true); input.focus({ preventScroll: true }); }
      return;
    }
    q = emptyQueue();
    hide();
    deps.openConversation(m.from);
  });
  open.addEventListener('click', () => {
    const m = q.current;
    if (!m) return;
    q = emptyQueue();
    hide();
    deps.openConversation(m.from);
  });
  dismiss.addEventListener('click', () => hide());
  emojiBtns.forEach((btn, i) => btn.addEventListener('click', () => submitBody(REPLY_EMOJIS[i]?.e ?? '')));

  input.addEventListener('focus', () => { replying = true; clearTimer(); });
  input.addEventListener('input', () => {
    send.disabled = input.value.trim() === '';
  });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      hide();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitBody(input.value);
  });

  return {
    el: root,
    start() {
      if (running) return;
      running = true;
      since = now();
      seen = new Set(knownMessages(deps.getState()).map((m) => m.id));
      unsub = deps.subscribe(onState);
      document.addEventListener('keydown', onDocKey);
    },
    stop() {
      if (!running) return;
      running = false;
      unsub?.();
      unsub = null;
      document.removeEventListener('keydown', onDocKey);
      seen = new Set();
      conceal();
    },
    isReplying: () => replying,
    lastPeer() {
      if (!lastFrom) return null;
      return { pid: lastFrom, who: senderOf(deps.getState(), lastFrom).who };
    },
  };
}

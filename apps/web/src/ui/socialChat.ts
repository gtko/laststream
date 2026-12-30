import * as store from '../data/socialStore';
import { playAt } from '../data/watchWith';
import { state } from './state';
import { t } from '../i18n';
import type { PlaybackDeps } from '../data/watchWith';
import type { SocialState } from '../data/socialStore';
import type { FriendView, Message, MessageContext } from '../data/socialV2Api';

type ApiErr = { status?: number; code?: string; issues?: unknown } | null | undefined;
const asErr = (err: unknown) => err as ApiErr;

const PAGE = 50;
const NEAR_BOTTOM_PX = 48;

const pad = (n: number) => String(n).padStart(2, '0');

export const hhmm = (ms: number) => {
  const d = new Date(ms);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
};

export function posLabel(sec: unknown) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? h + ':' + pad(m) + ':' + pad(r) : m + ':' + pad(r);
}

export function sendErrorMessage(e: unknown) {
  const err = asErr(e);
  const status = err ? err.status : undefined;
  if (status === 403) return t('Tu ne peux écrire qu’à tes amis et à ton foyer.');
  if (status === 429) return t('Trop de messages d’un coup : réessaie dans une minute.');
  if (status === 0 || (err && err.code === 'network')) return t('Serveur injoignable pour le moment.');
  return t('Message non envoyé. Réessaie.');
}

const unreachable = (err: ApiErr) => err && (err.status === 0 || err.code === 'network');

export function groupErrorMessage(e: unknown, nameOf: (pid: string) => unknown = (pid) => pid) {
  const err = asErr(e);
  const status = err ? err.status : undefined;
  const code = err ? err.code : '';
  if (status === 403 && code === 'not_allowed') {
    const names = (Array.isArray(err!.issues) ? err!.issues as string[] : []).map((p) => String(nameOf(p) || t('Quelqu’un')));
    if (names.length === 1) return t('{v} n’accepte pas les messages de groupe.', { v: names[0] });
    if (names.length > 1) return t('{v} et {v2} n’acceptent pas les messages de groupe.', { v: names.slice(0, -1).join(', '), v2: names[names.length - 1] });
    return t('Une personne choisie n’accepte pas les messages de groupe.');
  }
  if (status === 403 && code === 'owner_only') return t('Seul le propriétaire du groupe peut le modifier.');
  if (status === 403) return t('Tu ne peux ajouter que tes amis.');
  if (status === 404) return t('Ce groupe n’existe plus.');
  if (status === 429) return t('Trop de groupes ou de modifications d’un coup : réessaie dans quelques minutes.');
  if (unreachable(err)) return t('Serveur injoignable pour le moment.');
  return t('Le groupe n’a pas pu être modifié. Réessaie.');
}

export function reactionErrorMessage(e: unknown) {
  const err = asErr(e);
  const status = err ? err.status : undefined;
  if (status === 409) return t('Six emojis différents au maximum par message.');
  if (status === 429) return t('Trop de réactions d’un coup : patiente un instant.');
  if (status === 403 || status === 404) return t('Tu ne peux plus réagir ici.');
  if (unreachable(err)) return t('Serveur injoignable pour le moment.');
  return t('Réaction non envoyée.');
}

export function joinErrorMessage(e: unknown) {
  const err = asErr(e);
  if (err && err.status === 429) return t('Trop de demandes d’un coup : réessaie dans quelques minutes.');
  if (err && err.status === 403) return t('Cette personne n’accepte pas cette demande.');
  if (unreachable(err)) return t('Serveur injoignable pour le moment.');
  return t('Demande non envoyée. Réessaie.');
}

export function reportErrorMessage(e: unknown) {
  const err = asErr(e);
  if (err && err.status === 429) return t('Trop de signalements d’un coup : réessaie plus tard.');
  if (unreachable(err)) return t('Serveur injoignable pour le moment.');
  return t('Signalement non envoyé. Réessaie.');
}

function titleOfContext(ctx: MessageContext, friend: FriendView | null | undefined) {
  const it = state.byKey.get((ctx.type === 'series' ? 'tv' : 'movie') + ':' + ctx.tmdbId);
  if (it && it.name) return it.name;
  const w = friend && friend.watching;
  if (w && w.tmdbId === ctx.tmdbId && w.type === ctx.type && w.title) return w.title;
  return '';
}

function contextLabel(ctx: MessageContext, title: string) {
  const at = typeof ctx.pos === 'number' && ctx.pos >= 0 ? 'à ' + posLabel(ctx.pos) + ' ' : '';
  return at + 'dans ' + (title || t('un titre'));
}

const button = (cls: string, text: string) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  return b;
};

export function createConversationRenderer({ launch, toast }: PlaybackDeps) {
  let teardown: (() => void) | null = null;

  return function renderConversation({ el, pid, friend }: { el: HTMLElement; pid: string; friend?: FriendView | null }) {
    if (teardown) teardown();
    teardown = null;
    el.textContent = '';

    const wrap = document.createElement('div');
    wrap.className = 'ss-chat';
    const more = button('btn btn-ghost btn-sm ss-chat-more', t('Charger les messages précédents'));
    more.hidden = true;
    const log = document.createElement('div');
    log.className = 'ss-chat-log';
    log.setAttribute('role', 'log');
    log.setAttribute('aria-live', 'polite');
    const status = document.createElement('p');
    status.className = 'ss-chat-status';
    status.setAttribute('role', 'status');
    const form = document.createElement('form');
    form.className = 'wp-send';
    form.noValidate = true;
    const input = document.createElement('input');
    input.type = 'text';
    input.name = 'text';
    input.autocomplete = 'off';
    input.placeholder = t('Écrire un message');
    input.setAttribute('aria-label', t('Message'));
    const send = button('btn btn-primary btn-sm', t('Envoyer'));
    send.type = 'submit';
    form.append(input, send);
    const count = document.createElement('p');
    count.className = 'ss-chat-count';
    wrap.append(more, log, status, form, count);
    el.append(wrap);

    let alive = true;
    let hasMore = false;
    let loading = true;
    let loadFailed = false;
    let sending = false;
    let marking = false;
    let markOff = false;
    let painted = false;
    let lastSig: string | null = null;
    let lastNewest: string | null = null;
    let lastOldest: string | null = null;

    const visible = () => alive && el.isConnected && !el.closest('[hidden]');
    const myPid = () => {
      const s = store.getState();
      return s.me ? s.me.pid : '';
    };
    const listOf = (s = store.getState()) => s.messages[pid] || [];
    const setStatus = (text: string, tone?: string) => {
      status.textContent = text || '';
      if (tone) status.dataset.tone = tone;
      else delete status.dataset.tone;
    };

    function contextButton(ctx: MessageContext) {
      const title = titleOfContext(ctx, friend);
      const btn = button('ss-chat-ctx', contextLabel(ctx, title));
      btn.title = t('Ouvrir ce passage dans le lecteur');
      btn.addEventListener('click', () => {
        playAt({ launch, toast }, { type: ctx.type, tmdbId: ctx.tmdbId, title, season: ctx.season, episode: ctx.episode },
          typeof ctx.pos === 'number' ? ctx.pos : 0, btn);
      });
      return btn;
    }

    function bubble(m: Message, me: string) {
      const mine = m.from === me;
      const row = document.createElement('div');
      row.className = 'ss-bub-row ' + (mine ? 'is-mine' : 'is-theirs');
      const bub = document.createElement('div');
      bub.className = 'ss-bub';
      const text = document.createElement('p');
      text.className = 'ss-bub-text';
      text.textContent = m.body;
      bub.append(text);
      if (m.context) bub.append(contextButton(m.context));
      const meta = document.createElement('p');
      meta.className = 'ss-bub-meta';
      const time = document.createElement('time');
      if (Number.isFinite(m.createdAt)) {
        time.dateTime = new Date(m.createdAt).toISOString();
        time.textContent = hhmm(m.createdAt);
      }
      meta.append(time);
      if (mine && m.readAt) meta.append(' ' + t('· Lu'));
      bub.append(meta);
      row.append(bub);
      return row;
    }

    function paintLog(list: Message[]) {
      const sig = list.map((m) => m.id + (m.readAt ? '+' : '')).join('|');
      if (painted && sig === lastSig) return;
      const me = myPid();
      const dist = log.scrollHeight - log.scrollTop;
      const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight <= NEAR_BOTTOM_PX;
      const newest = list.length ? list[list.length - 1]!.id : null;
      const oldest = list.length ? list[0]!.id : null;
      const first = !painted;
      const appended = !first && newest !== lastNewest;
      const prepended = !first && !appended && oldest !== lastOldest;
      const last = list[list.length - 1];

      log.textContent = '';
      if (!list.length) {
        if (!loading) {
          const empty = document.createElement('p');
          empty.className = 'wp-empty';
          empty.textContent = t('Aucun message pour l’instant. Écris le premier !');
          log.append(empty);
        }
      } else {
        for (const m of list) log.append(bubble(m, me));
      }
      lastSig = sig;
      lastNewest = newest;
      lastOldest = oldest;
      painted = true;
      if (first || (appended && (nearBottom || (last && last.from === me)))) log.scrollTop = log.scrollHeight;
      else if (prepended) log.scrollTop = log.scrollHeight - dist;
    }

    function paintMore() {
      more.hidden = !(hasMore || loadFailed);
      more.disabled = loading;
      more.textContent = loadFailed ? t('Réessayer le chargement') : t('Charger les messages précédents');
    }

    function updateForm() {
      const n = Array.from(input.value.trim()).length;
      const over = n > store.MESSAGE_MAX;
      count.textContent = n + ' / ' + store.MESSAGE_MAX;
      count.classList.toggle('is-over', over);
      send.disabled = sending || n === 0 || over;
    }

    async function loadFirst() {
      loading = true;
      loadFailed = false;
      setStatus('');
      lastSig = null;
      paintLog(listOf());
      paintMore();
      try {
        const merged = await store.loadMessages(pid, { limit: PAGE });
        hasMore = merged.length >= PAGE;
      } catch {
        loadFailed = true;
      }
      loading = false;
      if (!alive) return;
      setStatus(loadFailed ? t('Messages indisponibles pour le moment.') : '', loadFailed ? 'error' : '');
      lastSig = null;
      paintLog(listOf());
      paintMore();
    }

    async function loadOlder() {
      const list = listOf();
      if (loading || !list.length) return;
      loading = true;
      paintMore();
      const prev = list.length;
      try {
        const merged = await store.loadMessages(pid, { before: list[0]!.createdAt, limit: PAGE });
        hasMore = merged.length > prev;
      } catch {
        hasMore = true;
        if (alive) toast(t('Messages précédents indisponibles pour le moment.'));
      }
      loading = false;
      if (!alive) return;
      paintLog(listOf());
      paintMore();
    }

    function markNow() {
      if (marking || markOff) return;
      marking = true;
      Promise.resolve()
        .then(() => store.markRead(pid))
        .catch(() => { markOff = true; })
        .finally(() => { marking = false; });
    }

    async function sendText() {
      const text = input.value.trim();
      if (sending || !text) return;
      if (Array.from(text).length > store.MESSAGE_MAX) {
        setStatus(t('Message trop long : {MESSAGE_MAX} caractères au maximum.', { MESSAGE_MAX: store.MESSAGE_MAX }), 'error');
        return;
      }
      sending = true;
      setStatus('');
      updateForm();
      try {
        await store.sendMessage(pid, text);
        if (input.value.trim() === text) input.value = '';
      } catch (err) {
        if (alive) setStatus(sendErrorMessage(err), 'error');
      }
      sending = false;
      if (alive) {
        updateForm();
        input.focus();
      }
    }

    function onState(s: SocialState) {
      if (!visible()) return;
      paintLog(listOf(s));
      const conv = s.conversations.find((c) => c.pid === pid);
      if (conv && conv.unread > 0) markNow();
    }

    input.addEventListener('input', updateForm);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void sendText();
    });
    more.addEventListener('click', () => {
      if (loadFailed) void loadFirst();
      else void loadOlder();
    });

    const unsub = store.subscribe(onState);
    teardown = () => {
      alive = false;
      unsub();
    };

    updateForm();
    paintLog(listOf());
    markNow();
    void loadFirst();
  };
}

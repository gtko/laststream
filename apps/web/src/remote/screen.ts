import { call, UserApiError } from '../data/userApi';
import { requireBase } from '../data/config';
import { closePlayer, isPlayerFull, isPlayerOpen, leavePlayer, loadedPlayer } from '../player/sessionLoader';
import { toast } from '../ui/dom';
import { hasLayers } from '../ui/backStack';
import { goBack } from '../ui/router';
import { state } from '../ui/state';
import { CLOSE, SCREEN_KEY, pairUrl, readPair, writePair, type StoredPair } from './link';
import { spatialMove } from './spatial';
import { showRemoteFocus, withVisibleFocus } from './visibleFocus';
import { t } from '../i18n';
import { findTitles, homeRows, openTitle, titleDetail } from '../ui/remoteBrowse';
import { unlockFeature } from '../data/features';

export interface RemotePhone { rid: string; name: string; online: boolean }
type Command = { a: string; [k: string]: unknown };

export interface ScreenView {
  status: 'idle' | 'connecting' | 'ready' | 'unavailable' | 'error';
  qr: string | null;
  exp: number;
  phones: RemotePhone[];
}

const view: ScreenView = { status: 'idle', qr: null, exp: 0, phones: [] };
const listeners = new Set<(v: ScreenView) => void>();
let pair: StoredPair | null = readPair(SCREEN_KEY);
let ws: WebSocket | null = null;
let retryMs = 2000;
let retryTimer = 0;
let armTimer = 0;
let arming = 0;
let publishTimer = 0;
let lastSent = '';
let lastSentAt = 0;
let repaired = false;

export interface InputRequest { n: number; label: string; kind: string; value: string }
let input: InputRequest | null = null;
let onText: ((c: { v: string; n: number; go: boolean }) => void) | null = null;

export function requestInput(req: InputRequest | null, receive?: (c: { v: string; n: number; go: boolean }) => void): void {
  input = req;
  onText = req ? receive ?? null : null;
  publish();
}

const emit = (): void => { for (const fn of listeners) fn({ ...view, phones: [...view.phones] }); };

export function subscribe(fn: (v: ScreenView) => void): () => void {
  listeners.add(fn);
  fn({ ...view, phones: [...view.phones] });
  return () => { listeners.delete(fn); };
}

function send(msg: object): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function arm(): void {
  clearTimeout(armTimer);
  if (arming > 0) send({ t: 'arm' });
}

export function startArming(): () => void {
  arming++;
  repaired = false;
  if (ws && ws.readyState === WebSocket.OPEN) arm();
  else void connect();
  return () => {
    arming = Math.max(0, arming - 1);
    if (arming === 0) {
      clearTimeout(armTimer);
      view.qr = null;
      emit();
      if (!pair) stop();
    }
  };
}

export function revoke(rid: string): void { send({ t: 'revoke', rid }); }
export function revokeAll(): void { send({ t: 'revokeAll' }); }

export function unpair(): void {
  revokeAll();
  writePair(SCREEN_KEY, null);
  pair = null;
  stop();
  view.phones = [];
  view.status = 'idle';
  emit();
}

function stop(): void {
  clearTimeout(retryTimer);
  clearInterval(publishTimer);
  publishTimer = 0;
  const s = ws;
  ws = null;
  if (s) { s.onclose = null; try { s.close(1000, 'bye'); } catch (_) {} }
}

export function resume(): void {
  if (pair && !ws) void connect();
}

async function connect(): Promise<void> {
  clearTimeout(retryTimer);
  if (ws) return;
  view.status = 'connecting';
  emit();
  if (!pair) {
    try {
      const res = await call<{ id: string; token: string }>('/pair', { prefix: '/remote', method: 'POST' });
      pair = { id: res.id, token: res.token };
      writePair(SCREEN_KEY, pair);
    } catch (e) {
      view.status = e instanceof UserApiError && (e.status === 501 || e.status === 404) ? 'unavailable' : 'error';
      emit();
      return;
    }
  }
  let base: string;
  try { base = requireBase(); } catch (_) { view.status = 'unavailable'; emit(); return; }
  const socket = new WebSocket(base.replace(/\/+$/, '').replace(/^http/i, 'ws') + '/remote/' + pair.id + '/ws?t=' + encodeURIComponent(pair.token));
  ws = socket;
  socket.onmessage = (e) => { if (ws === socket) onMessage(String(e.data)); };
  socket.onclose = (e) => { if (ws === socket) onClose(e.code); };
}

function onClose(code: number): void {
  ws = null;
  clearInterval(publishTimer);
  publishTimer = 0;
  view.qr = null;
  if (code === CLOSE.unauthorized || code === CLOSE.ended) {
    writePair(SCREEN_KEY, null);
    pair = null;
    view.phones = [];
    if (arming > 0 && !repaired) { repaired = true; void connect(); return; }
    view.status = 'idle';
    emit();
    return;
  }
  if (code === CLOSE.replaced) { view.status = 'idle'; emit(); return; }
  view.status = 'connecting';
  emit();
  if (!pair && arming === 0) return;
  retryTimer = window.setTimeout(() => { void connect(); }, retryMs);
  retryMs = Math.min(30_000, retryMs * 2);
}

function onMessage(raw: string): void {
  let m: Record<string, unknown>;
  try { m = JSON.parse(raw); } catch (_) { return; }
  switch (m.t) {
    case 'hello':
      retryMs = 2000;
      view.status = 'ready';
      setPhones(m.remotes);
      arm();
      break;
    case 'armed':
      if (arming > 0 && pair && typeof m.k === 'string' && typeof m.exp === 'number') {
        view.qr = pairUrl(requireBase(), pair.id, m.k);
        view.exp = m.exp;
        emit();
        armTimer = window.setTimeout(arm, Math.max(10_000, m.exp - Date.now() - 20_000));
      }
      break;
    case 'remotes':
      setPhones(m.list);
      if (m.armed === false) arm();
      break;
    case 'cmd':
      if (m.c && typeof m.c === 'object') void (BROWSE[(m.c as Command).a] ? answer(m.c as Command, String(m.rid || '')) : execute(m.c as Command));
      break;
    default:
      break;
  }
}

function setPhones(list: unknown): void {
  if (!Array.isArray(list)) return;
  const before = new Set(view.phones.filter((p) => p.online).map((p) => p.rid));
  view.phones = list.filter((p) => p && typeof p.rid === 'string').map((p) => ({ rid: p.rid, name: String(p.name || t('Téléphone')), online: !!p.online }));
  if (view.phones.length) unlockFeature('telecommande');
  for (const p of view.phones) if (p.online && !before.has(p.rid)) toast(t('{name} pilote Laststream', { name: p.name }));
  emit();
  const anyOnline = view.phones.some((p) => p.online);
  if (anyOnline && !publishTimer) {
    lastSent = '';
    publishTimer = window.setInterval(publish, 1000);
    publish();
  } else if (!anyOnline && publishTimer) {
    clearInterval(publishTimer);
    publishTimer = 0;
  }
}

function routeName(): string {
  const h = location.hash || '';
  if (h === '#/search') return 'search';
  return h === '' || h === '#/' ? 'home' : 'page';
}

function snapshot(): Record<string, unknown> {
  const player = isPlayerOpen() ? loadedPlayer()?.remoteSnapshot() ?? null : null;
  return { v: 1, route: routeName(), player, input };
}

function publish(): void {
  const s = snapshot();
  const json = JSON.stringify(s);
  const now = Date.now();
  if (json === lastSent && now - lastSentAt < 5000) return;
  lastSent = json;
  lastSentAt = now;
  send({ t: 'state', s: { ...s, at: now } });
}

const publishSoon = (): void => { if (publishTimer) window.setTimeout(publish, 250); };

const KEYS: Record<string, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

function press(key: string): boolean {
  const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
  withVisibleFocus(() => target.dispatchEvent(ev));
  return ev.defaultPrevented || document.activeElement !== target;
}

function remoteBack(): void {
  if (press('Escape')) return;
  if (hasLayers()) history.back();
  else if (isPlayerFull()) leavePlayer();
  else if (state.inDetail) goBack();
}

function pressOk(): void {
  const el = document.activeElement;
  if (press('Enter')) return;
  if (el instanceof HTMLElement && el !== document.body) {
    if (el instanceof HTMLInputElement && (el.type === 'text' || el.type === 'search')) return;
    el.click();
    return;
  }
  if (isPlayerFull()) void loadedPlayer()?.remoteControl({ a: 'toggle' });
}

async function searchFor(q: string): Promise<void> {
  if (isPlayerOpen()) closePlayer();
  if (location.hash !== '#/search') location.hash = '#/search';
  const started = Date.now();
  let input = document.getElementById('search-input');
  while (!(input instanceof HTMLInputElement) && Date.now() - started < 5000) {
    await new Promise((r) => setTimeout(r, 100));
    input = document.getElementById('search-input');
  }
  if (!(input instanceof HTMLInputElement)) return;
  input.value = q;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const BROWSE: Record<string, (c: Command) => Promise<Record<string, unknown> | null>> = {
  browse: async () => ({ kind: 'rows', rows: homeRows() }),
  find: async (c) => ({ kind: 'find', q: String(c.q || ''), items: await findTitles(String(c.q || '')) }),
  detail: async (c) => ({ kind: 'detail', title: await titleDetail(String(c.key)) }),
  open: async (c) => {
    if (isPlayerOpen()) closePlayer();
    await openTitle(String(c.key), c.play === true);
    publishSoon();
    return null;
  },
};

async function answer(c: Command, rid: string): Promise<void> {
  let d: Record<string, unknown> | null;
  try { d = await (BROWSE[c.a] as (c: Command) => Promise<Record<string, unknown> | null>)(c); } catch (_) { d = { kind: 'error' }; }
  if (d && rid) send({ t: 'data', rid, d: { ...d, r: c.r } });
}

async function execute(c: Command): Promise<void> {
  const player = isPlayerOpen() ? loadedPlayer() : null;
  if (player && player.remoteControl(c)) { publishSoon(); return; }
  switch (c.a) {
    case 'nav': {
      const key = KEYS[String(c.d)];
      if (key && !press(key) && !isPlayerFull()) spatialMove(String(c.d) as 'up' | 'down' | 'left' | 'right');
      break;
    }
    case 'ok': pressOk(); break;
    case 'back': remoteBack(); break;
    case 'home':
      if (isPlayerOpen()) closePlayer();
      if (location.hash && location.hash !== '#/') location.hash = '#/';
      break;
    case 'search': await searchFor(typeof c.q === 'string' ? c.q : ''); break;
    case 'text': if (input && c.n === input.n) onText?.({ v: String(c.v ?? ''), n: input.n, go: c.go === true }); return;
    default: break;
  }
  showRemoteFocus();
  publishSoon();
}

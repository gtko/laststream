import { getState } from '../data/socialStore';
import { homeProgress } from '../data/socialV3Api';
import { userStore } from '../data/userStore';
import { NOBODY_ELSE, friendAhead, friendName } from '../data/homeSocial';
import { socialAvailable } from './socialButton';
import '../styles/homeSocial.css';
type HomeTitleProgress = Awaited<ReturnType<typeof homeProgress>>['items'][number];

type Ahead = ReturnType<typeof friendAhead>;

const TTL_MS = 5 * 60_000;
const RETRY_MS = 60_000;
const TMDB_MAX = 999_999_999;

const answers = new Map<string, { at: number; items: HomeTitleProgress[] }>();
let inflight = false;
let failedAt = 0;
let gen = 0;

const kindOf = (key: string) => (key.startsWith('tv:') ? 'series' : 'movie');
const idOf = (key: string) => Number(key.slice(key.indexOf(':') + 1));
const validId = (key: string) => { const n = idOf(key); return Number.isInteger(n) && n >= 1 && n <= TMDB_MAX; };
const initialOf = (f: Parameters<typeof friendName>[0]) => Array.from(friendName(f))[0]?.toUpperCase() || '?';
const colorOf = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#3b3750');

function setLine(card: Element, text: string) {
  let line = card.querySelector('.cont-friend');
  if (!text) { if (line) line.remove(); return; }
  if (!line) {
    line = document.createElement('span');
    line.className = 'cont-friend';
    (card.querySelector('.cont-info') || card).appendChild(line);
  }
  if (line.textContent !== text) line.textContent = text;
}

function setMarker(card: Element, ahead: Ahead) {
  let mark = card.querySelector<HTMLElement>('.cont-mark');
  card.classList.toggle('has-mark', !!ahead && ahead.marker != null);
  if (!ahead || ahead.marker == null) { if (mark) mark.remove(); return; }
  if (!mark) {
    mark = document.createElement('span');
    mark.className = 'cont-mark';
    mark.setAttribute('aria-hidden', 'true');
    (card.querySelector('.card-media') || card).appendChild(mark);
  }
  mark.textContent = initialOf(ahead.friend);
  mark.style.background = colorOf(ahead.friend.avatarColor);
  mark.style.setProperty('--p', ahead.marker + '%');
}

export function paintContinueSocial(root = document.getElementById('cont-slot'), s = getState()) {
  if (!root) return;
  const entries = new Map(userStore.continueWatching().map((p) => [p.key, p]));
  const muted = new Set((s.friends || []).filter((f) => f.muted).map((f) => f.pid));
  root.querySelectorAll<HTMLElement>('.cont-card').forEach((card) => {
    const key = card.dataset.resume as string;
    const ans = answers.get(key);
    const p = entries.get(key);
    if (!ans || !p) { setLine(card, ''); setMarker(card, null); return; }
    const ahead = friendAhead(
      { kind: kindOf(key), season: p.season, episode: p.episode, position: p.position, duration: p.duration, finished: p.finished, suggested: p.suggested },
      ans.items, muted);
    setMarker(card, ahead);
    setLine(card, ahead ? ahead.text : NOBODY_ELSE);
  });
}

export async function loadContinueSocial() {
  const root = document.getElementById('cont-slot');
  if (!root || !socialAvailable()) return;
  paintContinueSocial(root);
  const now = Date.now();
  if (inflight || now - failedAt < RETRY_MS) return;
  const keys = [...new Set(Array.from(root.querySelectorAll<HTMLElement>('.cont-card'), (c) => c.dataset.resume as string))]
    .filter((k) => k && validId(k) && !(answers.has(k) && now - answers.get(k)!.at < TTL_MS));
  if (!keys.length) return;
  inflight = true;
  const mine = gen;
  let ok = false;
  try {
    const res = await homeProgress(keys.map((k) => ({ type: kindOf(k), tmdbId: idOf(k) })));
    if (mine !== gen) return;
    const at = Date.now();
    keys.forEach((k) => answers.set(k, { at, items: [] }));
    for (const it of res.items || []) {
      const got = answers.get((it.type === 'series' ? 'tv:' : 'movie:') + it.tmdbId);
      if (got) got.items.push(it);
    }
    ok = true;
  } catch (_) { if (mine === gen) failedAt = Date.now(); } finally { if (mine === gen) inflight = false; }
  if (ok) await loadContinueSocial();
}

export function mountContinueSocial() {
  gen += 1;
  inflight = false;
  answers.clear();
  failedAt = 0;
  return loadContinueSocial();
}

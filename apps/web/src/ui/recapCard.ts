import { isKidProfile, isServerMode } from '../data/auth';
import { isRecapWindow, recapMonthFor } from '../data/retro';
import { demoState } from '../demoBoot';
import { userStore } from '../data/userStore';
import { t as tr } from '../i18n';
import { enablePush, pushAvailable, pushBlocked, pushOnHere, refreshPush } from '../data/push';
import type { PushFailure } from '../data/push';
import type { RetroResult } from '../data/retro';

type RetroModule = Omit<typeof import('./retro'), 'computeFor'> & { computeFor(year: number, month: number): Promise<RetroResult> };
type Recap = { r: RetroResult; m: RetroModule };
type Period = { year: number; month: number };

const SEEN_KEY = 'ls.recap.seen.';
const NOTIFIED_KEY = 'ls.recap.notified.';
const CHECK_MS = 3 * 60 * 60 * 1000;

const store = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};
const get = (k: string) => {
  try { return store()?.getItem(k) ?? null; } catch { return null; }
};
const set = (k: string, v: string) => {
  try { store()?.setItem(k, v); } catch {}
};

export const recapKey = ({ year, month }: Period) => year + '-' + String(month).padStart(2, '0');

const eligible = () => (isServerMode() || demoState.flags.on) && !isKidProfile();
const profileId = () => userStore.currentProfile()?.id || '';

const cache = new Map<string, Promise<Recap>>();
function recapOf(period: Period): Promise<Recap> {
  const key = profileId() + '|' + recapKey(period);
  if (!cache.has(key)) {
    const p = (import('./retro') as unknown as Promise<RetroModule>).then((m) => {
      if (!m) throw new Error('retro.js indisponible');
      return m.computeFor(period.year, period.month).then((r) => ({ r, m }));
    });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return cache.get(key) as Promise<Recap>;
}

let timer: ReturnType<typeof setInterval> | 0 = 0;

export function mountRecapCard() {
  if (!eligible()) return;
  if (!timer) timer = setInterval(() => { void maybeNotify(); }, CHECK_MS);
  void maybeNotify();
  void refreshPush(profileId());
  const now = Date.now();
  if (!isRecapWindow(now)) return;
  const period = recapMonthFor(now);
  const ym = recapKey(period);
  const pid = profileId();
  if (get(SEEN_KEY + pid) === ym) return;
  const anchor = document.getElementById('cont-slot');
  if (!anchor || document.getElementById('recap-slot')) return;
  const slot = document.createElement('div');
  slot.id = 'recap-slot';
  anchor.before(slot);
  Promise.all([recapOf(period), pushAvailable(pid)]).then(([{ r, m }, push]) => {
    if (!slot.isConnected || r.empty || profileId() !== pid) { slot.remove(); return; }
    if (!document.hidden) set(NOTIFIED_KEY + pid, ym);
    // eslint-disable-next-line laststream/no-html-sink
    slot.innerHTML = m.recapCardHTML(r, ym, notifyOffer(push));
    slot.querySelector('[data-recap-close]')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      set(SEEN_KEY + pid, ym);
      slot.remove();
    });
    slot.querySelector('[data-recap-notify]')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void askPermission(e.currentTarget as HTMLButtonElement);
    });
  }, () => slot.remove());
}

function notifyOffer(push: boolean) {
  if (push) return !pushOnHere(profileId()) && !pushBlocked();
  const N = globalThis.Notification;
  return typeof N === 'function' && N.permission === 'default';
}

async function askLocalPermission() {
  const N = globalThis.Notification;
  if (typeof N !== 'function') return 'unsupported';
  try {
    return await N.requestPermission();
  } catch {
    return 'default';
  }
}

async function askPermission(btn: HTMLButtonElement) {
  btn.disabled = true;
  let result: true | PushFailure | 'local' = await enablePush(profileId());
  if (result === 'unavailable' || result === 'unsupported') {
    const local = await askLocalPermission();
    result = local === 'granted' ? 'local' : local === 'denied' ? 'denied' : 'unavailable';
  }
  btn.hidden = true;
  const note = btn.parentElement?.querySelector<HTMLElement>('[data-recap-note]');
  if (note) {
    note.textContent = result === true
      ? tr('C’est noté : tu seras prévenu au début de chaque mois, même app fermée.')
      : result === 'local'
        ? tr('C’est noté : tu seras prévenu au début de chaque mois.')
        : result === 'denied'
          ? tr('Notifications refusées : le récap restera sur l’accueil.')
          : tr('Impossible pour le moment : réessaie depuis Réglages, Profil et compte.');
    note.hidden = false;
  }
}

async function maybeNotify() {
  const N = globalThis.Notification;
  const now = Date.now();
  if (!eligible() || typeof N !== 'function' || N.permission !== 'granted' || !document.hidden || !isRecapWindow(now)) return;
  if (pushOnHere(profileId())) return;
  const period = recapMonthFor(now);
  const ym = recapKey(period);
  const pid = profileId();
  if (get(NOTIFIED_KEY + pid) === ym || get(SEEN_KEY + pid) === ym) return;
  let r: RetroResult;
  try {
    ({ r } = await recapOf(period));
  } catch {
    return;
  }
  if (r.empty || get(NOTIFIED_KEY + pid) === ym) return;
  set(NOTIFIED_KEY + pid, ym);
  try {
    const { m } = await recapOf(period);
    const n = new N(m.recapTitle(r), { body: m.recapLine(r), icon: '/icons/icon-192.png', tag: 'laststream-recap-' + ym });
    n.onclick = () => {
      try { globalThis.focus(); } catch {}
      location.hash = '#/retro/' + ym;
      n.close();
    };
  } catch {
  }
}

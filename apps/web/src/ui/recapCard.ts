/* Récap mensuel (LAST-1699) : les premiers jours du mois, une grande carte en tête de l'accueil annonce le récap du mois
 * précédent (affiches, heures, profil cinéphile) et l'ouvre en plein écran (#/retro/AAAA-MM). Si le système l'autorise,
 * une notification le signale aussi quand l'app tourne en arrière-plan (onglet ouvert, app de bureau dans la zone de
 * notification) au moment où le mois change. Notifications push (LAST-1701) : « Me prévenir chaque mois » abonne l'appareil
 * (data/push.ts) et le serveur prévient le 1er au soir, même app fermée ; la notification locale ne sert plus alors.
 * Module chargé à la demande par l'accueil ; le calcul (ui/retro.js) n'est chargé que pendant la fenêtre du récap. */
import { isKidProfile, isServerMode } from '../data/auth';
import { isRecapWindow, recapMonthFor } from '../data/retro';
import { demoState } from '../demoBoot';
import { userStore } from '../data/userStore';
import { t as tr } from '../i18n';
import { enablePush, pushAvailable, pushBlocked, pushOnHere, refreshPush } from '../data/push';
import type { PushFailure } from '../data/push';
import type { RetroResult } from '../data/retro';

/** Module du récap (ui/retro.js), chargé à la demande. */
type RetroModule = Omit<typeof import('./retro.js'), 'computeFor'> & { computeFor(year: number, month: number): Promise<RetroResult> };
/** Récap calculé et module qui sait l'afficher. */
type Recap = { r: RetroResult; m: RetroModule };
/** Période d'un récap mensuel. */
type Period = { year: number; month: number };

/** Carte écartée (croix) : « AAAA-MM » du récap, par profil. */
const SEEN_KEY = 'ls.recap.seen.';
/** Notification déjà montrée : « AAAA-MM » du récap, par profil. */
const NOTIFIED_KEY = 'ls.recap.notified.';
/** Vérification périodique (app restée ouverte au changement de mois). */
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
  try { store()?.setItem(k, v); } catch { /* stockage indisponible : la carte reviendra */ }
};

/** « 2026-11 » : clé d'un récap mensuel (et fin de l'adresse #/retro/2026-11). */
export const recapKey = ({ year, month }: Period) => year + '-' + String(month).padStart(2, '0');

/** Compte connecté (l'historique est sur le serveur) ou démo, jamais un profil enfant. */
const eligible = () => (isServerMode() || demoState.flags.on) && !isKidProfile();
const profileId = () => userStore.currentProfile()?.id || '';

/** Récap calculé par période et par profil, pour la session (la carte et la notification le partagent). */
const cache = new Map<string, Promise<Recap>>();
function recapOf(period: Period): Promise<Recap> {
  const key = profileId() + '|' + recapKey(period);
  if (!cache.has(key)) {
    // Module absent : chargement en échec neutralisé par preloadReload (la page se recharge), l'import rend alors undefined.
    const p = (import('./retro.js') as unknown as Promise<RetroModule>).then((m) => {
      if (!m) throw new Error('retro.js indisponible');
      return m.computeFor(period.year, period.month).then((r) => ({ r, m }));
    });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return cache.get(key) as Promise<Recap>;
}

let timer: ReturnType<typeof setInterval> | 0 = 0;

/** Accueil affiché : pose la carte si c'est le moment, et arme la vérification de la notification. */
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
    // L'utilisateur voit la carte : la notification de ce mois n'a plus lieu d'être.
    if (!document.hidden) set(NOTIFIED_KEY + pid, ym);
    // eslint-disable-next-line laststream/no-html-sink -- gabarit de ui/retro.js, textes dynamiques échappés par esc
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

/**
 * Bouton « Me prévenir chaque mois » : appareil pas encore abonné aux notifications push pour ce profil (navigateur ou app
 * Android), ou à défaut navigateur qui sait notifier localement et à qui la question n'a pas été posée.
 * `push` : l'appareil a une voie de push vers ce serveur.
 */
function notifyOffer(push: boolean) {
  if (push) return !pushOnHere(profileId()) && !pushBlocked();
  const N = globalThis.Notification;
  return typeof N === 'function' && N.permission === 'default';
}

/** Repli sans push (serveur sans clés, navigateur sans service de push) : permission des notifications locales. */
async function askLocalPermission() {
  const N = globalThis.Notification;
  if (typeof N !== 'function') return 'unsupported';
  try {
    return await N.requestPermission();
  } catch {
    return 'default'; // ancien navigateur ou refus du système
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

/**
 * Notification du récap : une fois par mois et par profil, seulement si l'app est en arrière-plan (sinon la carte suffit)
 * et que le récap n'est pas vide. Un clic ouvre le récap.
 */
async function maybeNotify() {
  const N = globalThis.Notification;
  const now = Date.now();
  if (!eligible() || typeof N !== 'function' || N.permission !== 'granted' || !document.hidden || !isRecapWindow(now)) return;
  // Appareil abonné aux notifications push : le serveur s'en charge, même app fermée.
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
      try { globalThis.focus(); } catch { /* fenêtre déjà au premier plan */ }
      location.hash = '#/retro/' + ym;
      n.close();
    };
  } catch {
    // Android (WebView) : pas de notification construite depuis la page ; la carte de l'accueil prend le relais.
  }
}

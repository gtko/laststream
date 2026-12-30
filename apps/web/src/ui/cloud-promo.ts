import { auth, isKidProfile, isServerMode } from '../data/auth';
import { getBase, isAndroidApp, isOfficialBase } from '../data/config';
import { isStoreBuild } from '../data/distribution';
import { showPrices } from '../data/flags';
import { demoState } from '../demoBoot';
import { connectShell, isShellEnvironment, openExternal } from '../player/shell';
import { esc } from './util';
import { t } from '../i18n';
import famille from '../assets/cloud-promo/famille.webp';
import sansServeur from '../assets/cloud-promo/sans-serveur.webp';
import pcEteint from '../assets/cloud-promo/pc-eteint.webp';
import '../styles/cloud-promo.css';

export const PROMO_KEY = 'ls.cloudPromo';
const OFFER_URL = 'https://www.laststream.app/#tarif';
const DAY = 24 * 60 * 60 * 1000;
export const FIRST_DELAY = 3 * DAY;
export const GAP = 10 * DAY;
export const SNOOZE = 30 * DAY;

export const VARIANTS = [
  {
    id: 'famille', img: famille,
    title: t('Toute la famille, sans rien installer.'),
    text: t('Chacun son profil, sa liste et sa progression, sur la télé, le téléphone ou la tablette. Un seul abonnement couvre tout le foyer.'),
  },
  {
    id: 'sans-serveur', img: sansServeur,
    title: t('Zéro tracas : ni serveur, ni NAS.'),
    text: t('Plus de mises à jour à surveiller, de sauvegardes à faire ou de ports à ouvrir. On s’occupe des serveurs, tu profites de tes séries.'),
  },
  {
    id: 'pc-eteint', img: pcEteint,
    title: t('Ton PC peut enfin dormir.'),
    text: t('Plus besoin de laisser un ordinateur allumé jour et nuit pour regarder depuis le canapé. Laststream en ligne tourne pour toi.'),
  },
];

export interface PromoState { first: number; next: number; day: string | null; idx: number; off: boolean }
type Variant = (typeof VARIANTS)[number];

const dayOf = (now: number) => {
  const d = new Date(now);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

export function decide(st: Partial<PromoState> | null, now: number): { st: PromoState; variant: Variant | null } {
  const s: PromoState = st && typeof st === 'object' && Number.isFinite(st.next)
    ? { first: st.first as number, next: st.next as number, day: typeof st.day === 'string' ? st.day : null, idx: Number(st.idx) || 0, off: st.off === true }
    : { first: now, next: now + FIRST_DELAY, day: null, idx: 0, off: false };
  if (s.off) return { st: s, variant: null };
  const today = dayOf(now);
  if (s.day && s.day !== today) { s.next = now + GAP; s.idx += 1; s.day = null; }
  if (now < s.next) return { st: s, variant: null };
  s.day = today;
  return { st: s, variant: VARIANTS[s.idx % VARIANTS.length] };
}

export const snooze = (st: PromoState, now: number): PromoState => ({ ...st, next: now + SNOOZE, day: null, idx: (Number(st.idx) || 0) + 1 });
export const stop = (st: PromoState): PromoState => ({ ...st, off: true, day: null });

function read(storage: Storage | null): Partial<PromoState> | null {
  try {
    const raw = storage ? storage.getItem(PROMO_KEY) : null;
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}
function write(storage: Storage | null, st: PromoState) {
  try { (storage as Storage).setItem(PROMO_KEY, JSON.stringify(st)); } catch (_) {}
}

function promoEligible() {
  if (isStoreBuild()) return false;
  if (demoState.flags.on || !isServerMode() || isKidProfile()) return false;
  if (auth.community) return false;
  return !isOfficialBase(getBase());
}

function promoHTML(v: Variant) {
  return '<aside class="cpromo" aria-labelledby="cpromo-t" data-cpromo="' + esc(v.id) + '">' +
    '<div class="cpromo-art"><img src="' + esc(v.img) + '" alt="" width="960" height="536" loading="lazy" decoding="async"></div>' +
    '<div class="cpromo-body">' +
      '<p class="cpromo-k">' + esc(t('Laststream en ligne')) + ' <span class="cpromo-tag">' + esc(t('suggestion')) + '</span></p>' +
      '<h2 class="cpromo-title" id="cpromo-t">' + esc(v.title) + '</h2>' +
      '<p class="cpromo-text">' + esc(v.text) + '</p>' +
      '<ul class="cpromo-pts"><li>' + esc(showPrices() ? t('24 € par an, soit 2 € par mois') : t('Bientôt')) + '</li><li>' + esc(t('Tout le foyer')) + '</li><li>' + esc(t('Résiliable quand tu veux')) + '</li></ul>' +
      '<div class="cpromo-actions">' +
        '<a class="btn btn-primary cpromo-go" href="' + OFFER_URL + '" target="_blank" rel="noopener" data-cpromo-go>' + esc(t('Découvrir l’offre')) + '</a>' +
        '<button type="button" class="cpromo-never" data-cpromo-never>' + esc(t('Ne plus afficher')) + '</button>' +
      '</div>' +
      '<p class="cpromo-note">' + esc(t('Ton serveur continue de fonctionner comme aujourd’hui.')) + '</p>' +
    '</div>' +
    '<button type="button" class="cpromo-close" aria-label="' + esc(t('Fermer la suggestion')) + '" data-cpromo-close>' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>' +
    '</button></aside>';
}

function openOffer(e: Event) {
  if (isAndroidApp()) { e.preventDefault(); window.open(OFFER_URL, '_system'); return; }
  if (!('__TAURI_INTERNALS__' in window) && isShellEnvironment()) {
    e.preventDefault();
    connectShell().then((t) => { if (t) openExternal(t, OFFER_URL); else window.open(OFFER_URL, '_blank', 'noopener'); }, () => window.open(OFFER_URL, '_blank', 'noopener'));
  }
}

export function renderCloudPromo(deps: { document?: Document; storage?: Storage | null; now?: () => number; eligible?: () => boolean } = {}) {
  const slot = (deps.document || document).getElementById('promo-slot');
  if (!slot) return;
  const storage = deps.storage === undefined ? globalThis.localStorage : deps.storage;
  const now = deps.now ? deps.now() : Date.now();
  const eligible = deps.eligible ? deps.eligible() : promoEligible();
  if (!eligible) { slot.innerHTML = ''; return; }
  const { st, variant } = decide(read(storage), now);
  write(storage, st);
  if (!variant) { slot.innerHTML = ''; return; }
  // eslint-disable-next-line laststream/no-html-sink
  slot.innerHTML = promoHTML(variant);
  const close = (next: PromoState) => { write(storage, next); slot.innerHTML = ''; };
  (slot.querySelector('[data-cpromo-close]') as HTMLElement).addEventListener('click', () => close(snooze(st, deps.now ? deps.now() : Date.now())));
  (slot.querySelector('[data-cpromo-never]') as HTMLElement).addEventListener('click', () => close(stop(st)));
  (slot.querySelector('[data-cpromo-go]') as HTMLElement).addEventListener('click', openOffer);
}

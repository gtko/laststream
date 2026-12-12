/* Rail latéral (maquette « A · Rail latéral », 2026-12-11) : remplace les liens de la barre du haut, en mode TV et sur bureau.
 * Bureau (écran d'au moins 1024 px) : il s'ouvre au survol de la souris ; la barre du haut ne garde que ses actions à droite.
 * Une colonne d'icônes à gauche ; flèche gauche (au bout de ce qui est à gauche) l'ouvre avec les libellés, haut / bas y
 * choisissent, OK ouvre, droite ou Retour referme et rend le focus là où il était. Profil adulte connecté ou local ; le profil
 * enfant garde sa barre (pas de rail). En TV, le rail d'amis de droite est masqué (« Ensemble » montre qui est en ligne) ; au bureau il reste, et « Amis » ouvre la liste complète. */
import { isKidProfile, isProfileLocked, isServerMode } from '../data/auth';
import { channelsOn } from '../data/flags';
import { getState, subscribe } from '../data/socialStore';
import { userStore } from '../data/userStore';
import { avatarAttrs } from './avatar-art';
import { pushLayer } from './backStack';
import { brandMark } from './fragments';
import { ICON } from './icons';
import { socialAvailable } from './socialButton';
import { esc } from './util';
import { focusFirstOnScreen } from '../remote/spatial';
import { t } from '../i18n';
import '../styles/tvRail.css';

/** Entrée du rail : identifiant, adresse, attributs du lien (data-go…), icône, libellé. */
export interface RailEntry { id: string; href: string; attrs: string; icon: keyof typeof ICON; label: string }

/** Ce que le rail affiche : réseau social (Ensemble), chaînes YouTube / Twitch (Streaming), changement de profil possible. */
export interface RailOptions { social: boolean; streaming: boolean; canSwitch: boolean }

/** Entrées du rail, dans l'ordre. Fonction pure, testée. */
export function railEntries(o: RailOptions): RailEntry[] {
  const go = ' data-go';
  return [
    { id: 'search', href: '#/search', attrs: go, icon: 'search', label: t('Rechercher') },
    { id: 'home', href: '#/', attrs: go, icon: 'home', label: t('Accueil') },
    { id: 'tonight', href: '#/choisir', attrs: go + ' data-tvr-accent', icon: 'dice', label: t('Ce soir ?') },
    { id: 'series', href: '#/series', attrs: go, icon: 'layers', label: t('Séries') },
    { id: 'films', href: '#/films', attrs: go, icon: 'film', label: t('Films') },
    { id: 'scenes', href: '#/scenes', attrs: go, icon: 'star', label: t('Scènes cultes') },
    { id: 'tv', href: '#/tele', attrs: go, icon: 'tv', label: t('TV') },
    ...(o.streaming ? [{ id: 'streaming', href: '#/streaming', attrs: go, icon: 'party' as const, label: t('Streaming') }] : []),
    { id: 'documentaires', href: '#/documentaires', attrs: go, icon: 'compass', label: t('Documentaires') },
    ...(o.social ? [{ id: 'ensemble', href: '#/ensemble', attrs: go, icon: 'users' as const, label: t('Ensemble') },
      // Liste d'amis complète (recherche, demandes, discussions) : ouvre le panneau des amis, comme l'ancien bouton de la barre du haut.
      { id: 'friends', href: '#/friends', attrs: ' data-soc-open', icon: 'forum' as const, label: t('Amis') }] : []),
    { id: 'library', href: '#/library', attrs: ' data-libnav', icon: 'list', label: t('Ma liste') },
    { id: 'settings', href: '#/settings', attrs: ' data-settings', icon: 'gear', label: t('Réglages') },
  ];
}

/** Préfixes d'adresse de chaque entrée (la plus longue gagne) : la page affichée est marquée dans le rail. */
const ROUTES: [string, string][] = [
  ['#/search', 'search'], ['#/choisir', 'tonight'], ['#/series', 'series'], ['#/films', 'films'], ['#/scenes', 'scenes'],
  ['#/tele', 'tv'], ['#/tv-live', 'tv'], ['#/streaming', 'streaming'], ['#/documentaires', 'documentaires'],
  ['#/ensemble', 'ensemble'], ['#/friends', 'friends'], ['#/library', 'library'], ['#/settings', 'settings'],
];

/** Entrée de la page `hash` (« #/series/… » → series, accueil → home), ou '' pour une page sans entrée (fiche…). Pure, testée. */
export function currentEntry(hash: string): string {
  if (hash === '' || hash === '#' || hash === '#/') return 'home';
  const hit = ROUTES.find(([p]) => hash === p || hash.startsWith(p + '/') || hash.startsWith(p + '?'));
  return hit ? hit[1] : '';
}

/** Nombre d'amis et de profils du foyer en ligne (chacun une fois). Pure, testée. */
export function onlineCount(s: { friends: { pid: string; status: string }[]; household?: { pid: string; status: string }[] }): number {
  const on = new Set<string>();
  [...s.friends, ...(s.household || [])].forEach((f) => { if (f.status !== 'offline') on.add(f.pid); });
  return on.size;
}

const itemHTML = (e: RailEntry, current: string, online: number) => {
  const cur = e.id === current ? ' aria-current="page"' : '';
  const badge = e.id === 'ensemble' && online > 0 ? '<span class="tvr-x tvr-online">' + esc(t('{n} en ligne', { n: online })) + '</span>' : '';
  return '<a href="' + e.href + '"' + e.attrs + cur + ' class="tvr-i" data-tvr="' + e.id + '"' +
    ' aria-label="' + esc(e.label + (online > 0 && e.id === 'ensemble' ? ', ' + t('{n} en ligne', { n: online }) : '')) + '">' +
    '<span class="tvr-ico">' + ICON[e.icon] + (badge ? '<span class="tvr-dot" aria-hidden="true"></span>' : '') + '</span>' +
    '<span class="tvr-l">' + esc(e.label) + '</span>' + badge + '</a>';
};

/** Avatar du profil en bas du rail : change de profil (compte du serveur, profil non verrouillé), sinon simple repère. */
function profileHTML(canSwitch: boolean) {
  const p = userStore.currentProfile();
  const name = p.name || '?';
  const av = '<span class="tvr-ico"><span class="avatar tvr-av"' + (p.avatarColor || p.avatar ? avatarAttrs(p.avatar, p.avatarColor) : '') + '>' +
    esc(name.slice(0, 1).toUpperCase()) + '</span></span>';
  const label = '<span class="tvr-l tvr-who"><span>' + esc(name) + '</span>' + (canSwitch ? '<span class="tvr-sub">' + t('Changer de profil') + '</span>' : '') + '</span>';
  return canSwitch
    ? '<button type="button" class="tvr-i tvr-me" data-nav-switch data-tvr="profile" aria-label="' + esc(t('Profil {name}, changer de profil', { name })) + '">' + av + label + '</button>'
    : '<div class="tvr-i tvr-me">' + av + label + '</div>';
}

/** Contenu du rail. Fonction pure (hors profil affiché), testée. */
export function railHTML(o: RailOptions, current: string, online = 0): string {
  const entries = railEntries(o);
  const bottom = new Set(['settings']);
  const main = entries.filter((e) => !bottom.has(e.id)).map((e) => itemHTML(e, current, online)).join('');
  const foot = entries.filter((e) => bottom.has(e.id)).map((e) => itemHTML(e, current, online)).join('');
  return '<div class="tvr-brand" aria-hidden="true">' + brandMark() + '<span class="wordmark">last<span class="wm-accent">stream</span></span></div>' +
    '<div class="tvr-list">' + main + '</div><div class="tvr-foot">' + foot + profileHTML(o.canSwitch) + '</div>';
}

// ---------- Comportement ----------
const RAIL_ID = 'tv-rail';
const rail = () => document.getElementById(RAIL_ID);
const items = (r: HTMLElement) => Array.from(r.querySelectorAll<HTMLElement>('a.tvr-i, button.tvr-i'));
const inRail = (el: unknown): el is Element => el instanceof Element && !!el.closest('#' + RAIL_ID);

/** Dernier élément de la page choisi avant d'entrer dans le rail : le focus y revient en sortant. */
let lastOutside: HTMLElement | null = null;
let releaseBack: (() => void) | null = null;
let online = 0;
let wired = false;

const options = (): RailOptions => ({ social: socialAvailable(), streaming: channelsOn(), canSwitch: isServerMode() && !isProfileLocked() });

/** Écran de bureau assez large pour le rail (en dessous : barre du haut et barre du bas du mobile). */
/** Mode TV en cours (posé sur <html> par applyDeviceMode). */
const tvMode = () => document.documentElement.dataset.device === 'tv';

const wide = () => typeof matchMedia === 'function' && matchMedia('(min-width: 1024px)').matches;

/** Le rail n'est pas pour le profil enfant (il garde sa barre) ; hors TV, seulement sur un écran large. */
const wanted = () => !isKidProfile() && (tvMode() || wide());

/** Redessine le rail (sauf s'il a le focus : seule la page marquée change). */
function paint() {
  const r = rail();
  if (!r) return;
  const current = currentEntry(location.hash);
  if (r.contains(document.activeElement)) {
    items(r).forEach((el) => { if (el.dataset.tvr === current) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); });
    return;
  }
  const html = railHTML(options(), current, online);
  // eslint-disable-next-line laststream/no-html-sink -- libellés traduits et nom du profil échappés par esc (railHTML)
  if (r.innerHTML !== html) r.innerHTML = html;
}

function setOpen(open: boolean) {
  const r = rail();
  if (!r || r.classList.contains('is-open') === open) return;
  r.classList.toggle('is-open', open);
  document.documentElement.classList.toggle('tv-rail-open', open);
  if (open) releaseBack = pushLayer(() => { releaseBack = null; leaveRail(); });
  else if (releaseBack) { releaseBack(); releaseBack = null; }
}

/** Ouvre le rail sur l'entrée de la page affichée (sinon Accueil). Faux si le rail n'est pas là ou si une fenêtre est ouverte. */
export function openTvRail(): boolean {
  const r = rail();
  const modal = document.getElementById('modal');
  if (!r || r.hidden || (modal && !modal.hidden) || document.querySelector('.sh-veil')) return false;
  const list = items(r);
  const target = list.find((el) => el.getAttribute('aria-current') === 'page') || list.find((el) => el.dataset.tvr === 'home') || list[0];
  if (!target) return false;
  target.focus();
  return r.contains(document.activeElement);
}

/** Sort du rail : le focus revient sur l'élément quitté, sinon sur le bouton principal de l'écran. */
function leaveRail() {
  setOpen(false);
  const back = lastOutside;
  if (back && back.isConnected && back.getClientRects().length) back.focus();
  else focusFirstOnScreen();
}

const step = (r: HTMLElement, dir: number) => {
  const list = items(r);
  const i = list.indexOf(document.activeElement as HTMLElement);
  const next = list[Math.min(list.length - 1, Math.max(0, i + dir))];
  if (next && next !== document.activeElement) next.focus();
};

/** Flèches et Retour dans le rail : avant la navigation commune (tvNav), qui ne voit pas ces touches. */
function onKey(e: KeyboardEvent) {
  const r = rail();
  if (!r || !inRail(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  if (k === 'ArrowUp' || k === 'ArrowDown') step(r, k === 'ArrowDown' ? 1 : -1);
  else if (k === 'ArrowRight' || k === 'Escape' || k === 'GoBack' || k === 'BrowserBack') leaveRail();
  else if (k !== 'ArrowLeft') return;
  e.preventDefault();
  e.stopPropagation();
}

function onFocusIn(e: FocusEvent) {
  if (inRail(e.target)) { setOpen(true); return; }
  if (e.target instanceof HTMLElement && e.target !== document.body) lastOutside = e.target;
  setOpen(false);
}

/** Survol à la souris (bureau) : le rail s'ouvre par-dessus la page, sans prendre le focus ni la touche Retour. */
function onHover(e: MouseEvent) {
  const r = rail();
  if (!r) return;
  const open = e.type === 'mouseenter';
  if (!open && r.contains(document.activeElement)) return; // ouvert au clavier : il reste ouvert
  r.classList.toggle('is-open', open);
  r.classList.toggle('is-hover', open);
}

/** Choix d'une entrée : le rail se referme, et le focus va sur la nouvelle page dès qu'elle est dessinée. */
function onClick(e: MouseEvent) {
  if (!inRail(e.target) || !(e.target as Element).closest('.tvr-i')) return;
  lastOutside = null;
  setOpen(false);
  rail()?.classList.remove('is-open', 'is-hover');
  (document.activeElement as HTMLElement | null)?.blur();
  if (!tvMode()) return; // souris : rien ne prend le focus d'office
  window.setTimeout(() => { if (document.activeElement === document.body || !document.activeElement) focusFirstOnScreen(); }, 700);
}

/** Pose le rail (une seule fois) et le tient à jour : page affichée, profil, amis en ligne. */
export function mountTvRail(): void {
  const sync = () => {
    let r = rail();
    if (!wanted()) {
      if (r) r.hidden = true;
      document.documentElement.classList.remove('has-tv-rail');
      return;
    }
    if (!r) {
      r = document.createElement('nav');
      r.id = RAIL_ID;
      r.className = 'tv-rail';
      r.setAttribute('aria-label', t('Menu principal'));
      r.addEventListener('keydown', onKey);
      r.addEventListener('click', onClick);
      r.addEventListener('mouseenter', onHover);
      r.addEventListener('mouseleave', onHover);
      document.body.appendChild(r);
    }
    r.hidden = false;
    document.documentElement.classList.add('has-tv-rail');
    paint();
  };
  sync();
  if (wired) return;
  wired = true;
  window.addEventListener('hashchange', sync);
  if (typeof matchMedia === 'function') matchMedia('(min-width: 1024px)').addEventListener?.('change', sync);
  document.addEventListener('focusin', onFocusIn);
  subscribe((s) => { const n = onlineCount(s); if (n !== online) { online = n; paint(); } });
  online = onlineCount(getState());
  paint();
}

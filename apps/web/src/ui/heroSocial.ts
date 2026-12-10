/* Ligne sociale du héros de l'accueil : « Léa, Tom et Sam veulent le voir » et bouton « Je viens à 21 h » (LAST-193).
 * Données : data/homeSocial.ts (état du store social, source de soirées isolée). Absente sans ami concerné, sur un profil enfant
 * et hors compte connecté. Module léger : pas d'illustration d'avatar ici (initiales sur la couleur du profil). */
import { getState, subscribe, type SocialState } from '../data/socialStore';
import type { MediaKind } from '@laststream/protocol/social';
import { eveningFor, eveningTime, friendName, hasEveningJoin, joinEvening, wantNames, wantVerb, wantersOf } from '../data/homeSocial';
import { toast } from './dom.js';
import { ICON } from './icons';
import { socialAvailable } from './socialButton';
import { esc } from './util.js';
import { t } from '../i18n';

/** Titre du héros. */
interface HeroItem { key: string; id: string | number; type: string }

const colorOf = (c: unknown) => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#3b3750');
const kindOf = (it: HeroItem): MediaKind => (it.type === 'tv' ? 'series' : 'movie');
const initials = (f: Parameters<typeof friendName>[0]) => esc(Array.from(friendName(f)).slice(0, 2).join('').toUpperCase());

/** Titre du catalogue -> référence du protocole (null si l'identifiant n'est pas numérique). */
function refOf(it: HeroItem) {
  const tmdbId = Number(it.id);
  return Number.isInteger(tmdbId) && tmdbId > 0 ? { type: kindOf(it), tmdbId } : null;
}

/** Contenu de la ligne (sans conteneur) : pile d'avatars et phrase. Chaîne vide s'il n'y a pas d'ami concerné. */
export function heroSocialInner(it: HeroItem, s: SocialState = getState(), now = Date.now()) {
  const ref = socialAvailable() ? refOf(it) : null;
  if (!ref) return '';
  const friends = wantersOf(s, ref.type, ref.tmdbId, now);
  if (!friends.length) return '';
  const { shown, more } = wantNames(friends.map(friendName));
  const bold = shown.map((n) => '<b>' + esc(n) + '</b>');
  const names = more
    ? bold.join(', ') + ' et ' + more + (more > 1 ? ' autres' : ' autre')
    : bold.length > 1 ? bold.slice(0, -1).join(', ') + ' et ' + bold[bold.length - 1] : bold[0];
  const ev = eveningFor(ref.type, ref.tmdbId, now);
  const stack = friends.slice(0, 3).map((f) => '<span class="hs-av" style="background:' + colorOf(f.avatarColor) + '">' + initials(f) + '</span>').join('');
  return '<span class="hs-stack" aria-hidden="true">' + stack + '</span>' +
    '<span class="hs-text">' + names + ' ' + wantVerb(friends.length) + (ev ? ' ' + t('— soirée proposée à {startsAt}', { startsAt: eveningTime(ev.startsAt) }) : '') + '</span>';
}

/** Bouton « Je viens à 21 h » : seulement quand une soirée est proposée sur ce titre et qu'une action d'inscription est branchée. */
export function heroEveningInner(it: HeroItem, _s?: SocialState, now = Date.now()) {
  const ref = socialAvailable() && hasEveningJoin() ? refOf(it) : null;
  const ev = ref ? eveningFor(ref.type, ref.tmdbId, now) : null;
  if (!ev) return '';
  return '<button type="button" class="btn btn-ghost" data-hero-evening="' + esc(ev.id) + '">' + ICON.users + '<span>' + t('Je viens à {startsAt}', { startsAt: eveningTime(ev.startsAt) }) + '</span></button>';
}

/** Conteneurs de la diapositive : remplis ici, puis tenus à jour par paintHeroSocial. Vides hors social. */
export function heroSocialHTML(it: HeroItem) {
  if (!socialAvailable()) return '';
  return '<div class="hero-social" data-hero-social="' + esc(it.key) + '">' + heroSocialInner(it) + '</div>';
}
export function heroEveningHTML(it: HeroItem) {
  if (!socialAvailable()) return '';
  return '<span class="hs-evening" data-hero-evening-slot="' + esc(it.key) + '">' + heroEveningInner(it) + '</span>';
}

/** Dernier HTML écrit dans chaque conteneur : le DOM relu ne reprend pas toujours le HTML écrit (apostrophes, guillemets), donc on compare ici. */
const written = new WeakMap<Element, string>();

/** Redessine la ligne et le bouton de chaque diapositive affichée si l'état a changé (rien ne bouge sinon). `items` : titres du héros. */
export function paintHeroSocial(items: HeroItem[], s: SocialState = getState()) {
  const byKey = new Map(items.map((it) => [it.key, it]));
  const fill = (sel: string, attr: string, inner: (it: HeroItem, s: SocialState) => string) => document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
    const it = byKey.get(el.dataset[attr] as string);
    if (!it) return;
    const html = inner(it, s);
    if (written.get(el) === html) return;
    written.set(el, html);
    // eslint-disable-next-line laststream/no-html-sink -- noms échappés par esc (heroSocialInner, heroEveningInner)
    el.innerHTML = html;
  });
  fill('#app [data-hero-social]', 'heroSocial', heroSocialInner);
  fill('#app [data-hero-evening-slot]', 'heroEveningSlot', heroEveningInner);
}

let itemsOf: () => HeroItem[] = () => [];
let watching = false;

/** Branche une fois l'abonnement au store : la ligne suit les amis et l'activité en direct, sans nouvelle requête. */
export function watchHeroSocial(items: () => HeroItem[]) {
  itemsOf = items;
  if (watching) return;
  watching = true;
  subscribe((s) => paintHeroSocial(itemsOf(), s));
}

document.addEventListener('click', (e) => {
  const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-hero-evening]') : null;
  if (!b) return;
  e.preventDefault();
  void joinEvening(b.dataset.heroEvening as string).then((ok) => { if (!ok) toast(t('Cette soirée n’est plus disponible.')); });
});

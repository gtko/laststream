/* Widget « À découvrir » de l'accueil : tant qu'il reste des fonctions jamais essayées, trois d'entre elles (d'autres
 * chaque jour) avec comment s'en servir et « Essayer », plus l'avancement des badges et un lien vers le tableau
 * (#/fonctions). Disparaît quand tout est débloqué ; une croix le masque une semaine. Jamais pour un profil enfant.
 * Affichage et essais relayés à PostHog. Module chargé à la demande par l'accueil (ui/home.js). */
import '../styles/featureHome.css';
import { isKidProfile } from '../data/auth';
import { onFeatureUnlocked, trackFeature } from '../data/features';
import { dayOf, FEATURE_IDS, isFeatureId, progressOf, suggestFeatures, type Badges, type FeatureId } from '../data/featuresCore';
import { readBadges, readBadgesHidden, writeBadgesHidden } from '../data/badgesStore';
import { t as tr } from '../i18n';
import { featureAvailable, featureInfo } from './featureCatalog';
import { ICON } from './icons';
import { esc } from './util';

const SLOT = 'feat-home-slot';
/** Fonctions proposées à la fois. */
export const SUGGESTED = 3;
/** Jours pendant lesquels la croix masque le widget. */
export const HIDE_DAYS = 7;
const DAY_MS = 86_400_000;
let subscribed = false;

/** Vrai si la croix a été touchée il y a moins de HIDE_DAYS jours. */
export function hiddenNow(hiddenDay: string | null, now: number): boolean {
  if (!hiddenDay) return false;
  const t = Date.parse(hiddenDay + 'T00:00:00Z');
  return Number.isFinite(t) && now - t < HIDE_DAYS * DAY_MS;
}

/** Carte d'une fonction proposée : badge verrouillé, nom, comment s'en servir. */
function itemHTML(id: FeatureId): string {
  const f = featureInfo(id);
  const inner = '<span class="feat-home-badge" aria-hidden="true">' + f.icon + '<span class="feat-home-lock">' + ICON.lock + '</span></span>' +
    '<span class="feat-home-txt"><span class="feat-home-name">' + esc(f.title) + '</span><span class="feat-home-how">' + esc(f.how) + '</span></span>';
  const href = f.go || '#/fonctions';
  return '<li><a class="feat-home-item" href="' + href + '" data-go data-feat-home="' + id + '">' + inner +
    '<span class="feat-home-try">' + tr('Essayer') + ICON.chev + '</span></a></li>';
}

/** Widget complet, ou '' quand il n'y a plus rien à découvrir. */
export function widgetHTML(b: Badges, now: number): string {
  const ids = FEATURE_IDS.filter(featureAvailable);
  const picks = suggestFeatures(b, ids, SUGGESTED, Math.floor(now / DAY_MS));
  if (!picks.length) return '';
  const p = progressOf(b, ids);
  const left = p.total - p.done;
  return '<section class="feat-home" aria-labelledby="feat-home-t">' +
    '<div class="feat-home-head"><div class="feat-home-h"><p class="feat-home-k">' + ICON.star + '<span>' + tr('À découvrir') + '</span></p>' +
    '<h2 class="feat-home-t" id="feat-home-t">' + esc(left > 1 ? tr('Encore {n} badges à gagner', { n: left }) : tr('Plus qu’un badge à gagner')) + '</h2></div>' +
    '<a class="feat-home-all" href="#/fonctions" data-go><span class="feat-home-n"><strong>' + p.done + '</strong> / ' + p.total + '</span>' +
    '<span class="feat-home-bar" aria-hidden="true"><span style="width:' + p.pct + '%"></span></span><span>' + tr('Voir mes badges') + '</span></a>' +
    '<button type="button" class="feat-home-x" data-feat-home-hide aria-label="' + esc(tr('Masquer pendant une semaine')) + '">×</button></div>' +
    '<ul class="feat-home-list">' + picks.map(itemHTML).join('') + '</ul></section>';
}

function onClick(e: Event): void {
  const t = e.target instanceof Element ? e.target : null;
  if (t?.closest('[data-feat-home-hide]')) {
    writeBadgesHidden(dayOf(Date.now()));
    document.getElementById(SLOT)?.remove();
    return;
  }
  const id = t?.closest('[data-feat-home]')?.getAttribute('data-feat-home');
  if (isFeatureId(id)) void trackFeature('fonction_widget_essayee', id);
}

/** Pose, redessine ou retire le widget sous « Reprendre » sur l'accueil. */
export function mountFeatureHome(now = Date.now()): void {
  const old = document.getElementById(SLOT);
  const html = isKidProfile() || hiddenNow(readBadgesHidden(), now) ? '' : widgetHTML(readBadges(), now);
  const anchor = document.getElementById('cont-slot');
  if (!html || !anchor) { old?.remove(); return; }
  const slot = old ?? document.createElement('div');
  slot.id = SLOT;
  // Élément choisi au clavier ou à la télécommande : il garde le focus (même rang) après le nouveau rendu.
  const focusAt = Array.from(slot.querySelectorAll('a, button')).indexOf(document.activeElement as Element);
  // eslint-disable-next-line laststream/no-html-sink -- gabarits de ce module, textes échappés par esc
  slot.innerHTML = html;
  if (focusAt >= 0) slot.querySelectorAll<HTMLElement>('a, button')[focusAt]?.focus();
  if (!old) {
    anchor.after(slot);
    slot.addEventListener('click', onClick);
    void trackFeature('fonctions_widget_vu');
  }
  if (!subscribed) {
    subscribed = true;
    // Badge gagné pendant que l'accueil est affiché : le widget se met à jour (ou disparaît).
    onFeatureUnlocked(() => { if (document.getElementById(SLOT)) mountFeatureHome(); });
  }
}

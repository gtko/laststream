/* Page « Ce que Laststream sait faire » (#/fonctions), façon succès Steam : une carte par fonction, groupées, avec un badge
 * débloqué la première fois que le profil s'en sert (data/features.ts). Les fonctions pas encore essayées disent comment
 * s'en servir et, quand une page s'y prête, proposent « Essayer ». Ouverture et essais relayés à PostHog.
 * Profil enfant : page absente. */
import '../styles/features.css';
import { isKidProfile } from '../data/auth';
import { onFeatureUnlocked, trackFeature } from '../data/features';
import { FEATURE_GROUPS, FEATURES, isFeatureId, progressOf, recentBadges, type Badges, type FeatureId } from '../data/featuresCore';
import { readBadges } from '../data/badgesStore';
import { userStore } from '../data/userStore';
import { t as tr, intlLocale } from '../i18n';
import { detailEl } from './dom.js';
import { featureAvailable, featureInfo, groupTitle } from './featureCatalog';
import { runFeatureChecks } from './featureChecks';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments';
import { ICON } from './icons';
import { state } from './state.js';
import { esc } from './util';

/** Filtre de la page. */
export type FeatureFilter = 'all' | 'todo' | 'done';
let filter: FeatureFilter = 'all';
let unsubscribe: (() => void) | null = null;

const fmtDay = (day: string): string => new Date(day + 'T12:00:00Z').toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' });

/** Fonctions proposées sur cet appareil et ce compte, par groupe. */
function offered(): Array<{ group: (typeof FEATURE_GROUPS)[number]; ids: FeatureId[] }> {
  return FEATURE_GROUPS.map((group) => ({ group, ids: (FEATURES[group] as readonly FeatureId[]).filter(featureAvailable) }));
}

/** Carte d'une fonction : badge, titre, ce qu'elle fait, puis le jour du déblocage ou comment s'en servir. */
export function cardHTML(id: FeatureId, day: string | undefined): string {
  const f = featureInfo(id);
  const on = !!day;
  const tail = on
    ? '<p class="feat-when">' + ICON.check + '<span>' + esc(tr('Débloqué le {day}', { day: fmtDay(day) })) + '</span></p>'
    : '<p class="feat-how">' + esc(f.how) + '</p>' +
      (f.go ? '<a class="feat-try" href="' + f.go + '" data-go data-feat-try="' + id + '">' + tr('Essayer') + ICON.chev + '</a>' : '');
  return '<li class="feat-card' + (on ? ' is-on' : '') + '" data-feat="' + id + '">' +
    '<span class="feat-badge" aria-hidden="true">' + f.icon + (on ? '' : '<span class="feat-lock">' + ICON.lock + '</span>') + '</span>' +
    '<div class="feat-body"><h3 class="feat-name">' + esc(f.title) + '<span class="sr-only"> · ' + (on ? tr('débloqué') : tr('à découvrir')) + '</span></h3>' +
    '<p class="feat-desc">' + esc(f.desc) + '</p>' + tail + '</div></li>';
}

/** Résumé en tête : compteur, barre d'avancement et derniers badges. */
export function summaryHTML(b: Badges, ids: readonly FeatureId[]): string {
  const p = progressOf(b, ids);
  const recent = recentBadges(Object.fromEntries(ids.filter((id) => b[id]).map((id) => [id, b[id]])), 3);
  const chips = recent.map((id) => '<li class="feat-chip">' + featureInfo(id).icon + '<span>' + esc(featureInfo(id).title) + '</span></li>').join('');
  return '<div class="feat-sum">' +
    '<p class="feat-count"><strong>' + p.done + '</strong><span> / ' + p.total + '</span></p>' +
    '<div class="feat-sum-r"><p class="feat-sum-t">' + esc(p.done === p.total ? tr('Tout est débloqué. Bravo !') : tr('{n} % des fonctions découvertes', { n: p.pct })) + '</p>' +
    '<div class="feat-bar" role="progressbar" aria-valuemin="0" aria-valuemax="' + p.total + '" aria-valuenow="' + p.done + '" aria-label="' + esc(tr('Badges débloqués')) + '"><span style="width:' + p.pct + '%"></span></div>' +
    (chips ? '<ul class="feat-recent" aria-label="' + esc(tr('Derniers badges')) + '">' + chips + '</ul>' : '') + '</div></div>';
}

const keep = (on: boolean): boolean => filter === 'all' || (filter === 'done') === on;

/** Groupes de cartes, selon le filtre. */
export function groupsHTML(b: Badges): string {
  const html = offered().map(({ group, ids }) => {
    const shown = ids.filter((id) => keep(!!b[id]));
    if (!shown.length) return '';
    const p = progressOf(b, ids);
    return '<section class="feat-group" aria-labelledby="feat-g-' + group + '"><h2 id="feat-g-' + group + '">' + esc(groupTitle(group)) +
      '<span class="feat-g-n">' + p.done + ' / ' + p.total + '</span></h2><ul class="feat-grid">' + shown.map((id) => cardHTML(id, b[id])).join('') + '</ul></section>';
  }).join('');
  return html || '<p class="feat-none">' + esc(filter === 'done' ? tr('Aucun badge pour l’instant : essaie une fonction ci-dessous.') : tr('Tu as tout essayé !')) + '</p>';
}

function filtersHTML(): string {
  const btn = (f: FeatureFilter, label: string) => '<button type="button" class="feat-filter" data-feat-filter="' + f + '" aria-pressed="' + (filter === f) + '">' + label + '</button>';
  return '<div class="feat-filters" role="group" aria-label="' + esc(tr('Afficher')) + '">' + btn('all', tr('Toutes')) + btn('todo', tr('À découvrir')) + btn('done', tr('Débloquées')) + '</div>';
}

/** Redessine le résumé, les filtres et les groupes (déblocage pendant que la page est ouverte, changement de filtre). */
export function renderFeatures(): void {
  const body = (detailEl as HTMLElement).querySelector('#feat-body');
  if (!body) return;
  const b = readBadges();
  const ids = offered().flatMap((g) => g.ids);
  // eslint-disable-next-line laststream/no-html-sink -- gabarits fixes, textes échappés par esc
  body.innerHTML = summaryHTML(b, ids) + filtersHTML() + groupsHTML(b);
}

function onClick(e: Event): void {
  const t = e.target instanceof Element ? e.target : null;
  const f = t?.closest('[data-feat-filter]')?.getAttribute('data-feat-filter');
  if (f === 'all' || f === 'todo' || f === 'done') {
    filter = f;
    renderFeatures();
    (detailEl as HTMLElement).querySelector<HTMLElement>('[data-feat-filter="' + f + '"]')?.focus({ preventScroll: true });
    return;
  }
  const id = t?.closest('[data-feat-try]')?.getAttribute('data-feat-try');
  if (isFeatureId(id)) void trackFeature('fonction_essayee', id);
}

/** Ouvre la page (#/fonctions) pour le profil actif. */
export function showFeatures(): void {
  if (isKidProfile()) return;
  teardownFiche();
  teardownFeatures();
  state.kind = 'features';
  document.title = tr('Fonctions et badges · Laststream');
  runFeatureChecks();
  const who = userStore.currentProfile().name || '';
  const root = detailEl as HTMLElement;
  // eslint-disable-next-line laststream/no-html-sink -- gabarits fixes, textes échappés par esc
  root.innerHTML = topBar(false) +
    '<article class="svc-page feat-page" aria-labelledby="feat-title">' +
    '<header class="feat-head"><p class="svc-eyebrow">' + esc(who ? tr('Profil · {who}', { who }) : tr('Profil')) + '</p>' +
    '<h1 class="feat-title" id="feat-title" tabindex="-1">' + tr('Ce que Laststream sait faire') + '</h1>' +
    '<p class="feat-intro">' + tr('Chaque fonction te donne un badge la première fois que tu t’en sers. Combien en as-tu découvert ?') + '</p></header>' +
    '<div id="feat-body"></div></article>';
  renderFeatures();
  root.querySelector('.feat-page')?.addEventListener('click', onClick);
  unsubscribe = onFeatureUnlocked(() => renderFeatures());
  root.querySelector<HTMLElement>('#feat-title')?.focus({ preventScroll: true });
  void trackFeature('fonctions_ouvert');
}

/** Page quittée : plus de mise à jour aux déblocages. */
export function teardownFeatures(): void {
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
}

/** Tests : filtre de départ. */
export function resetFeaturesPage(): void {
  filter = 'all';
  teardownFeatures();
}

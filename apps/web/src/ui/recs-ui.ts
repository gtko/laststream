/* Page « Recommandé pour toi » (#/browse/ai) : toute la liste du jour, filtres Films / Séries (raison sous chaque carte). */
import { keepVisible } from '../data/homeFilters';
import { detailEl } from './dom.js';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments.js';
import { state } from './state.js';
import { observeTiles, posterCard } from './tiles';
import { t } from '../i18n';

const root = detailEl as HTMLElement;

let filter = 'all';

function renderGrid() {
  const box = root.querySelector<HTMLElement>('#ai-grid');
  if (!box) return;
  const items = keepVisible(state.ai.items || []).filter((it) => filter === 'all' || it.type === filter);
  box.innerHTML = items.length ? items.map((it) => posterCard(it, { why: it.reason })).join('') : '<p class="row-msg">' + t('Aucune recommandation pour le moment.') + '</p>'; // eslint-disable-line laststream/no-html-sink -- cartes rendues par posterCard (données échappées), textes fixes
  root.querySelectorAll<HTMLElement>('[data-aif]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aif === filter)));
  observeTiles(box);
}

export function showAiBrowse() {
  teardownFiche();
  state.kind = 'browse';
  filter = 'all';
  document.title = t('Recommandé pour toi · Laststream');
  const n = keepVisible(state.ai.items || []).length;
  root.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink -- cartes rendues par posterCard (données échappées), textes fixes
    '<article class="svc-page" aria-labelledby="svc-title"><header class="svc-head svc-head-plain"><div class="svc-head-t">' +
    '<h1 class="svc-title" id="svc-title" tabindex="-1">' + t('Recommandé pour toi par l’IA') + '</h1>' +
    '<p class="svc-eyebrow">' + (n ? t('{n} titres, renouvelés chaque jour', { n }) : t('Ta liste du jour apparaît ici')) +
    ' · <a href="#/gout" data-go>' + t('Voir ma carte du goût') + '</a></p>' +
    '<div class="pills" data-nav role="group" aria-label="' + t('Filtrer') + '"><button type="button" class="pill" data-aif="all">' + t('Tout') + '</button>' +
    '<button type="button" class="pill" data-aif="movie">' + t('Films') + '</button><button type="button" class="pill" data-aif="tv">' + t('Séries') + '</button></div></div></header>' +
    '<div class="lib-grid ai-grid" id="ai-grid" data-nav></div></article>';
  const h1 = root.querySelector<HTMLElement>('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
  renderGrid();
}

root.addEventListener('click', (e) => {
  const b = e.target instanceof Element && e.target.closest<HTMLElement>('[data-aif]');
  if (!b) return;
  e.preventDefault();
  filter = b.dataset.aif as string;
  renderGrid();
});

/* « Choisir pour moi » (#/choisir, LAST-1693) : humeur, durée, puis swipe (seul ou à plusieurs) ou duel.
 * Page chargée à la demande. Sous-vues : #/choisir (réglages), #/choisir/swipe, #/choisir/ensemble, #/choisir/duel. */
import '../styles/pick.css';
import { filtersLabel, getPick, LENGTHS, MOODS } from '../data/pick';
import { detailEl } from './dom.js';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments.js';
import { pillsHTML } from './collections.js';
import { state } from './state.js';
import { esc } from './util.js';
import { filters, profileId, sel } from './pickSel.js';
import { resetSwipe, showSwipe, teardownSwipe } from './pickSwipe.js';
import { resetDuel, showDuel, teardownDuel } from './pickDuel.js';
import { mountTonight, tonightNote } from './pickTonight';
import { t, tn } from '../i18n';


const ICONS = {
  swipe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="3" width="12" height="16" rx="2" transform="rotate(8 12 11)"/><path d="M3 21h6M15 21h6"/></svg>',
  group: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="8" height="14" rx="2"/><rect x="14" y="5" width="8" height="14" rx="2"/><path d="M10 12h4"/></svg>',
  duel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="8" height="12" rx="1.5"/><rect x="14" y="4" width="8" height="12" rx="1.5"/><path d="M9 20h6"/></svg>',
};

let token = 0;
/** Proposition « Ce soir ? » de la page affichée. @type {import('./pickTonight').Tonight | null} */
let tonight = null;

export function teardownPick() {
  token++;
  if (tonight) { tonight.stop(); tonight = null; }
  teardownSwipe();
  teardownDuel();
}

/**
 * Point d'entrée du routeur. `view` : '' (réglages), 'swipe', 'ensemble', 'duel' ; `mood` : humeur choisie sur l'accueil.
 * @param {string} view
 * @param {string} [mood]
 */
export function showPick(view, mood) {
  teardownPick();
  if (mood && MOODS.some((m) => m.id === mood)) sel.mood = mood;
  teardownFiche();
  state.kind = 'pick';
  document.title = t('Choisir pour moi · Laststream');
  if (view === 'swipe' || view === 'ensemble') showSwipe(view === 'ensemble');
  else if (view === 'duel') showDuel();
  else showHub();
}

function moodCard(id, label, hint) {
  return '<button type="button" class="pk-mood" data-pkmood="' + esc(id) + '" aria-pressed="' + String(sel.mood === id) + '">' +
    '<span class="pk-mood-l">' + esc(label) + '</span>' + (hint ? '<span class="pk-mood-h">' + esc(hint) + '</span>' : '') + '</button>';
}

function modeCard(href, icon, title, desc) {
  return '<a href="' + href + '" data-go class="pk-mode"><span class="pk-mode-i">' + ICONS[icon] + '</span>' +
    '<span class="pk-mode-t">' + esc(title) + '</span><span class="pk-mode-d">' + esc(desc) + '</span></a>';
}

function paintHub() {
  const host = detailEl.querySelector('#pk-form');
  if (!host) return;
  const lengths = [['', t('Peu importe')]].concat(LENGTHS.map((l) => [l.id, l[sel.media === 'tv' ? 'tv' : 'movie'].label]));
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
  host.innerHTML =
    '<section class="pk-sec" aria-labelledby="pk-h-media"><h2 class="pk-h" id="pk-h-media">' + t('Films ou séries') + '</h2>' +
    pillsHTML('pkmedia', [['movie', t('Films')], ['tv', t('Séries')]], sel.media, t('Type de titre')) + '</section>' +
    '<section class="pk-sec" aria-labelledby="pk-h-mood"><h2 class="pk-h" id="pk-h-mood">' + t('Ton humeur') + '</h2>' +
    '<div class="pk-moods" data-nav>' + moodCard('', t('Surprends-moi'), t('Un peu de tout')) + MOODS.map((m) => moodCard(m.id, m.label, m.hint)).join('') + '</div></section>' +
    '<p class="pk-note" role="status">' + esc(tonightNote(filters(), new Date())) + '</p>';
  // La durée passe sous la proposition : on voit le titre proposé sans faire défiler.
  const len = detailEl.querySelector('#pk-len');
  // eslint-disable-next-line laststream/no-html-sink -- libellés traduits du catalogue
  if (len) len.innerHTML = '<section class="pk-sec" aria-labelledby="pk-h-len"><h2 class="pk-h" id="pk-h-len">' + (sel.media === 'tv' ? t('Durée d’un épisode') : t('Durée')) + '</h2>' +
    pillsHTML('pklen', lengths, sel.length, t('Durée')) + '</section>';
}

/** Les autres façons de choisir, sous la proposition. */
function modesHTML() {
  return '<section class="pk-sec" aria-labelledby="pk-h-mode"><h2 class="pk-h" id="pk-h-mode">' + t('Ou choisis autrement') + '</h2><div class="pk-modes" data-nav>' +
    modeCard('#/choisir/swipe', 'swipe', t('Garder ou passer'), t('Une carte à la fois, avec la bande-annonce. Ce que tu gardes, tu le départages ensuite.')) +
    (profileId() ? modeCard('#/choisir/ensemble', 'group', t('À plusieurs'), t('Chacun swipe sur son téléphone. C’est un match quand tout le monde garde le même titre.')) : '') +
    modeCard('#/choisir/duel', 'duel', t('Le duel'), t('Deux titres côte à côte, tu choisis. En 5 tours, on trouve le bon.')) +
    '</div></section>';
}

/** Bandeau « séance en cours » : un autre profil du foyer a lancé un swipe à plusieurs. */
async function paintSession(my) {
  const slot = detailEl.querySelector('#pk-live');
  const pid = profileId();
  if (!slot || !pid) return;
  let s = null;
  try { s = await getPick(pid); } catch (_) { return; }
  if (my !== token || !s || !slot.isConnected) return;
  const by = s.members.find((m) => m.id === s.createdBy);
  const label = filtersLabel(s.filters);
  const who = s.createdBy === pid ? t('Tu as lancé une séance à plusieurs') : t('{name} a lancé une séance à plusieurs', { name: by ? by.name : '?' });
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
  slot.innerHTML = '<div class="pk-live" role="status"><span class="pk-live-dot" aria-hidden="true"></span><div class="pk-live-t"><strong>' + esc(who) + '</strong>' +
    '<span>' + esc((label ? label + ' · ' : '') + tn(s.members.length, '{n} participant', '{n} participants')) + '</span></div>' +
    '<a href="#/choisir/ensemble" data-go class="btn btn-primary btn-sm">' + (s.joined ? t('Reprendre') : t('Rejoindre')) + '</a></div>';
  slot.hidden = false;
}

function showHub() {
  const my = token;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes dynamiques échappés par esc, libellés traduits du catalogue
  detailEl.innerHTML = topBar(false) +
    '<article class="svc-page pk-page" aria-labelledby="svc-title"><header class="svc-head svc-head-plain"><div class="svc-head-t">' +
    '<p class="svc-eyebrow">' + t('Ce soir ?') + '</p><h1 class="svc-title" id="svc-title" tabindex="-1">' + t('Qu’est-ce qu’on regarde ?') + '</h1>' +
    '<p class="pk-lead">' + t('Une humeur, et on te propose un titre tout de suite. Pas convaincu ? « Un autre ».') + '</p></div></header>' +
    '<div id="pk-live" data-nav hidden></div><div id="pk-form"></div><div class="pk-tn-host" id="pk-tn" data-nav></div><div id="pk-len"></div><div id="pk-modes">' + modesHTML() + '</div></article>';
  paintHub();
  tonight = mountTonight(detailEl, filters());
  const h1 = detailEl.querySelector('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
  void paintSession(my);
}

detailEl.addEventListener('click', (e) => {
  if (state.kind !== 'pick' || !(e.target instanceof Element)) return;
  // Un mode choisi depuis les réglages repart de zéro (la partie en cours se reprend seulement au retour d'une fiche).
  const mode = e.target.closest('a.pk-mode');
  if (mode) { if (mode.hash === '#/choisir/swipe') resetSwipe(); else if (mode.hash === '#/choisir/duel') resetDuel(); return; }
  const b = e.target.closest('[data-pkmedia], [data-pkmood], [data-pklen]');
  if (!b) return;
  e.preventDefault();
  let again = '';
  if (b.dataset.pkmedia !== undefined) { sel.media = b.dataset.pkmedia; sel.length = ''; again = '[data-pkmedia="' + sel.media + '"]'; }
  else if (b.dataset.pkmood !== undefined) { sel.mood = b.dataset.pkmood; again = '[data-pkmood="' + sel.mood + '"]'; }
  else { sel.length = b.dataset.pklen; again = '[data-pklen="' + sel.length + '"]'; }
  paintHub();
  if (tonight) void tonight.start(filters());
  const el = detailEl.querySelector(again);
  if (el) el.focus({ preventScroll: true });
});

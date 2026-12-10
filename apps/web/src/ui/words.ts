/* Page « Mon carnet de mots » (#/mots, LAST-1729) : les mots touchés dans les sous-titres karaoké, et leurs révisions
 * espacées façon Anki. Chaque carte fait réentendre la vraie réplique du film (extrait gardé sur l'appareil), puis montre
 * les sens du mot ; on se note (À revoir, Difficile, Bien, Facile) et karaoke/notebook.ts planifie la suivante.
 * Module chargé à la demande, rien au démarrage. */
import '../styles/words.css';
import { CLIP_RATE, deleteCard, dueCards, listCards, putCard, schedule } from '../karaoke/notebook';
import { detailEl } from './dom.js';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments.js';
import { state } from './state.js';
import { esc } from './util';
import { t, tn } from '../i18n';
import type { Grade, WordCard } from '../karaoke/notebook';

/** Séance de révision : cartes restantes, cartes connues, face retournée, cartes révisées. */
interface Review { queue: string[]; byId: Map<string, WordCard>; flipped: boolean; done: number }
const root = detailEl as HTMLElement;

let runId = 0;
let ctx: AudioContext | null = null;
let source: AudioBufferSourceNode | null = null;
/** Révision en cours : cartes restantes et carte affichée (face cachée ou retournée). */
let review: Review | null = null;

function stopClip() {
  if (source) { try { source.stop(); } catch (_) { /* déjà fini */ } source = null; }
}

/** Joue l'extrait d'une carte (PCM 16 bits, 16 kHz). */
function playClip(card: WordCard) {
  stopClip();
  if (!card.clip || !card.clip.length) return false;
  const AC = globalThis.AudioContext || (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return false;
  ctx = ctx || new AC();
  void ctx.resume();
  const buf = ctx.createBuffer(1, card.clip.length, CLIP_RATE);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < card.clip.length; i++) ch[i] = (card.clip[i] as number) / 32768;
  source = ctx.createBufferSource();
  source.buffer = buf;
  source.connect(ctx.destination);
  source.start();
  return true;
}

/** Réplique avec le mot mis en valeur (comparaison sans casse ni accents). */
function sentenceHtml(card: WordCard) {
  const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const target = fold(card.word);
  return card.sentence.split(/(\s+)/).map((part) => {
    const bare = part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    return bare && fold(bare) === target ? '<mark>' + esc(part) + '</mark>' : esc(part);
  }).join('');
}

/** Délai lisible avant la prochaine révision si l'on répond `grade`. */
function delayLabel(card: WordCard, grade: Grade, now: number) {
  const ms = schedule(card, grade, now).due - now;
  if (ms < 3600e3) return t('{n} min', { n: Math.max(1, Math.round(ms / 60e3)) });
  if (ms < 86400e3) return t('{n} h', { n: Math.round(ms / 3600e3) });
  return tn(Math.round(ms / 86400e3), '{n} jour', '{n} jours', { n: Math.round(ms / 86400e3) });
}

export function teardownWords() {
  runId++;
  stopClip();
  review = null;
}

export function showWords() {
  teardownFiche();
  teardownWords();
  state.kind = 'words';
  document.title = t('Mon carnet de mots · Laststream');
  // eslint-disable-next-line laststream/no-html-sink -- HTML fixe
  root.innerHTML = topBar(false) +
    '<article class="svc-page words-page" aria-labelledby="words-title">' +
    '<header class="words-head"><p class="svc-eyebrow">' + t('Apprendre une langue') + '</p>' +
    '<h1 class="words-title" id="words-title" tabindex="-1">' + t('Mon carnet de mots') + '</h1>' +
    '<p class="words-intro">' + t('Touche un mot dans les sous-titres karaoké pour voir son sens et le garder ici. Les révisions te font réentendre la vraie réplique du film, au bon moment pour ne pas l’oublier.') + '</p></header>' +
    '<div id="words-body" aria-live="polite"><p class="row-msg">' + t('Chargement du carnet…') + '</p></div>' +
    '<p class="words-credits">' + t('Mots calés sur la voix par le modèle NeMo Conformer-CTC de NVIDIA (CC BY 4.0), sur ton appareil. Définitions : Wiktionnaire (CC BY-SA 4.0).') + '</p></article>';
  root.querySelector<HTMLElement>('#words-title')?.focus({ preventScroll: true });
  return refresh();
}

async function refresh() {
  const mine = ++runId;
  let cards: WordCard[] = [];
  try { cards = await listCards(); } catch (_) { /* stockage indisponible : carnet vide */ }
  if (mine !== runId) return;
  const body = root.querySelector<HTMLElement>('#words-body');
  if (!body) return;
  if (review) { renderReview(body); return; }
  const now = Date.now();
  const due = dueCards(cards, now);
  if (!cards.length) {
    body.innerHTML = '<div class="words-empty"><p>' + t('Ton carnet est vide pour l’instant.') + '</p><p class="row-msg">' +
      t('Active « Karaoké » dans le style des sous-titres, puis touche un mot pendant le film.') + '</p></div>';
    return;
  }
  cards.sort((a, b) => b.added - a.added);
  // eslint-disable-next-line laststream/no-html-sink -- textes des cartes passés par esc()
  body.innerHTML =
    '<section class="words-review-cta">' +
    '<p><strong>' + tn(due.length, '{n} mot à réviser', '{n} mots à réviser', { n: due.length }) + '</strong> · ' +
    tn(cards.length, '{n} mot dans le carnet', '{n} mots dans le carnet', { n: cards.length }) + '</p>' +
    (due.length ? '<button type="button" class="btn btn-primary" data-words-start>' + t('Réviser maintenant') + '</button>' : '<p class="row-msg">' + t('Rien à réviser : reviens plus tard.') + '</p>') +
    '</section><ul class="words-list">' +
    cards.map((c) => '<li class="words-item" data-id="' + esc(c.id) + '">' +
      '<div class="words-item-main"><strong>' + esc(c.word) + '</strong> <span class="words-lang">' + esc(c.lang.toUpperCase()) + '</span>' +
      (c.senses.length ? '<p class="words-sense">' + esc(c.senses[0]) + '</p>' : '') +
      '<p class="words-quote">« ' + sentenceHtml(c) + ' »</p>' +
      (c.title ? '<p class="words-from">' + esc(c.title) + '</p>' : '') + '</div>' +
      '<div class="words-item-actions">' +
      (c.clip ? '<button type="button" class="btn btn-ghost btn-sm" data-words-play aria-label="' + esc(t('Réécouter la réplique')) + '">▶</button>' : '') +
      '<button type="button" class="btn btn-ghost btn-sm" data-words-del aria-label="' + esc(t('Retirer du carnet')) + '">✕</button></div></li>').join('') +
    '</ul>';
  const byId = new Map(cards.map((c) => [c.id, c]));
  body.querySelector('[data-words-start]')?.addEventListener('click', () => {
    review = { queue: due.map((c) => c.id), byId, flipped: false, done: 0 };
    renderReview(body);
  });
  body.querySelectorAll<HTMLElement>('.words-item').forEach((li) => {
    const card = byId.get(li.dataset.id as string) as WordCard;
    li.querySelector('[data-words-play]')?.addEventListener('click', () => playClip(card));
    li.querySelector('[data-words-del]')?.addEventListener('click', async () => {
      await deleteCard(card.id).catch(() => undefined);
      void refresh();
    });
  });
}

function renderReview(body: HTMLElement) {
  const rv = review as Review;
  const id = rv.queue[0];
  const card = id && rv.byId.get(id);
  if (!card) {
    const done = rv.done;
    review = null;
    // eslint-disable-next-line laststream/no-html-sink -- HTML fixe
    body.innerHTML = '<div class="words-done"><p class="words-done-big">🎉</p><p><strong>' +
      tn(done, '{n} carte révisée', '{n} cartes révisées', { n: done }) + '</strong></p><button type="button" class="btn" data-words-back>' + t('Retour au carnet') + '</button></div>';
    body.querySelector('[data-words-back]')?.addEventListener('click', () => void refresh());
    return;
  }
  const now = Date.now();
  const back = rv.flipped
    ? '<div class="words-back">' +
      (card.senses.length ? '<ol>' + card.senses.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' : '<p class="row-msg">' + t('Pas de définition gardée pour ce mot.') + '</p>') +
      (card.sentenceTr ? '<p class="words-tr">' + esc(card.sentenceTr) + '</p>' : '') + '</div>' +
      '<div class="words-grades">' +
      ([[0, t('À revoir')], [1, t('Difficile')], [2, t('Bien')], [3, t('Facile')]] as Array<[Grade, string]>).map(([g, label]) =>
        '<button type="button" class="btn words-grade g' + g + '" data-grade="' + g + '"><span>' + label + '</span><small>' + esc(delayLabel(card, g, now)) + '</small></button>').join('') +
      '</div>'
    : '<button type="button" class="btn btn-primary words-flip" data-words-flip>' + t('Voir le sens') + '</button>';
  // eslint-disable-next-line laststream/no-html-sink -- textes de la carte passés par esc()
  body.innerHTML = '<section class="words-card" aria-label="' + esc(t('Carte de révision')) + '">' +
    '<p class="words-progress">' + t('{a} / {b}', { a: rv.done + 1, b: rv.done + rv.queue.length }) + '</p>' +
    '<p class="words-card-word">' + esc(card.word) + '</p>' +
    '<p class="words-card-quote">« ' + sentenceHtml(card) + ' »</p>' +
    (card.title ? '<p class="words-from">' + esc(card.title) + '</p>' : '') +
    (card.clip ? '<button type="button" class="btn btn-ghost" data-words-play>▶ ' + t('Réécouter la réplique') + '</button>' : '') +
    back + '</section>';
  body.querySelector('[data-words-play]')?.addEventListener('click', () => playClip(card));
  const flip = body.querySelector<HTMLElement>('[data-words-flip]');
  if (flip) {
    flip.addEventListener('click', () => { rv.flipped = true; renderReview(body); });
    flip.focus({ preventScroll: true });
    playClip(card); // la vraie voix d'abord
  }
  body.querySelectorAll<HTMLElement>('[data-grade]').forEach((b) => b.addEventListener('click', async () => {
    const grade = Number(b.dataset.grade) as Grade;
    const next = { ...card, ...schedule(card, grade, Date.now()) };
    rv.byId.set(card.id, next);
    await putCard(next).catch(() => undefined);
    rv.queue.shift();
    // « À revoir » : la carte revient en fin de séance.
    if (grade === 0) rv.queue.push(card.id); else rv.done++;
    rv.flipped = false;
    renderReview(body);
  }));
  body.querySelector<HTMLElement>('[data-grade="2"]')?.focus({ preventScroll: true });
}

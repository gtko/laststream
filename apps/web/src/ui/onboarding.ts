/* Parcours d'accueil (« Premiers pas ») : carte en tête de l'accueil (prochaine étape, avancement), fenêtre du guide
 * (étapes à gauche, vidéo de démonstration et gestes à droite) qui s'ouvre d'elle-même à la première arrivée, et
 * « Montre-moi où » qui mène à l'endroit et le met en lumière (ui/onboardingSpot.ts). Règles : data/onboardingCore.ts ;
 * état et suivi PostHog : data/onboarding.ts. Module chargé à la demande par l'accueil. */
import './onboarding.css';
import { onboardingState, trackOnboarding, updateSaved } from '../data/onboarding';
import { nextStep, settledCount, shouldWelcome, type StepId, type StepState } from '../data/onboardingCore';
import { closeModal, openModal } from './modal';
import { showSpot, waitForTarget } from './onboardingSpot';
import { stepContents, videoUrl, type StepContent } from './onboardingSteps';
import { esc } from './util';
import { t as tr } from '../i18n';

const CHECK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';
const SLOT = 'onb-slot';

const contentOf = (id: StepId): StepContent => stepContents().find((c) => c.id === id) as StepContent;
const now = (): number => Date.now();

/** Pastille d'une étape : faite (coche), passée (tiret) ou numéro. */
function mark(s: StepState, i: number): string {
  if (s.done) return '<span class="onb-mark is-done">' + CHECK + '</span>';
  return '<span class="onb-mark' + (s.skipped ? ' is-skipped' : '') + '">' + (s.skipped ? '–' : String(i + 1)) + '</span>';
}

/** Avancement « 2 sur 4 », pour l'anneau et la barre. */
function ratio(steps: readonly StepState[]): number {
  return Math.round((settledCount(steps) / steps.length) * 100);
}

// ---------- Carte de l'accueil ----------

export function cardHTML(steps: readonly StepState[]): string {
  const next = nextStep(steps) ?? 'film';
  const c = contentOf(next);
  const chips = steps.map((s, i) => '<li class="onb-chip' + (s.done ? ' is-done' : '') + (s.id === next ? ' is-next' : '') + '">' + mark(s, i) + '<span>' + esc(contentOf(s.id).label) + '</span></li>').join('');
  return '<section class="onb-card" aria-labelledby="onb-card-t">' +
    '<div class="onb-ring" style="--p:' + ratio(steps) + '" role="img" aria-label="' + esc(tr('{n} étapes sur {total}', { n: settledCount(steps), total: steps.length })) + '"><span>' + settledCount(steps) + '/' + steps.length + '</span></div>' +
    '<div class="onb-card-txt"><p class="onb-kicker">' + tr('Premiers pas') + '</p>' +
    '<h2 class="onb-card-t" id="onb-card-t">' + esc(c.title) + '</h2><p class="onb-card-why">' + esc(c.why) + '</p>' +
    '<ol class="onb-chips">' + chips + '</ol></div>' +
    '<div class="onb-card-act"><button type="button" class="btn btn-primary" data-onb-open="' + next + '">' + tr('Voir comment faire') + '</button>' +
    '<button type="button" class="onb-x" data-onb-dismiss aria-label="' + esc(tr('Masquer les premiers pas')) + '">×</button></div></section>';
}

export function celebrateHTML(): string {
  return '<section class="onb-card onb-card-done" aria-labelledby="onb-card-t">' +
    '<div class="onb-confetti" aria-hidden="true">' + '<i></i>'.repeat(12) + '</div>' +
    '<div class="onb-ring is-full" style="--p:100" aria-hidden="true"><span>' + CHECK + '</span></div>' +
    '<div class="onb-card-txt"><p class="onb-kicker">' + tr('Premiers pas') + '</p>' +
    '<h2 class="onb-card-t" id="onb-card-t">' + tr('Bravo, tout est prêt !') + '</h2>' +
    '<p class="onb-card-why">' + tr('Ta famille, tes films et ton premier visionnage : tu connais l’essentiel. Bon film !') + '</p></div>' +
    '<div class="onb-card-act"><button type="button" class="btn btn-primary" data-onb-celebrated>' + tr('Merci !') + '</button></div></section>';
}

/** Pose (ou retire) la carte en tête de l'accueil. Ouvre la bienvenue à la première arrivée. */
export function mountOnboarding(): void {
  const { steps, view, saved } = onboardingState(now());
  const old = document.getElementById(SLOT);
  if (view === 'none') { old?.remove(); return; }
  const anchor = document.getElementById('cont-slot');
  if (!anchor) return;
  const slot = old ?? document.createElement('div');
  slot.id = SLOT;
  if (!old) anchor.before(slot);
  // eslint-disable-next-line laststream/no-html-sink -- gabarits de ce module, textes échappés par esc
  slot.innerHTML = view === 'celebrate' ? celebrateHTML() : cardHTML(steps);
  if (!old) slot.addEventListener('click', onCardClick);
  if (view === 'celebrate') void trackOnboarding('guide_termine');
  else void trackOnboarding('guide_affiche');
  if (shouldWelcome(view, steps, saved)) {
    updateSaved((s) => ({ ...s, welcomed: true }));
    openGuide(nextStep(steps) ?? 'membres', true);
  }
}

function onCardClick(e: Event): void {
  const t = e.target instanceof Element ? e.target : null;
  const open = t?.closest<HTMLElement>('[data-onb-open]');
  if (open) { openGuide(open.dataset.onbOpen as StepId, false, open); return; }
  if (t?.closest('[data-onb-dismiss]')) {
    updateSaved((s) => ({ ...s, dismissed: true }));
    void trackOnboarding('guide_ferme');
    document.getElementById(SLOT)?.remove();
    return;
  }
  if (t?.closest('[data-onb-celebrated]')) {
    updateSaved((s) => ({ ...s, celebrated: true }));
    document.getElementById(SLOT)?.remove();
  }
}

// ---------- Fenêtre du guide ----------

function stepListHTML(steps: readonly StepState[], active: StepId): string {
  return steps.map((s, i) => {
    const c = contentOf(s.id);
    const state = s.done ? tr('Fait') : s.skipped ? tr('Plus tard') : '';
    return '<li><button type="button" class="onb-step' + (s.id === active ? ' is-active' : '') + (s.done ? ' is-done' : '') + '" data-onb-step="' + s.id + '"' +
      (s.id === active ? ' aria-current="step"' : '') + '>' + mark(s, i) + '<span class="onb-step-t">' + esc(c.label) + '</span>' +
      (state ? '<span class="onb-step-s">' + state + '</span>' : '') + '</button></li>';
  }).join('');
}

/** Vidéo de démonstration (ou illustration animée pour l'étape du compte). */
export function mediaHTML(c: StepContent): string {
  if (!c.video) {
    return '<div class="onb-media onb-devices" aria-hidden="true"><span class="onb-dev onb-dev-tv"></span><span class="onb-dev onb-dev-pc"></span>' +
      '<span class="onb-dev onb-dev-phone"></span><span class="onb-dev-ok">' + CHECK + '</span></div>';
  }
  const v = videoUrl(c.video);
  return '<div class="onb-media"><video class="onb-video" src="' + v.src + '" poster="' + v.poster + '" muted autoplay loop playsinline preload="metadata" ' +
    'aria-label="' + esc(tr('Démonstration : {title}', { title: c.title })) + '"></video><span class="onb-demo">' + tr('Démonstration') + '</span></div>';
}

function paneHTML(steps: readonly StepState[], active: StepId): string {
  const c = contentOf(active);
  const s = steps.find((x) => x.id === active) as StepState;
  const howto = c.howto.map((h) => '<li>' + esc(h) + '</li>').join('');
  const go = c.go && !s.done ? '<button type="button" class="btn btn-primary" data-onb-go="' + active + '">' + esc(c.go) + ' · ' + tr('montre-moi où') + '</button>' : '';
  const skip = !s.done && !s.skipped && active !== 'compte' ? '<button type="button" class="btn btn-ghost" data-onb-skip="' + active + '">' + tr('Plus tard') + '</button>' : '';
  const next = nextStep(steps);
  const cont = s.done && next ? '<button type="button" class="btn btn-primary" data-onb-step="' + next + '">' + tr('Étape suivante') + '</button>' : '';
  return mediaHTML(c) + '<div class="onb-pane-txt">' +
    (s.done ? '<p class="onb-done-pill">' + CHECK + tr('C’est fait') + '</p>' : '') +
    '<h3 class="onb-pane-t">' + esc(c.title) + '</h3><p class="onb-pane-why">' + esc(c.why) + '</p>' +
    '<ol class="onb-howto">' + howto + '</ol><div class="onb-pane-act">' + go + cont + skip + '</div></div>';
}

export function guideHTML(steps: readonly StepState[], active: StepId, welcome: boolean): string {
  const head = welcome ? tr('Bienvenue sur Laststream !') : tr('Premiers pas');
  const intro = welcome ? tr('Quatre étapes et tu regardes ton premier film. On t’accompagne.') : tr('{n} étapes sur {total} terminées', { n: settledCount(steps), total: steps.length });
  return '<div class="onb" data-onb-dialog>' +
    '<aside class="onb-side"><p class="onb-kicker">' + tr('Premiers pas') + '</p><h2 class="onb-h" id="modal-title">' + esc(head) + '</h2>' +
    '<p class="onb-intro">' + esc(intro) + '</p><div class="onb-bar" aria-hidden="true"><span style="width:' + ratio(steps) + '%"></span></div>' +
    '<ol class="onb-steps">' + stepListHTML(steps, active) + '</ol></aside>' +
    '<div class="onb-pane" data-onb-pane>' + paneHTML(steps, active) + '</div></div>';
}

let active: StepId = 'membres';

/** Ouvre le guide sur une étape. */
export function openGuide(step: StepId, welcome = false, opener?: Element | null): void {
  active = step;
  const { steps } = onboardingState(now());
  openModal(guideHTML(steps, step, welcome), opener, 'modal-onb');
  bindGuide();
  void trackOnboarding('guide_ouvert');
  void trackOnboarding('etape_ouverte', { etape: step });
}

function redraw(): void {
  const root = document.querySelector<HTMLElement>('[data-onb-dialog]');
  if (!root) return;
  const { steps } = onboardingState(now());
  const list = root.querySelector('.onb-steps');
  const pane = root.querySelector('[data-onb-pane]');
  // eslint-disable-next-line laststream/no-html-sink -- gabarits de ce module, textes échappés par esc
  if (list) list.innerHTML = stepListHTML(steps, active);
  // eslint-disable-next-line laststream/no-html-sink -- gabarits de ce module, textes échappés par esc
  if (pane) pane.innerHTML = paneHTML(steps, active);
  bindVideo(root);
  (root.querySelector<HTMLElement>('.onb-step.is-active') ?? root).focus?.();
}

/** Vidéo vue aux trois quarts : comptée une fois par étape ; vidéo absente : l'illustration prend sa place. */
function bindVideo(root: ParentNode): void {
  const v = root.querySelector<HTMLVideoElement>('.onb-video');
  if (!v) return;
  const step = active;
  v.addEventListener('timeupdate', () => {
    if (v.duration > 0 && v.currentTime / v.duration >= 0.75) void trackOnboarding('video_vue', { etape: step });
  });
  v.addEventListener('error', () => v.closest('.onb-media')?.classList.add('is-missing'));
}

function bindGuide(): void {
  const root = document.querySelector<HTMLElement>('[data-onb-dialog]');
  if (!root) return;
  bindVideo(root);
  root.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    const step = t?.closest<HTMLElement>('[data-onb-step]');
    if (step) { active = step.dataset.onbStep as StepId; void trackOnboarding('etape_ouverte', { etape: active }); redraw(); return; }
    const skip = t?.closest<HTMLElement>('[data-onb-skip]');
    if (skip) { skipStep(skip.dataset.onbSkip as StepId); return; }
    const go = t?.closest<HTMLElement>('[data-onb-go]');
    if (go) void showMe(go.dataset.onbGo as StepId);
  });
}

function skipStep(id: StepId): void {
  updateSaved((s) => ({ ...s, skipped: [...s.skipped.filter((x) => x !== id), id] }));
  void trackOnboarding('etape_passee', { etape: id });
  const next = nextStep(onboardingState(now()).steps);
  if (next) { active = next; redraw(); } else closeModal();
  mountOnboarding();
}

// ---------- « Montre-moi où » ----------

/** Ce qu'il faut ouvrir, puis l'élément à mettre en lumière et le message. */
interface Showcase {
  open: () => Promise<void>;
  targets: string[];
  text: string;
}

async function openSourcesPanel(): Promise<void> {
  if (!location.hash.startsWith('#/settings')) location.hash = '#/settings/sources';
  const tab = await waitForTarget(['[data-set-cat="sources"]']);
  tab?.click();
}

function showcases(): Record<Exclude<StepId, 'compte'>, Showcase> {
  return {
    membres: {
      open: () => import('./auth-ui.js').then((m) => m.openPicker()),
      targets: ['[data-pf-add]'],
      text: tr('Appuie ici pour créer le profil d’un membre de ta famille.'),
    },
    sources: { open: openSourcesPanel, targets: ['[data-src-add]'], text: tr('Appuie ici, puis choisis où sont tes films.') },
    film: {
      open: async () => { if (location.hash !== '#/' && location.hash !== '') location.hash = '#/'; },
      targets: ['#libres [data-tile]', '#main .row [data-tile]', '#main [data-tile]'],
      text: tr('Choisis un film, puis appuie sur « Lecture ».'),
    },
  };
}

export async function showMe(id: StepId): Promise<boolean> {
  if (id === 'compte') return false;
  const sc = showcases()[id];
  void trackOnboarding('montre_moi', { etape: id });
  closeModal(true);
  await sc.open().catch(() => undefined);
  const el = await waitForTarget(sc.targets);
  if (!el) return false;
  showSpot(el, sc.text);
  return true;
}

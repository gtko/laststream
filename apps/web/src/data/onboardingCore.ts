/* Parcours d'accueil (« Premiers pas ») : règles pures, sans stockage ni réseau ni horloge (l'heure est passée en paramètre).
 * Quatre étapes, dans l'ordre où on les propose : le compte (fait dès qu'on est là), les membres du foyer, une source,
 * un premier film. Une étape est faite quand l'app constate le fait (profils, sources, lecture) ou quand la personne la
 * passe. Le guide s'adresse aux comptes récents, sur le profil principal adulte, tant qu'il n'est pas fermé. */

export const STEP_IDS = ['compte', 'membres', 'sources', 'film'] as const;
export type StepId = (typeof STEP_IDS)[number];

/** Ce que l'app constate. */
export interface OnboardingFacts {
  /** Profils du compte (le sien compris). */
  profiles: number;
  /** Sources : extensions activées et médiathèques (dossier, NAS, Plex, Jellyfin…). */
  sources: number;
  /** Un film ou un épisode a été lancé. */
  played: boolean;
}

/** Ce que l'app retient pour le compte. */
export interface OnboardingSaved {
  /** Étapes passées à la main (« Plus tard »). */
  skipped: StepId[];
  /** Guide fermé pour de bon. */
  dismissed: boolean;
  /** Fenêtre de bienvenue déjà montrée. */
  welcomed: boolean;
  /** Fin du parcours déjà fêtée. */
  celebrated: boolean;
  /** Événements déjà envoyés (une fois par compte). */
  sent: string[];
}

export const EMPTY_SAVED: OnboardingSaved = { skipped: [], dismissed: false, welcomed: false, celebrated: false, sent: [] };

/** Étape et son état. */
export interface StepState {
  id: StepId;
  done: boolean;
  skipped: boolean;
}

/** Fait constaté pour chaque étape. */
function factDone(id: StepId, f: OnboardingFacts): boolean {
  if (id === 'compte') return true;
  if (id === 'membres') return f.profiles > 1;
  if (id === 'sources') return f.sources > 0;
  return f.played;
}

/** État des quatre étapes. Une étape passée compte comme faite pour l'avancement, sans être marquée faite. */
export function stepsOf(f: OnboardingFacts, s: OnboardingSaved): StepState[] {
  return STEP_IDS.map((id) => {
    const done = factDone(id, f);
    return { id, done, skipped: !done && s.skipped.includes(id) };
  });
}

/** Étapes terminées (faites ou passées). */
export const settledCount = (steps: readonly StepState[]): number => steps.filter((x) => x.done || x.skipped).length;

/** Prochaine étape à proposer : la première ni faite ni passée, sinon null. */
export function nextStep(steps: readonly StepState[]): StepId | null {
  return steps.find((x) => !x.done && !x.skipped)?.id ?? null;
}

/** Durée pendant laquelle un compte neuf voit le guide. */
export const GUIDE_DAYS = 30;
const DAY_MS = 86_400_000;

/** Contexte du compte pour décider d'afficher le guide. */
export interface GuideContext {
  /** Date de création du compte (ISO), vide si inconnue. */
  createdAt: string;
  now: number;
  /** Profil enfant actif, ou profil secondaire / session verrouillée : pas de guide. */
  kid: boolean;
  main: boolean;
}

/** Le compte est assez récent pour le guide (date inconnue : non). */
export function isRecentAccount(createdAt: string, now: number): boolean {
  const t = Date.parse(createdAt);
  return Number.isFinite(t) && now - t <= GUIDE_DAYS * DAY_MS && now >= t - DAY_MS;
}

/** Ce que l'accueil montre : rien, la carte des étapes, ou la carte de fin (une fois). */
export type GuideView = 'none' | 'steps' | 'celebrate';

export function guideView(ctx: GuideContext, steps: readonly StepState[], s: OnboardingSaved): GuideView {
  if (ctx.kid || !ctx.main || s.dismissed || !isRecentAccount(ctx.createdAt, ctx.now)) return 'none';
  if (nextStep(steps) !== null) return 'steps';
  return s.celebrated ? 'none' : 'celebrate';
}

/** Ouvre la fenêtre de bienvenue d'elle-même : guide visible, jamais montrée, rien encore fait au-delà du compte. */
export function shouldWelcome(view: GuideView, steps: readonly StepState[], s: OnboardingSaved): boolean {
  return view === 'steps' && !s.welcomed && steps.filter((x) => x.done).length === 1;
}

/** Temps de lecture (secondes) au-delà duquel un film compte comme « regardé » dans l'entonnoir. */
export const WATCHED_SECONDS = 300;

/** Étape de lecture atteinte : rien, lancée, ou regardée (cinq minutes ou fin). */
export function playMilestone(positionSec: number, finished: boolean): 'none' | 'lance' | 'regarde' {
  if (finished || positionSec >= WATCHED_SECONDS) return 'regarde';
  return positionSec > 0 ? 'lance' : 'none';
}

/** Ajoute un événement aux envoyés ; renvoie null s'il est déjà parti (un envoi par compte). */
export function markSent(s: OnboardingSaved, event: string): OnboardingSaved | null {
  if (s.sent.includes(event)) return null;
  return { ...s, sent: [...s.sent, event] };
}

/** Relit un état enregistré (JSON abîmé ou d'une ancienne version : valeurs par défaut). */
export function parseSaved(raw: string | null): OnboardingSaved {
  if (!raw) return EMPTY_SAVED;
  try {
    const o = JSON.parse(raw) as Partial<OnboardingSaved> | null;
    if (!o || typeof o !== 'object') return EMPTY_SAVED;
    const ids = (v: unknown): StepId[] => (Array.isArray(v) ? v.filter((x): x is StepId => (STEP_IDS as readonly string[]).includes(x as string)) : []);
    const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 64) : []);
    return { skipped: ids(o.skipped), dismissed: o.dismissed === true, welcomed: o.welcomed === true, celebrated: o.celebrated === true, sent: strs(o.sent) };
  } catch {
    return EMPTY_SAVED;
  }
}

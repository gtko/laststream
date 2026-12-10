// Parcours d'accueil « Premiers pas » : règles pures (étapes, affichage, lecture, envois une fois, relecture de l'état).
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  EMPTY_SAVED,
  GUIDE_DAYS,
  guideView,
  isRecentAccount,
  markSent,
  nextStep,
  parseSaved,
  playMilestone,
  settledCount,
  shouldWelcome,
  STEP_IDS,
  stepsOf,
  WATCHED_SECONDS,
  type OnboardingSaved,
  type StepId,
} from '../src/data/onboardingCore';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const fresh = { createdAt: '2026-12-09T12:00:00Z', now: NOW, kid: false, main: true };
const facts = fc.record({ profiles: fc.integer({ min: 0, max: 12 }), sources: fc.integer({ min: 0, max: 30 }), played: fc.boolean() });
const stepId = fc.constantFrom<StepId>(...STEP_IDS);
const saved = fc.record({
  skipped: fc.uniqueArray(stepId),
  dismissed: fc.boolean(),
  welcomed: fc.boolean(),
  celebrated: fc.boolean(),
  sent: fc.uniqueArray(fc.string({ maxLength: 20 }), { maxLength: 10 }),
});

describe('étapes', () => {
  it('compte toujours fait ; membres dès deux profils ; sources dès une ; film dès une lecture', () => {
    const s = stepsOf({ profiles: 1, sources: 0, played: false }, EMPTY_SAVED);
    expect(s.map((x) => [x.id, x.done])).toEqual([['compte', true], ['membres', false], ['sources', false], ['film', false]]);
    expect(nextStep(s)).toBe('membres');
    const all = stepsOf({ profiles: 2, sources: 1, played: true }, EMPTY_SAVED);
    expect(all.every((x) => x.done)).toBe(true);
    expect(nextStep(all)).toBeNull();
  });

  it('une étape passée compte pour l’avancement sans être faite ; faite, elle n’est plus « passée »', () => {
    const s = stepsOf({ profiles: 1, sources: 3, played: false }, { ...EMPTY_SAVED, skipped: ['membres', 'sources'] });
    expect(s.find((x) => x.id === 'membres')).toEqual({ id: 'membres', done: false, skipped: true });
    expect(s.find((x) => x.id === 'sources')).toEqual({ id: 'sources', done: true, skipped: false });
    expect(settledCount(s)).toBe(3);
    expect(nextStep(s)).toBe('film');
  });

  it('propriété : avancement entre 1 et 4, et la prochaine étape n’est jamais faite ni passée', () => {
    fc.assert(fc.property(facts, saved, (f, sv) => {
      const steps = stepsOf(f, sv);
      const n = settledCount(steps);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(STEP_IDS.length);
      const next = nextStep(steps);
      if (next === null) expect(n).toBe(STEP_IDS.length);
      else expect(steps.find((x) => x.id === next)).toMatchObject({ done: false, skipped: false });
    }));
  });

  it('propriété : constater un fait de plus ne fait jamais reculer l’avancement', () => {
    fc.assert(fc.property(facts, saved, (f, sv) => {
      const before = settledCount(stepsOf(f, sv));
      expect(settledCount(stepsOf({ ...f, profiles: f.profiles + 1 }, sv))).toBeGreaterThanOrEqual(before);
      expect(settledCount(stepsOf({ ...f, sources: f.sources + 1 }, sv))).toBeGreaterThanOrEqual(before);
      expect(settledCount(stepsOf({ ...f, played: true }, sv))).toBeGreaterThanOrEqual(before);
    }));
  });
});

describe('affichage du guide', () => {
  const steps = stepsOf({ profiles: 1, sources: 0, played: false }, EMPTY_SAVED);
  const done = stepsOf({ profiles: 2, sources: 1, played: true }, EMPTY_SAVED);

  it('compte récent, profil principal adulte : étapes ; puis fête une fois', () => {
    expect(guideView(fresh, steps, EMPTY_SAVED)).toBe('steps');
    expect(guideView(fresh, done, EMPTY_SAVED)).toBe('celebrate');
    expect(guideView(fresh, done, { ...EMPTY_SAVED, celebrated: true })).toBe('none');
  });

  it('rien pour un enfant, un profil secondaire, un guide fermé ou un compte ancien ou sans date', () => {
    expect(guideView({ ...fresh, kid: true }, steps, EMPTY_SAVED)).toBe('none');
    expect(guideView({ ...fresh, main: false }, steps, EMPTY_SAVED)).toBe('none');
    expect(guideView(fresh, steps, { ...EMPTY_SAVED, dismissed: true })).toBe('none');
    expect(guideView({ ...fresh, createdAt: new Date(NOW - (GUIDE_DAYS + 1) * DAY).toISOString() }, steps, EMPTY_SAVED)).toBe('none');
    expect(guideView({ ...fresh, createdAt: '' }, steps, EMPTY_SAVED)).toBe('none');
  });

  it('compte récent : 30 jours, horloge un peu en retard tolérée', () => {
    expect(isRecentAccount(new Date(NOW - GUIDE_DAYS * DAY).toISOString(), NOW)).toBe(true);
    expect(isRecentAccount(new Date(NOW + DAY / 2).toISOString(), NOW)).toBe(true);
    expect(isRecentAccount(new Date(NOW + 2 * DAY).toISOString(), NOW)).toBe(false);
    expect(isRecentAccount('pas une date', NOW)).toBe(false);
  });

  it('bienvenue : une fois, à la première arrivée seulement', () => {
    expect(shouldWelcome('steps', steps, EMPTY_SAVED)).toBe(true);
    expect(shouldWelcome('steps', steps, { ...EMPTY_SAVED, welcomed: true })).toBe(false);
    expect(shouldWelcome('steps', stepsOf({ profiles: 2, sources: 0, played: false }, EMPTY_SAVED), EMPTY_SAVED)).toBe(false);
    expect(shouldWelcome('none', steps, EMPTY_SAVED)).toBe(false);
  });

  it('propriété : jamais de guide pour un profil enfant ou après fermeture', () => {
    fc.assert(fc.property(facts, saved, fc.boolean(), (f, sv, kid) => {
      const steps2 = stepsOf(f, sv);
      if (kid) expect(guideView({ ...fresh, kid }, steps2, sv)).toBe('none');
      expect(guideView(fresh, steps2, { ...sv, dismissed: true })).toBe('none');
    }));
  });
});

describe('lecture', () => {
  it('lancée dès la première seconde, regardée à cinq minutes ou à la fin', () => {
    expect(playMilestone(0, false)).toBe('none');
    expect(playMilestone(1, false)).toBe('lance');
    expect(playMilestone(WATCHED_SECONDS - 1, false)).toBe('lance');
    expect(playMilestone(WATCHED_SECONDS, false)).toBe('regarde');
    expect(playMilestone(0, true)).toBe('regarde');
  });

  it('propriété : regarder plus longtemps ne fait jamais reculer l’étape', () => {
    const rank = { none: 0, lance: 1, regarde: 2 } as const;
    fc.assert(fc.property(fc.double({ min: 0, max: 1e5, noNaN: true }), fc.double({ min: 0, max: 1e5, noNaN: true }), (a, b) => {
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      expect(rank[playMilestone(hi, false)]).toBeGreaterThanOrEqual(rank[playMilestone(lo, false)]);
    }));
  });
});

describe('envois et état retenu', () => {
  it('un événement ne part qu’une fois', () => {
    const once = markSent(EMPTY_SAVED, 'film_lance:film') as OnboardingSaved;
    expect(once.sent).toEqual(['film_lance:film']);
    expect(markSent(once, 'film_lance:film')).toBeNull();
  });

  it('relit un état abîmé ou partiel sans planter', () => {
    expect(parseSaved(null)).toEqual(EMPTY_SAVED);
    expect(parseSaved('{pas du json')).toEqual(EMPTY_SAVED);
    expect(parseSaved('null')).toEqual(EMPTY_SAVED);
    expect(parseSaved('{"skipped":["membres","inconnue"],"dismissed":true,"sent":["a",1]}')).toEqual({ ...EMPTY_SAVED, skipped: ['membres'], dismissed: true, sent: ['a'] });
  });

  it('propriété : un état enregistré se relit à l’identique', () => {
    fc.assert(fc.property(saved, (sv) => {
      expect(parseSaved(JSON.stringify(sv))).toEqual(sv);
    }));
  });
});

// Concept 10 — conformité du code au modèle formel spec/party-admission/PartyAdmission.tla.
// Le modèle TLA+ est vérifié exhaustivement par TLC en CI ; ce test rejoue les MÊMES actions (compte qui rejoint,
// réservation par le lien, connexion d'invité, départ, expiration) sur la vraie RoomCore, en séquences aléatoires
// fast-check, et vérifie après chaque pas les MÊMES invariants (NeverOverfull, GuestLimit, ReservationsBounded).
// @spec PartyAdmission
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { guestIdentity } from '../src/party/guest.js';
import { MAX_GUESTS, RESERVATION_MS, type RoomData } from '../src/party/protocol.js';
import { type Member, RoomCore } from '../src/party/room-core.js';

const T0 = 1_800_000_000_000;
const ACCOUNTS = ['a-host', 'a-2', 'a-3', 'a-4', 'a-5'];
const GUEST_SLOTS = 8;

type Action =
  | { kind: 'joinAccount'; who: number }
  | { kind: 'reserve'; slot: number }
  | { kind: 'connectGuest'; slot: number }
  | { kind: 'leave'; who: number }
  | { kind: 'wait'; ms: number };

const action: fc.Arbitrary<Action> = fc.oneof(
  { arbitrary: fc.record({ kind: fc.constant('joinAccount' as const), who: fc.nat({ max: ACCOUNTS.length - 1 }) }), weight: 2 },
  { arbitrary: fc.record({ kind: fc.constant('reserve' as const), slot: fc.nat({ max: GUEST_SLOTS - 1 }) }), weight: 4 },
  { arbitrary: fc.record({ kind: fc.constant('connectGuest' as const), slot: fc.nat({ max: GUEST_SLOTS - 1 }) }), weight: 4 },
  { arbitrary: fc.record({ kind: fc.constant('leave' as const), who: fc.nat({ max: ACCOUNTS.length + GUEST_SLOTS - 1 }) }), weight: 3 },
  { arbitrary: fc.record({ kind: fc.constant('wait' as const), ms: fc.constantFrom(1_000, RESERVATION_MS / 2, RESERVATION_MS + 1) }), weight: 2 },
);

function run(actions: Action[], maxParticipants: number): void {
  const clock = { now: T0 };
  const data: RoomData = {
    meta: {
      id: 'room-0123456789abcdef',
      visibility: 'private',
      hostId: 'a-host',
      hostName: 'host',
      title: 'Film',
      poster: null,
      language: 'fr',
      media: { type: 'movie', tmdbId: 603, imdbId: null, season: null, episode: null },
      fingerprint: null,
      maxParticipants,
      createdAt: T0,
    },
    state: { playing: false, pos: 0, at: T0, rev: 0 },
    muted: [],
    banned: [],
    hostAbsentSince: null,
    emptySince: null,
  };
  const core = new RoomCore(data, [], [], () => clock.now);
  let conn = 0;
  const guests: ({ gid: string; name: string } | undefined)[] = Array.from({ length: GUEST_SLOTS });
  const keyOf = (who: number): string | undefined => {
    if (who < ACCOUNTS.length) return ACCOUNTS[who];
    const g = guests[who - ACCOUNTS.length];
    return g ? guestIdentity(g.gid, g.name).accountId : undefined;
  };

  for (const a of actions) {
    switch (a.kind) {
      case 'joinAccount': {
        const id = ACCOUNTS[a.who]!;
        if (core.canJoin(id) === 'ok') core.join({ accountId: id, username: id, avatarColor: '#3b82f6', connId: `c${conn++}`, joinedAt: clock.now });
        break;
      }
      case 'reserve': {
        const gid = `gid${a.slot}`.padEnd(20, 'x');
        const verdict = core.enterGuest(gid, `invite${a.slot}`, 0);
        if (verdict.ok) guests[a.slot] = { gid, name: verdict.name };
        break;
      }
      case 'connectGuest': {
        const g = guests[a.slot];
        if (!g) break;
        const identity = guestIdentity(g.gid, g.name);
        if (core.canJoinGuest(identity) === 'ok') core.join({ ...identity, connId: `c${conn++}`, joinedAt: clock.now } as Member);
        break;
      }
      case 'leave': {
        const key = keyOf(a.who);
        const member = key ? core.members.get(key) : undefined;
        if (member) core.leave(member.accountId, member.connId);
        break;
      }
      case 'wait':
        clock.now += a.ms;
        break;
    }
    // Invariants du modèle TLA+.
    expect(core.members.size).toBeLessThanOrEqual(maxParticipants); // NeverOverfull
    expect(core.guestCount()).toBeLessThanOrEqual(MAX_GUESTS); // GuestLimit
    const reserved = Object.entries(core.data.guestReserved ?? {}).filter(([k, at]) => clock.now - at < RESERVATION_MS && !core.members.has(k));
    expect(reserved.length).toBeLessThanOrEqual(MAX_GUESTS); // ReservationsBounded
  }
}

describe('salon de watch-party : conformité au modèle PartyAdmission.tla', () => {
  it('aucune séquence d’entrées, réservations, départs et attentes ne viole les invariants du modèle', () => {
    fc.assert(
      fc.property(fc.array(action, { minLength: 20, maxLength: 120, size: 'max' }), fc.integer({ min: 2, max: 10 }), (actions, max) => {
        run(actions, max);
      }),
      { numRuns: 2000, seed: 20261208 },
    );
    // 2 000 séquences à graine fixe : quelques secondes, davantage sous couverture en CI.
  }, 120_000);
});

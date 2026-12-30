import type { RunningApp } from './lt-harness.js';
import { bootstrapOwner, type InviteBody, inviteAndRegister, type Member } from './social-harness.js';
import { type AccountBody, createProfileVia, loginAs, PASSWORD, request, type RequestOptions, type Reply } from './user-harness.js';

export interface Acting {
  token: string;
  profile: string;
}

export interface Persona extends Acting {
  name: string;
  pid: string;
  full: string;
}

export interface MeBody {
  pid: string;
  handle: { name: string; tag: string; full: string };
  status: string;
  avatarColor: string;
}

export const HOOK_TIMEOUT_MS = 30_000;

export function as<T = unknown>(app: RunningApp, who: Acting, method: string, path: string, options: Omit<RequestOptions, 'token'> = {}): Promise<Reply<T>> {
  const headers: Record<string, string> = { ...options.headers, 'x-profile-id': who.profile };
  return request<T>(app, method, path, { ...options, token: who.token, headers });
}

export async function personaOf(app: RunningApp, token: string, profile: string, name: string): Promise<Persona> {
  const res = await request<MeBody>(app, 'GET', '/user/social/me', { token, headers: { 'x-profile-id': profile } });
  if (res.status !== 200) throw new Error(`profil social refusé (${res.status})`);
  return { name, token, profile, pid: res.body.pid, full: res.body.handle.full };
}

export interface Cast {
  alice: Persona;
  alice2: Persona;
  bob: Persona;
  carol: Persona;
  kid: Acting;
  owner: Member;
}

export async function registerWithoutProfile(app: RunningApp, inviter: Member, username: string): Promise<Member> {
  const list = await request<InviteBody>(app, 'GET', '/user/invites', { token: inviter.token });
  const free = list.body.invites.find((invite) => invite.state !== 'used');
  if (free === undefined) throw new Error('aucun lien libre');
  const res = await request<AccountBody>(app, 'POST', '/user/register', { body: { username, password: PASSWORD, invite: free.code } });
  if (res.status !== 201) throw new Error(`inscription refusée (${res.status})`);
  return { username, token: await loginAs(app, username), profile: '' };
}

export async function castOf(app: RunningApp): Promise<Cast> {
  const alice = await bootstrapOwner(app, 'alice');
  const hub = await registerWithoutProfile(app, alice, 'hub');
  const bob = await inviteAndRegister(app, hub, 'bob');
  const carol = await inviteAndRegister(app, hub, 'carol');
  const twin = await createProfileVia<{ id: string }>(app, alice.token, { name: 'Alice Deux' });
  const kid = await createProfileVia<{ id: string }>(app, alice.token, { name: 'Petit', isKid: true });
  return {
    owner: alice,
    alice: await personaOf(app, alice.token, alice.profile, 'alice'),
    alice2: await personaOf(app, alice.token, twin.body.id, 'Alice Deux'),
    bob: await personaOf(app, bob.token, bob.profile, 'bob'),
    carol: await personaOf(app, carol.token, carol.profile, 'carol'),
    kid: { token: alice.token, profile: kid.body.id },
  };
}

export async function befriend(app: RunningApp, from: Persona, to: Persona): Promise<void> {
  const sent = await as(app, from, 'POST', '/user/social/requests', { body: { handle: to.full } });
  if (sent.status !== 201) throw new Error(`demande refusée (${sent.status})`);
  const accepted = await as(app, to, 'POST', `/user/social/requests/${from.pid}/accept`);
  if (accepted.status !== 200) throw new Error(`acceptation refusée (${accepted.status})`);
}

export async function block(app: RunningApp, who: Acting, target: Persona): Promise<void> {
  const res = await as(app, who, 'POST', `/user/social/blocks/${target.pid}`);
  if (res.status !== 204) throw new Error(`blocage refusé (${res.status})`);
}

export interface ErrorBodyV2 {
  error: string;
  issues?: string[];
}

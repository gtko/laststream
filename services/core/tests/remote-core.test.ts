import { describe, expect, it } from 'vitest';
import { arm, authenticate, claim, createPair, isRemoteOf, pairExpired, pruneRemotes, remoteList } from '../src/remote/core.js';
import { newPairId, newToken, nodeSecrets as S } from '../src/remote/secrets.js';
import { ARM_TTL_MS, MAX_REMOTES, PAIR_KEY, TOKEN, REMOTE_IDLE_MS, SCREEN_IDLE_MS, TEXT_MAX, cleanName, parseCommand, parsePhoneMessage, parseScreenMessage } from '../src/remote/protocol.js';

const SCREEN = 'S'.repeat(43);
const T0 = 1_800_000_000_000;

describe('télécommande : protocole', () => {
  it('commandes : liste fermée, champs bornés et réécrits', () => {
    expect(parseCommand({ a: 'nav', d: 'up', extra: 'x' })).toEqual({ a: 'nav', d: 'up' });
    expect(parseCommand({ a: 'nav', d: 'diagonal' })).toBeUndefined();
    expect(parseCommand({ a: 'ok', evil: '<script>' })).toEqual({ a: 'ok' });
    expect(parseCommand({ a: 'seek', by: -30 })).toEqual({ a: 'seek', by: -30 });
    expect(parseCommand({ a: 'seek', by: Number.POSITIVE_INFINITY })).toBeUndefined();
    expect(parseCommand({ a: 'vol', v: 1.5 })).toBeUndefined();
    expect(parseCommand({ a: 'sub', id: null })).toEqual({ a: 'sub', id: null });
    expect(parseCommand({ a: 'audio', id: '' })).toBeUndefined();
    expect(parseCommand({ a: 'eval', code: '1' })).toBeUndefined();
    expect(parseCommand({ a: 'search', q: 'matrix\u0000‮' })).toEqual({ a: 'search', q: 'matrix  ' });
    expect((parseCommand({ a: 'search', q: 'x'.repeat(500) }) as { q: string }).q).toHaveLength(200);
  });

  it('commandes « Parcourir » : clé de titre stricte, numéro de demande borné', () => {
    expect(parseCommand({ a: 'browse', r: 3, x: 1 })).toEqual({ a: 'browse', r: 3 });
    expect(parseCommand({ a: 'browse' })).toBeUndefined();
    expect(parseCommand({ a: 'find', q: 'dune', r: 4 })).toEqual({ a: 'find', q: 'dune', r: 4 });
    expect(parseCommand({ a: 'find', q: 'dune' })).toBeUndefined();
    expect(parseCommand({ a: 'find', q: 5, r: 4 })).toBeUndefined();
    expect(parseCommand({ a: 'detail', key: 'tv:1399', r: 1 })).toEqual({ a: 'detail', key: 'tv:1399', r: 1 });
    expect(parseCommand({ a: 'detail', key: 'person:1', r: 1 })).toBeUndefined();
    expect(parseCommand({ a: 'detail', key: 'movie:603' })).toBeUndefined();
    expect(parseCommand({ a: 'open', key: 'movie:603', play: true })).toEqual({ a: 'open', key: 'movie:603', play: true });
    expect(parseCommand({ a: 'open', key: 'movie:603', play: 'yes' })).toEqual({ a: 'open', key: 'movie:603', play: false });
    expect(parseCommand({ a: 'open', key: '../x' })).toBeUndefined();
    expect(parseCommand({ a: 'browse', r: -1 })).toBeUndefined();
  });

  it('saisie au téléphone : texte propre et borné, numéro de demande, validation explicite', () => {
    expect(parseCommand({ a: 'text', v: 'K7Q2-X9FA', n: 3, x: 1 })).toEqual({ a: 'text', v: 'K7Q2-X9FA', n: 3, go: false });
    expect(parseCommand({ a: 'text', v: '', n: 0, go: true })).toEqual({ a: 'text', v: '', n: 0, go: true });
    expect(parseCommand({ a: 'text', v: 'a', n: 1, go: 'yes' })).toEqual({ a: 'text', v: 'a', n: 1, go: false });
    expect(parseCommand({ a: 'text', v: 'a\u0000b', n: 1 })).toEqual({ a: 'text', v: 'a b', n: 1, go: false });
    expect((parseCommand({ a: 'text', v: 'x'.repeat(5000), n: 1 }) as { v: string }).v).toHaveLength(TEXT_MAX);
    expect(parseCommand({ a: 'text', v: 'a' })).toBeUndefined();
    expect(parseCommand({ a: 'text', v: 5, n: 1 })).toBeUndefined();
    expect(parseCommand({ a: 'text', v: 'a', n: -1 })).toBeUndefined();
  });

  it('trames : JSON objet seulement, rôle par rôle', () => {
    expect(parsePhoneMessage('{"t":"cmd","c":{"a":"toggle"}}')).toEqual({ t: 'cmd', c: { a: 'toggle' } });
    expect(parsePhoneMessage('{"t":"arm"}')).toBeUndefined();
    expect(parsePhoneMessage('nope')).toBeUndefined();
    expect(parseScreenMessage('{"t":"state","s":{"title":"Matrix"}}')).toEqual({ t: 'state', s: { title: 'Matrix' } });
    expect(parseScreenMessage('{"t":"state","s":[1]}')).toBeUndefined();
    expect(parseScreenMessage('{"t":"cmd","c":{"a":"ok"}}')).toBeUndefined();
    expect(parseScreenMessage('{"t":"data","rid":"r1","d":{"kind":"rows"}}')).toEqual({ t: 'data', rid: 'r1', d: { kind: 'rows' } });
    expect(parseScreenMessage('{"t":"data","rid":"","d":{}}')).toBeUndefined();
    expect(parseScreenMessage('{"t":"data","rid":"r1","d":[1]}')).toBeUndefined();
  });

  it('réponse « Parcourir » : seulement pour la connexion du téléphone qui demande', () => {
    expect(isRemoteOf({ role: 'remote', rid: 'a', name: 'P' }, 'a')).toBe(true);
    expect(isRemoteOf({ role: 'remote', rid: 'b', name: 'P' }, 'a')).toBe(false);
    expect(isRemoteOf({ role: 'screen' }, 'a')).toBe(false);
    expect(isRemoteOf(null, 'a')).toBe(false);
  });

  it('nom du téléphone nettoyé, « Téléphone » par défaut', () => {
    expect(cleanName('  Pixel   8 ')).toBe('Pixel 8');
    expect(cleanName('')).toBe('Téléphone');
    expect(cleanName(42)).toBe('Téléphone');
  });
});

describe('télécommande : appairage', () => {
  it('la clé du QR code ne sert qu’une fois et donne un jeton de téléphone', () => {
    const data = createPair('acc', SCREEN, T0, S);
    expect(authenticate(data, SCREEN, T0, S)).toEqual({ role: 'screen' });
    const { key } = arm(data, T0, S);
    const first = claim(data, key, 'Pixel', T0 + 1000, S);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(authenticate(data, first.token, T0 + 2000, S)).toEqual({ role: 'remote', rid: first.rid, name: 'Pixel' });
    expect(claim(data, key, 'Autre', T0 + 3000, S)).toEqual({ ok: false, reason: 'expired' });
    // Rien n'est gardé en clair.
    expect(JSON.stringify(data)).not.toContain(first.token);
    expect(JSON.stringify(data)).not.toContain(key);
  });

  it('clé fausse ou expirée refusée', () => {
    const data = createPair('acc', SCREEN, T0, S);
    const { key } = arm(data, T0, S);
    expect(claim(data, 'A'.repeat(22), 'x', T0, S)).toEqual({ ok: false, reason: 'invalid' });
    expect(claim(data, 'court', 'x', T0, S)).toEqual({ ok: false, reason: 'invalid' });
    expect(claim(data, key, 'x', T0 + ARM_TTL_MS + 1, S)).toEqual({ ok: false, reason: 'expired' });
  });

  it('au plus MAX_REMOTES téléphones', () => {
    const data = createPair('acc', SCREEN, T0, S);
    for (let i = 0; i < MAX_REMOTES; i++) expect(claim(data, arm(data, T0, S).key, `t${i}`, T0, S).ok).toBe(true);
    expect(claim(data, arm(data, T0, S).key, 'trop', T0, S)).toEqual({ ok: false, reason: 'full' });
    expect(remoteList(data, new Set()).map((r) => r.name)).toEqual(['t0', 't1', 't2', 't3']);
  });

  it('téléphone inactif 12 h : jeton refusé puis retiré ; écran absent 30 jours : appairage expiré', () => {
    const data = createPair('acc', SCREEN, T0, S);
    const result = claim(data, arm(data, T0, S).key, 'Pixel', T0, S);
    if (!result.ok) throw new Error('claim');
    expect(authenticate(data, result.token, T0 + REMOTE_IDLE_MS + 1, S)).toBeUndefined();
    expect(pruneRemotes(data, T0 + REMOTE_IDLE_MS + 1)).toBe(true);
    expect(Object.keys(data.remotes)).toHaveLength(0);
    expect(pairExpired(data, T0 + SCREEN_IDLE_MS + 1)).toBe(true);
    expect(authenticate(data, SCREEN, T0 + SCREEN_IDLE_MS + 1, S)).toBeUndefined();
  });
});

describe('télécommande : cœur pur, secrets injectés', () => {
  it('mêmes secrets, même résultat : le cœur ne tire rien au hasard lui-même', () => {
    let n = 0;
    const fake = { hash: (s: string) => `h:${s}`, pairKey: () => 'K'.repeat(22), rid: () => `r${++n}`, token: () => 'T'.repeat(43) };
    const run = () => {
      n = 0;
      const data = createPair('acc', SCREEN, T0, fake);
      const { key } = arm(data, T0, fake);
      return { result: claim(data, key, 'Pixel', T0, fake), data };
    };
    expect(run()).toEqual(run());
    expect(run().result).toEqual({ ok: true, rid: 'r1', token: 'T'.repeat(43) });
  });

  it('coquille : clés, jetons et identifiants au bon format', () => {
    expect(PAIR_KEY.test(S.pairKey())).toBe(true);
    expect(TOKEN.test(newToken())).toBe(true);
    expect(newPairId()).toMatch(/^[\w-]{22}$/);
    expect(S.rid()).toMatch(/^[\w-]{12}$/);
    expect(S.hash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(newToken()).not.toBe(newToken());
  });
});

describe('télécommande : appairage branché sur les vrais secrets (coquille)', () => {
  it('écran, QR code, téléphone : le parcours complet avec SHA-256 et node:crypto', async () => {
    const pairing = await import('../src/remote/pairing.js');
    const data = pairing.createPair('acc', SCREEN, T0);
    expect(pairing.authenticate(data, SCREEN, T0)).toEqual({ role: 'screen' });
    const { key } = pairing.arm(data, T0);
    const result = pairing.claim(data, key, 'Pixel', T0);
    if (!result.ok) throw new Error('appairage refusé');
    expect(pairing.authenticate(data, result.token, T0)).toEqual({ role: 'remote', rid: result.rid, name: 'Pixel' });
    expect(pairing.remoteList(data, new Set([result.rid]))).toEqual([{ rid: result.rid, name: 'Pixel', online: true }]);
  });
});

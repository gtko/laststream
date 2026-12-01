import { describe, expect, it } from 'vitest';
import { arm, authenticate, claim, createPair, pairExpired, pruneRemotes, remoteList } from '../src/remote/core.js';
import { ARM_TTL_MS, MAX_REMOTES, REMOTE_IDLE_MS, SCREEN_IDLE_MS, cleanName, parseCommand, parsePhoneMessage, parseScreenMessage } from '../src/remote/protocol.js';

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

  it('trames : JSON objet seulement, rôle par rôle', () => {
    expect(parsePhoneMessage('{"t":"cmd","c":{"a":"toggle"}}')).toEqual({ t: 'cmd', c: { a: 'toggle' } });
    expect(parsePhoneMessage('{"t":"arm"}')).toBeUndefined();
    expect(parsePhoneMessage('nope')).toBeUndefined();
    expect(parseScreenMessage('{"t":"state","s":{"title":"Matrix"}}')).toEqual({ t: 'state', s: { title: 'Matrix' } });
    expect(parseScreenMessage('{"t":"state","s":[1]}')).toBeUndefined();
    expect(parseScreenMessage('{"t":"cmd","c":{"a":"ok"}}')).toBeUndefined();
  });

  it('nom du téléphone nettoyé, « Téléphone » par défaut', () => {
    expect(cleanName('  Pixel   8 ')).toBe('Pixel 8');
    expect(cleanName('')).toBe('Téléphone');
    expect(cleanName(42)).toBe('Téléphone');
  });
});

describe('télécommande : appairage', () => {
  it('la clé du QR code ne sert qu’une fois et donne un jeton de téléphone', () => {
    const data = createPair('acc', SCREEN, T0);
    expect(authenticate(data, SCREEN, T0)).toEqual({ role: 'screen' });
    const { key } = arm(data, T0);
    const first = claim(data, key, 'Pixel', T0 + 1000);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(authenticate(data, first.token, T0 + 2000)).toEqual({ role: 'remote', rid: first.rid, name: 'Pixel' });
    expect(claim(data, key, 'Autre', T0 + 3000)).toEqual({ ok: false, reason: 'expired' });
    // Rien n'est gardé en clair.
    expect(JSON.stringify(data)).not.toContain(first.token);
    expect(JSON.stringify(data)).not.toContain(key);
  });

  it('clé fausse ou expirée refusée', () => {
    const data = createPair('acc', SCREEN, T0);
    const { key } = arm(data, T0);
    expect(claim(data, 'A'.repeat(22), 'x', T0)).toEqual({ ok: false, reason: 'invalid' });
    expect(claim(data, 'court', 'x', T0)).toEqual({ ok: false, reason: 'invalid' });
    expect(claim(data, key, 'x', T0 + ARM_TTL_MS + 1)).toEqual({ ok: false, reason: 'expired' });
  });

  it('au plus MAX_REMOTES téléphones', () => {
    const data = createPair('acc', SCREEN, T0);
    for (let i = 0; i < MAX_REMOTES; i++) expect(claim(data, arm(data, T0).key, `t${i}`, T0).ok).toBe(true);
    expect(claim(data, arm(data, T0).key, 'trop', T0)).toEqual({ ok: false, reason: 'full' });
    expect(remoteList(data, new Set()).map((r) => r.name)).toEqual(['t0', 't1', 't2', 't3']);
  });

  it('téléphone inactif 12 h : jeton refusé puis retiré ; écran absent 30 jours : appairage expiré', () => {
    const data = createPair('acc', SCREEN, T0);
    const result = claim(data, arm(data, T0).key, 'Pixel', T0);
    if (!result.ok) throw new Error('claim');
    expect(authenticate(data, result.token, T0 + REMOTE_IDLE_MS + 1)).toBeUndefined();
    expect(pruneRemotes(data, T0 + REMOTE_IDLE_MS + 1)).toBe(true);
    expect(Object.keys(data.remotes)).toHaveLength(0);
    expect(pairExpired(data, T0 + SCREEN_IDLE_MS + 1)).toBe(true);
    expect(authenticate(data, SCREEN, T0 + SCREEN_IDLE_MS + 1)).toBeUndefined();
  });
});

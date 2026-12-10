import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  codeFromBytes,
  deviceName,
  formatCode,
  normalizeCode,
  stateOf,
} from '../src/user/device-login/core.js';

/** Connexion par QR code : code affiché, saisie tolérante, état d'une demande (cœur pur). */

const bytesArb = fc.uint8Array({ minLength: CODE_LENGTH, maxLength: CODE_LENGTH });

describe('code de connexion', () => {
  it('un code tiré a 8 signes de l’alphabet, et se relit tel quel une fois affiché', () => {
    fc.assert(
      fc.property(bytesArb, (bytes) => {
        const code = codeFromBytes(bytes);
        expect(code).toHaveLength(CODE_LENGTH);
        for (const ch of code) expect(CODE_ALPHABET).toContain(ch);
        expect(normalizeCode(formatCode(code))).toBe(code);
        expect(normalizeCode(code.toLowerCase())).toBe(code);
        expect(normalizeCode(` ${code.slice(0, 4)} ${code.slice(4)} `)).toBe(code);
      }),
    );
  });

  it('chaque octet choisit un signe : deux octets différents modulo 32 donnent deux codes différents', () => {
    fc.assert(
      fc.property(bytesArb, fc.integer({ min: 0, max: CODE_LENGTH - 1 }), fc.integer({ min: 1, max: 31 }), (bytes, at, shift) => {
        const other = Uint8Array.from(bytes);
        other[at] = ((bytes[at] ?? 0) + shift) % 256;
        expect(codeFromBytes(other)).not.toBe(codeFromBytes(bytes));
      }),
    );
  });

  it('tirage sans biais : les 256 valeurs d’un octet couvrent chaque signe 8 fois', () => {
    const counts = new Map<string, number>();
    for (let b = 0; b < 256; b++) {
      const ch = codeFromBytes([b, 0, 0, 0, 0, 0, 0, 0]).charAt(0);
      counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
    expect(counts.size).toBe(32);
    expect(new Set(counts.values())).toEqual(new Set([8]));
  });

  it('un texte qui contient 0, 1, O ou I, ou n’a pas 8 signes, n’est jamais un code', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), (raw) => {
        const code = normalizeCode(raw);
        if (code === null) return;
        expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
      }),
    );
    expect(normalizeCode('ABCD-EFG0')).toBeNull();
    expect(normalizeCode('ABCD-EFGI')).toBeNull();
    expect(normalizeCode('ABCDEFG')).toBeNull();
    expect(normalizeCode('ABCDEFGHJ')).toBeNull();
  });
});

describe('état d’une demande', () => {
  it('échue à partir de son échéance, sinon en attente ou validée', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 40 }), fc.integer({ min: -1e6, max: 1e6 }), fc.option(fc.string({ minLength: 1 })), (expiresAt, delta, accountId) => {
        const state = stateOf({ expiresAt, accountId }, expiresAt + delta);
        if (delta >= 0) expect(state).toBe('expired');
        else expect(state).toBe(accountId === null ? 'pending' : 'approved');
      }),
    );
  });
});

describe('nom de l’appareil', () => {
  it('borné à 60 caractères, « Appareil » quand rien n’est connu', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (label) => {
        const name = deviceName(label);
        expect(name.length).toBeLessThanOrEqual(60);
        expect(name.length).toBeGreaterThan(0);
      }),
    );
    expect(deviceName(null)).toBe('Appareil');
    expect(deviceName('   ')).toBe('Appareil');
    expect(deviceName(' TV LG ')).toBe('TV LG');
  });
});

import { describe, expect, it } from 'vitest';
import { encryptPayload, fromB64url, toB64url, vapidToken } from '../src/user/push/webpush.js';

/** Notifications push (LAST-1701) : la WebCrypto de workerd suffit au chiffrement Web Push et au jeton VAPID. */

describe('Web Push sous Workers', () => {
  it('reproduit l’exemple de la RFC 8291', async () => {
    const body = await encryptPayload(
      new TextEncoder().encode('When I grow up, I want to be a watermelon'),
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      'BTBZMqHH6r4Tts7J_aSIgg',
      {
        salt: fromB64url('DGv6ra1nlYgDCS1FRnbzlw'),
        ephemeral: {
          publicKey: fromB64url('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'),
          privateKey: fromB64url('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
        },
      },
    );
    expect(toB64url(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('chiffre avec une clé éphémère tirée au hasard et signe le jeton VAPID', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const publicKey = toB64url(new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer));
    const { d } = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
    const jwt = await vapidToken('https://fcm.googleapis.com', { publicKey, privateKey: d!, subject: 'https://laststream.app' }, 1000);
    expect(jwt.split('.')).toHaveLength(3);
    const body = await encryptPayload(new TextEncoder().encode('{}'), 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg');
    expect(body.length).toBe(16 + 4 + 1 + 65 + 2 + 1 + 16);
  });
});

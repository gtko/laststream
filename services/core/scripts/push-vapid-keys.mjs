#!/usr/bin/env node
// Génère une paire de clés VAPID pour les notifications Web Push (LAST-1701), en base64url.
// La publique va dans wrangler.jsonc (vars.VAPID_PUBLIC_KEY), la privée en secret : npx wrangler secret put VAPID_PRIVATE_KEY
// Changer de paire invalide tous les abonnements des navigateurs (ils se réabonnent à l'ouverture suivante de l'app).
import { webcrypto as crypto } from 'node:crypto';

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const publicKey = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${d}`);

#!/usr/bin/env node
/**
 * Régénère les listes publiques utilisées par la page des clés bêta (LAST-1745), dans src/beta/blocklists.generated.ts :
 *   - domaines d'adresses jetables : disposable-email-domains (domaine public, CC0) ;
 *   - réseaux d'hébergeurs, de centres de données et de VPN : numéros d'AS de X4BNet/lists_vpn (input/datacenter/ASN.txt),
 *     sans les lignes « - » (AS retirés de la liste par ses mainteneurs).
 * Seuls les noms de domaine et les numéros d'AS sont repris. Usage : node scripts/beta-blocklists.mjs
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DISPOSABLE = 'https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf';
const ASN = 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/input/datacenter/ASN.txt';

async function text(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} : HTTP ${res.status}`);
  return res.text();
}

const domains = [...new Set((await text(DISPOSABLE)).split('\n').map((l) => l.trim().toLowerCase()).filter((l) => /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(l)))].sort();
const asns = [
  ...new Set(
    (await text(ASN))
      .split('\n')
      .map((l) => /^AS(\d+)\b/.exec(l.trim())?.[1])
      .filter((n) => n !== undefined)
      .map(Number),
  ),
].sort((a, b) => a - b);
if (domains.length < 1000 || asns.length < 200) throw new Error(`listes trop courtes (${domains.length} domaines, ${asns.length} AS)`);

const out = `// Fichier généré par scripts/beta-blocklists.mjs le ${new Date().toISOString().slice(0, 10)} : ne pas modifier à la main.
// Sources : disposable-email-domains (CC0) et X4BNet/lists_vpn (numéros d'AS des hébergeurs et VPN).

/** Domaines d'adresses jetables (${domains.length}), séparés par des sauts de ligne. */
export const DISPOSABLE_DOMAINS = ${JSON.stringify(domains.join('\n'))};

/** Numéros d'AS d'hébergeurs, de centres de données et de VPN (${asns.length}). */
export const HOSTING_ASNS: readonly number[] = ${JSON.stringify(asns)};
`;
const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'beta', 'blocklists.generated.ts');
writeFileSync(target, out);
console.log(`${target} : ${domains.length} domaines, ${asns.length} AS`);

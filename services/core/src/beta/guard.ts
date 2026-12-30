import { isIP } from 'node:net';
import { DISPOSABLE_DOMAINS, HOSTING_ASNS } from './blocklists.generated.js';

let disposable: Set<string> | undefined;
function disposableSet(): Set<string> {
  disposable ??= new Set(DISPOSABLE_DOMAINS.split('\n'));
  return disposable;
}

const ALIAS_RELAYS = [
  'duck.com', 'mozmail.com', 'relay.firefox.com', 'simplelogin.com', 'simplelogin.co', 'simplelogin.fr', 'aleeas.com', 'slmail.me',
  '8alias.com', '8shield.net', 'silomails.com', 'anonaddy.com', 'anonaddy.me', 'addy.io', 'addymail.com', 'passinbox.com',
  'passmail.net', 'passmail.com', 'passfwd.com', '33mail.com', 'privaterelay.appleid.com', 'erine.email', 'spamex.com', 'trashmail.de',
  'mailbox.org.invalid', 'emailn.de', 'tempmail.plus', 'mailpoof.com', 'relay.firefox.net', 'ironvest.com', 'opayq.com', 'blur.com',
];

export function isThrowawayDomain(domain: string): boolean {
  const set = disposableSet();
  const labels = domain.toLowerCase().split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const parent = labels.slice(i).join('.');
    if (set.has(parent) || ALIAS_RELAYS.includes(parent)) return true;
  }
  return false;
}

const DOMAIN_ALIASES: Record<string, string> = {
  'googlemail.com': 'gmail.com',
  'proton.me': 'protonmail.com',
  'protonmail.ch': 'protonmail.com',
  'pm.me': 'protonmail.com',
  'me.com': 'icloud.com',
  'mac.com': 'icloud.com',
};

export function canonicalMailbox(local: string, domain: string): { local: string; domain: string } {
  const d = DOMAIN_ALIASES[domain] ?? domain;
  let l = local;
  const plus = l.indexOf('+');
  if (plus >= 0) l = l.slice(0, plus);
  if (/^yahoo\.|^ymail\.com$|^rocketmail\.com$/.test(d)) {
    const dash = l.indexOf('-');
    if (dash > 0) l = l.slice(0, dash);
  }
  if (d === 'gmail.com') l = l.replaceAll('.', '');
  if (d === 'protonmail.com') l = l.replace(/[._-]/g, '');
  return { local: l, domain: d };
}

const DOH = 'https://cloudflare-dns.com/dns-query';
const DNS_CACHE_MS = 60 * 60 * 1000;
const NET_TIMEOUT_MS = 2500;
const dnsCache = new Map<string, { at: number; verdict: MailDomainVerdict }>();

export type MailDomainVerdict = 'ok' | 'throwaway' | 'no_mail';

async function fetchWithTimeout(fetchImpl: typeof fetch, url: string, init: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), NET_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface DohAnswer {
  Status?: number;
  Answer?: { type?: number; data?: string }[];
}

async function doh(fetchImpl: typeof fetch, name: string, type: 'MX' | 'A'): Promise<DohAnswer | undefined> {
  try {
    const res = await fetchWithTimeout(fetchImpl, `${DOH}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' } });
    if (!res.ok) return undefined;
    const body = (await res.json()) as DohAnswer;
    return typeof body === 'object' && body !== null ? body : undefined;
  } catch {
    return undefined;
  }
}

export async function checkMailDomain(fetchImpl: typeof fetch, domain: string, nowMs = Date.now()): Promise<MailDomainVerdict> {
  const cached = dnsCache.get(domain);
  if (cached !== undefined && nowMs - cached.at < DNS_CACHE_MS) return cached.verdict;
  const mx = await doh(fetchImpl, domain, 'MX');
  if (mx === undefined || typeof mx.Status !== 'number') return 'ok';
  let verdict: MailDomainVerdict = 'ok';
  if (mx.Status === 3) verdict = 'no_mail';
  else if (mx.Status === 0) {
    const hosts = (mx.Answer ?? []).filter((a) => a.type === 15 && typeof a.data === 'string').map((a) => String(a.data).split(/\s+/).pop()?.replace(/\.$/, '').toLowerCase() ?? '');
    if (hosts.length === 0) {
      const a = await doh(fetchImpl, domain, 'A');
      if (a !== undefined && a.Status === 0 && !(a.Answer ?? []).some((r) => r.type === 1)) verdict = 'no_mail';
    } else if (hosts.some((h) => h === '' || h === '.')) verdict = 'no_mail';
    else if (hosts.some((h) => isThrowawayDomain(h))) verdict = 'throwaway';
  } else return 'ok';
  if (dnsCache.size > 5000) dnsCache.clear();
  dnsCache.set(domain, { at: nowMs, verdict });
  return verdict;
}

const HOSTING = new Set(HOSTING_ASNS);
const EXTRA_ASNS = [13335, 36183, 54113, 209242, 39351, 62240, 212238, 136787, 207137, 141039, 147049, 9009, 60068, 202425, 206092, 57169];
for (const n of EXTRA_ASNS) HOSTING.add(n);

const HOSTING_NAME = /\b(vpn|proxy|hosting|host(ed|er)?|vps|data ?cent(er|re)s?|datacamp|colo(cation|crossing)?|dedicated|servers?|cloud|anonymi[sz]|tor exit|m247|ovh|hetzner|digitalocean|linode|vultr|choopa|contabo|scaleway|leaseweb|amazon|aws|google cloud|azure|oracle)\b/i;

export type NetworkVerdict = 'tor' | 'hosting' | undefined;

export interface NetworkInfo {
  ip?: string;
  asn?: number;
  asOrg?: string;
  country?: string;
}

const TOR_LIST = 'https://check.torproject.org/torbulkexitlist';
const TOR_TTL_MS = 60 * 60 * 1000;
let tor: { at: number; ips: Set<string> } | undefined;
let torLoading: Promise<void> | undefined;

async function torExits(fetchImpl: typeof fetch, nowMs: number): Promise<Set<string>> {
  if (tor === undefined || nowMs - tor.at > TOR_TTL_MS) {
    torLoading ??= (async () => {
      try {
        const res = await fetchWithTimeout(fetchImpl, TOR_LIST);
        if (!res.ok) throw new Error(String(res.status));
        const ips = new Set((await res.text()).split('\n').map((l) => l.trim()).filter((l) => isIP(l) !== 0));
        tor = { at: nowMs, ips };
      } catch {
        tor = { at: nowMs - TOR_TTL_MS + 5 * 60 * 1000, ips: tor?.ips ?? new Set() };
      } finally {
        torLoading = undefined;
      }
    })();
    await torLoading;
  }
  return tor?.ips ?? new Set();
}

export async function checkNetwork(fetchImpl: typeof fetch, net: NetworkInfo, nowMs = Date.now()): Promise<NetworkVerdict> {
  if (net.country === 'T1') return 'tor';
  if (net.ip !== undefined && (await torExits(fetchImpl, nowMs)).has(net.ip)) return 'tor';
  if (net.asn !== undefined && HOSTING.has(net.asn)) return 'hosting';
  if (net.asOrg !== undefined && HOSTING_NAME.test(net.asOrg)) return 'hosting';
  return undefined;
}

export const SIGNAL_TTL_DAYS = { ip: 30, dev: 365, fp: 90 } as const;
type SignalKind = keyof typeof SIGNAL_TTL_DAYS;

export interface BetaSignal {
  kind: SignalKind;
  hash: string;
}

export function ipPrefix(ip: string): string | undefined {
  const v = isIP(ip);
  if (v === 4) return ip;
  if (v !== 6) return undefined;
  const [head = '', tail = ''] = ip.toLowerCase().split('::');
  const h = head === '' ? [] : head.split(':');
  const t = tail === '' ? [] : tail.split(':');
  const groups = ip.includes('::') ? [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  if (groups.some((g) => g.includes('.'))) return ip.toLowerCase();
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
  return Array.from(sig.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

const DEVICE_ID = /^[A-Za-z0-9_-]{16,64}$/;
const FINGERPRINT = /^[a-f0-9]{16,64}$/;

export async function betaSignals(secret: string, input: { net: NetworkInfo; device?: unknown; fp?: unknown }): Promise<BetaSignal[]> {
  const out: BetaSignal[] = [];
  const prefix = input.net.ip === undefined ? undefined : ipPrefix(input.net.ip);
  if (prefix !== undefined) out.push({ kind: 'ip', hash: await hmac(secret, `ip|${prefix}`) });
  if (typeof input.device === 'string' && DEVICE_ID.test(input.device)) out.push({ kind: 'dev', hash: await hmac(secret, `dev|${input.device}`) });
  if (typeof input.fp === 'string' && FINGERPRINT.test(input.fp)) {
    const where = input.net.asn !== undefined ? `as${input.net.asn}` : (prefix ?? '');
    out.push({ kind: 'fp', hash: await hmac(secret, `fp|${input.fp}|${where}`) });
  }
  return out;
}

export function resetGuardCaches(): void {
  tor = undefined;
  torLoading = undefined;
  dnsCache.clear();
}

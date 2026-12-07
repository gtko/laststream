/*
 * AVPlayer (libmedia, LAST-1755) utilisable sur cet appareil ? Test sans charger libmedia, partagé par le choix du moteur, la
 * compatibilité des sources et le lecteur externe sur iPhone.
 */
import { isIOS } from './appDownload';

/** AVPlayer (FFmpeg en WebAssembly) sur le web : coupé. Les liens de débrideur refusent le CORS, et la version web doit rester simple. */
const AV_ON_WEB = false;

/**
 * WebAssembly, Web Audio et workers. Sur iPhone / iPad, il faut en plus le décodage vidéo matériel (WebCodecs, Safari 16.4+) :
 * le HEVC en WebAssembly seul y serait trop lent. Il y remplace alors le lecteur externe, qui perd toute l'interface du lecteur.
 */
export function avUsable(): boolean {
  // Version web simplifiée (choix de gregoire, 2026-12-05) : plus d'AVPlayer, le navigateur lit ce qu'il sait lire.
  if (!AV_ON_WEB) return false;
  try {
    const g = globalThis as unknown as Record<string, unknown>;
    if (typeof WebAssembly !== 'object' || typeof g.AudioContext !== 'function' || typeof g.Worker !== 'function') return false;
    return !isIOS() || typeof g.VideoDecoder === 'function';
  } catch (_) {
    return false;
  }
}

/**
 * AVPlayer lit le fichier par `fetch()`, donc sous la règle CORS, alors que `<video>` n'y est pas soumis. Beaucoup de liens de
 * débrideur (mylumio.tv → *.debrid.it) ne renvoient aucun en-tête CORS : AVPlayer échouait alors sur toutes les sources
 * (« Failed to fetch »). Une requête partielle de 2 octets dit si la page peut lire l'adresse.
 * `false` seulement quand le navigateur refuse la lecture (CORS ou réseau) ; un délai dépassé ou une erreur HTTP restent `true`
 * (AVPlayer garde sa chance, le repli habituel prend le relais).
 */
export async function corsReadable(url: string, opts: { signal?: AbortSignal; timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<boolean> {
  if (typeof url !== 'string' || !/^https?:/i.test(url)) return true;
  let target: URL;
  try { target = new URL(url, globalThis.location ? globalThis.location.href : undefined); } catch (_) { return true; }
  if (globalThis.location && target.origin === globalThis.location.origin) return true;
  const known = corsMemo.get(url);
  if (known !== undefined) return known;
  const doFetch = opts.fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') return true;
  const ctl = new AbortController();
  const onAbort = (): void => ctl.abort();
  if (opts.signal) { if (opts.signal.aborted) return true; opts.signal.addEventListener('abort', onAbort, { once: true }); }
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, opts.timeoutMs ?? 5000);
  try {
    const r = await doFetch(url, { headers: { Range: 'bytes=0-1' }, signal: ctl.signal });
    try { await r.body?.cancel(); } catch (_) { /* ignoré */ }
    corsMemo.set(url, true);
    return true;
  } catch (_) {
    if (timedOut || ctl.signal.aborted) return true;
    corsMemo.set(url, false);
    return false;
  } finally {
    clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
  }
}

const corsMemo = new Map<string, boolean>();

/** Tests : oublie les réponses mémorisées. */
export function resetCorsMemo(): void { corsMemo.clear(); }

/** Erreur d'AVPlayer due à une lecture refusée par le navigateur (CORS, réseau) : `<video>` peut encore lire cette source. */
export function isFetchRefusal(err: unknown): boolean {
  const msg = String((err && (err as Error).message) || err || '');
  return /failed to fetch|networkerror|load failed|cors/i.test(msg);
}

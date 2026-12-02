/*
 * « C'est quoi cette musique ? » (LAST-1722) côté appareil : la bande originale du titre (lastAddon, iTunes), ses extraits de
 * 30 s réduits en empreintes une fois par titre, puis le son de la scène lu dans le fichier par plages d'octets (comme les
 * miniatures) et comparé. Rien n'est envoyé : le son de la scène ne quitte pas l'appareil. Chargé au premier usage seulement.
 */
import { ALL_FORMATS, AudioBufferSink, CustomSource, Input } from 'mediabunny';
import { ByteSource } from '../thumbs/bytes';
import { directFetchRange, type FetchFn } from '../thumbs/direct';
import { FingerprintIndex, identify, SAMPLE_RATE, type MatchScore } from './fingerprint';

export interface SoundtrackTrack {
  trackId: string;
  title: string;
  artist: string;
  url: string | null;
  preview: string | null;
  album: number;
  number: number;
  seconds: number | null;
}

interface SoundtrackAlbum { name: string; artist: string; url: string | null; artwork: string | null; year: number | null }

interface Soundtrack { albums: SoundtrackAlbum[]; tracks: SoundtrackTrack[] }

/**
 * Accès à lastAddon, fournis par la session : ce module n'importe rien de l'app (sinon le découpage des modules du démarrage
 * change et le budget de démarrage grossit).
 */
export interface MusicLt {
  soundtrack(path: string, params: Record<string, string>): Promise<Soundtrack>;
  previewUrl(url: string): string;
}

/** Le titre lu, tel que lastAddon le cherche. */
export interface MusicTitle {
  type: 'movie' | 'tv';
  id: number | string;
  season?: number;
  episode?: number;
  name: string;
  original?: string;
  year?: string | number;
  country: string;
}

/** Son de la scène lu : ~12 s avant la pause, 2 s après. */
const BEFORE = 12;
const AFTER = 2;
/** Extraits téléchargés en même temps. */
const PARALLEL = 4;

/** Bande originale et index d'empreintes d'un titre, gardés le temps de la session de l'app. */
interface Prepared { soundtrack: Soundtrack; index: FingerprintIndex; ids: number[]; ready: Promise<void> }
const prepared = new Map<string, Prepared>();

const titleKey = (t: MusicTitle) => `${t.type}:${t.id}:${t.type === 'tv' ? `${t.season ?? 0}:${t.episode ?? 0}` : ''}:${t.country}`;

function soundtrackOf(lt: MusicLt, t: MusicTitle): Promise<Soundtrack> {
  return lt.soundtrack(`music/${t.type}/${t.id}`, {
    q: t.name, oq: t.original || '', y: t.year ? String(t.year) : '', country: t.country,
    ...(t.type === 'tv' ? { s: String(t.season ?? 0), e: String(t.episode ?? 0) } : {}),
  });
}

/** Son mono à 8 kHz à partir d'un AudioBuffer (mélange des canaux et rééchantillonnage par le navigateur). */
async function toMono(buffer: AudioBuffer): Promise<Float32Array> {
  const length = Math.max(1, Math.ceil(buffer.duration * SAMPLE_RATE));
  const ctx = new OfflineAudioContext(1, length, SAMPLE_RATE);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  src.start();
  const out = await ctx.startRendering();
  return out.getChannelData(0).slice();
}

/** Extrait iTunes relayé par lastAddon, décodé en mono 8 kHz. */
async function previewPcm(lt: MusicLt, url: string, signal?: AbortSignal): Promise<Float32Array> {
  const res = await fetch(lt.previewUrl(url), { signal });
  if (!res.ok) throw new Error('preview_' + res.status);
  return decodeAudio(await res.arrayBuffer());
}

/** Fichier audio entier (AAC, MP3…) décodé par le navigateur, en mono 8 kHz. */
async function decodeAudio(bytes: ArrayBuffer): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  return toMono(await ctx.decodeAudioData(bytes));
}

/**
 * Bande originale du titre et empreintes de ses extraits : demandée une fois par titre, puis gardée. `onTrack` suit l'avancement
 * (morceaux prêts sur le total) ; l'index se remplit au fil des extraits.
 */
function prepare(lt: MusicLt, t: MusicTitle, onTrack?: (done: number, total: number) => void): Promise<Prepared> {
  const key = titleKey(t);
  const known = prepared.get(key);
  if (known) return Promise.resolve(known);
  return soundtrackOf(lt, t).then((soundtrack) => {
    const again = prepared.get(key);
    if (again) return again;
    const index = new FingerprintIndex();
    const ids: number[] = [];
    const queue = soundtrack.tracks.map((track, i) => ({ track, i })).filter((x) => x.track.preview);
    let done = 0;
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          const pcm = await previewPcm(lt, job.track.preview as string);
          ids[index.add(pcm)] = job.i;
        } catch { /* extrait illisible : morceau ignoré */ }
        done++;
        onTrack?.(done, done + queue.length);
      }
    };
    const ready = Promise.all(Array.from({ length: PARALLEL }, worker)).then(() => undefined);
    const p: Prepared = { soundtrack, index, ids, ready };
    prepared.set(key, p);
    ready.catch(() => prepared.delete(key));
    return p;
  });
}

/** Source lue par le moteur, à lire par plages (hébergeur débridé : navigateur puis pont natif, fourni par l'appelant). */
export interface SceneSource { url: string; fetchFn: FetchFn }

/** Son de la scène autour de `at` (s), lu dans le fichier et décodé en mono 8 kHz. */
async function scenePcm(source: SceneSource, at: number, signal?: AbortSignal): Promise<Float32Array> {
  const bytes = new ByteSource(directFetchRange(source.url, source.fetchFn));
  await bytes.open(signal);
  const size = bytes.size;
  if (size === null) throw new Error('size_unknown');
  const input = new Input({
    source: new CustomSource({ getSize: () => size, read: (start, end) => bytes.read(start, end - start, signal), prefetchProfile: 'network' }),
    formats: ALL_FORMATS,
  });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('no_audio');
    if (track.codec === 'ac3' || track.codec === 'eac3') {
      const { loadAc3Decoder } = await import('../relay/player/ac3');
      await loadAc3Decoder();
    }
    if (!(await track.canDecode())) throw new Error('codec');
    const from = Math.max(0, at - BEFORE);
    const parts: Float32Array[] = [];
    for await (const wrapped of new AudioBufferSink(track).buffers(from, at + AFTER)) {
      signal?.throwIfAborted();
      parts.push(await toMono(wrapped.buffer));
    }
    const total = parts.reduce((n, p) => n + p.length, 0);
    const out = new Float32Array(total);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  } finally {
    input.dispose();
  }
}

export interface SceneResult {
  soundtrack: Soundtrack;
  /** Morceau reconnu (index dans soundtrack.tracks), avec la position de la scène dans son extrait. */
  found: { track: number; score: MatchScore } | null;
  /** Pourquoi on n'a pas pu écouter la scène ('' si elle a été écoutée). */
  listenError: string;
}

/** Écoute la scène et la compare aux extraits de la bande originale du titre. */
export async function recognize(lt: MusicLt, t: MusicTitle, source: SceneSource | null, at: number, onTrack?: (done: number, total: number) => void, signal?: AbortSignal): Promise<SceneResult> {
  const [p, scene] = await Promise.all([
    prepare(lt, t, onTrack),
    source ? scenePcm(source, at, signal).then((pcm) => ({ pcm, error: '' }), (e: unknown) => ({ pcm: null, error: e instanceof Error ? e.message : 'unknown' })) : Promise.resolve({ pcm: null, error: 'no_source' }),
  ]);
  await p.ready;
  if (!scene.pcm || scene.pcm.length < SAMPLE_RATE * 3) return { soundtrack: p.soundtrack, found: null, listenError: scene.error || 'too_short' };
  const v = p.index.size ? identify(p.index, scene.pcm) : null;
  const track = v ? p.ids[v.id] : undefined;
  return { soundtrack: p.soundtrack, found: v && track !== undefined ? { track, score: v } : null, listenError: '' };
}

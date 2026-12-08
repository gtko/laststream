/* Clip à partager (LAST-1725) : règles pures, sans DOM ni mediabunny. Plage de 15 s au plus, fenêtre de choix autour de la
 * position, taille de sortie, nom du fichier, découpe des sous-titres en lignes. Testé dans tests/clipPlan.test.ts. */

/** Durée maximale d'un clip, en secondes (poids du fichier, temps d'encodage sur l'appareil). */
export const CLIP_MAX = 15;
/** Durée minimale : en dessous, ce n'est plus un clip. */
export const CLIP_MIN = 2;
/** Fenêtre de la frise de choix : 40 s avant la position, 20 s après. */
const WINDOW_BEFORE = 40;
const WINDOW_AFTER = 20;

export type ClipFormat = 'mp4' | 'gif';

export interface Range { start: number; end: number }

const round1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * Plage proposée à l'ouverture : les 12 s qui précèdent la position et les 3 s qui suivent (on partage surtout ce qu'on
 * vient de voir), bornée au titre. Durée inconnue (0) : rien n'est borné à droite.
 */
export function defaultRange(pos: number, duration: number): Range {
  const p = Math.max(0, pos);
  const max = duration > 0 ? duration : Infinity;
  let end = Math.min(max, p + 3);
  let start = Math.max(0, end - CLIP_MAX);
  if (end - start < CLIP_MAX) end = Math.min(max, start + CLIP_MAX);
  if (end - start < CLIP_MIN) start = Math.max(0, end - CLIP_MIN);
  return { start: round1(start), end: round1(end) };
}

/**
 * Déplace un bord (`moved`) en gardant une plage de CLIP_MIN à CLIP_MAX secondes dans [0, duration] : l'autre bord suit
 * quand la plage sortirait de ces limites.
 */
export function clampRange(start: number, end: number, duration: number, moved: 'start' | 'end'): Range {
  const max = duration > 0 ? duration : Infinity;
  let s = Math.min(Math.max(0, start), Math.max(0, max - CLIP_MIN));
  let e = Math.max(Math.min(max, end), Math.min(max, CLIP_MIN));
  if (moved === 'start') {
    if (e - s < CLIP_MIN) e = Math.min(max, s + CLIP_MIN);
    if (e - s > CLIP_MAX) e = s + CLIP_MAX;
  } else {
    if (e - s < CLIP_MIN) s = Math.max(0, e - CLIP_MIN);
    if (e - s > CLIP_MAX) s = e - CLIP_MAX;
  }
  return { start: round1(s), end: round1(e) };
}

/** Fenêtre de la frise autour de la position, bornée au titre (largeur fixe tant que le titre est assez long). */
export function windowAround(pos: number, duration: number): Range {
  const width = WINDOW_BEFORE + WINDOW_AFTER;
  const max = duration > 0 ? duration : pos + WINDOW_AFTER;
  let start = Math.max(0, pos - WINDOW_BEFORE);
  let end = Math.min(max, start + width);
  start = Math.max(0, end - width);
  if (end <= start) end = start + CLIP_MAX;
  return { start: Math.floor(start), end: Math.ceil(end) };
}

/**
 * Taille de sortie : la hauteur ne dépasse pas `maxHeight` (720 pour la vidéo, 270 pour le GIF), jamais d'agrandissement,
 * côtés pairs (H.264 l'exige).
 */
export function outputSize(width: number, height: number, maxHeight: number): { width: number; height: number } {
  const w = width > 0 ? width : 1280;
  const h = height > 0 ? height : 720;
  const scale = Math.min(1, maxHeight / h);
  const even = (v: number) => Math.max(2, Math.round((v * scale) / 2) * 2);
  return { width: even(w), height: even(h) };
}

/** Images par seconde du GIF (assez fluide, poids raisonnable). */
const GIF_FPS = 10;
/** Hauteur maximale du GIF et de la vidéo. */
export const GIF_HEIGHT = 270;
export const VIDEO_HEIGHT = 720;

/** Instants (secondes du titre) des images du GIF. */
export function gifTimes(range: Range, fps = GIF_FPS): number[] {
  const n = Math.max(1, Math.round((range.end - range.start) * fps));
  return Array.from({ length: n }, (_, i) => range.start + i / fps);
}

/** « 1:02:03 » / « 41:12 » */
export function timeLabel(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** Durée affichée : « 12,5 s » / « 15 s ». */
export function lengthLabel(sec: number, locale = 'fr'): string {
  const v = round1(Math.max(0, sec));
  return (Number.isInteger(v) ? String(v) : v.toLocaleString(locale, { maximumFractionDigits: 1 })) + ' s';
}

/** Nom du fichier : titre simplifié (lettres, chiffres, tirets) + épisode + position. */
export function clipFileName(title: string, start: number, format: ClipFormat, ep?: { season?: number | null; episode?: number | null }): string {
  const base = (title || 'clip')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 48) || 'clip';
  const epPart = ep && ep.season != null && ep.episode != null ? `-s${String(ep.season).padStart(2, '0')}e${String(ep.episode).padStart(2, '0')}` : '';
  const t = Math.max(0, Math.floor(start));
  const h = Math.floor(t / 3600);
  const two = (v: number) => String(v).padStart(2, '0');
  const at = (h ? `${h}h${two(Math.floor((t % 3600) / 60))}m` : `${Math.floor(t / 60)}m`) + `${two(t % 60)}s`;
  return `${base}${epPart}-${at}.${format}`;
}

/** Texte d'une cue en clair : balises (<i>, {\an8}, <font>…) retirées, lignes vides ôtées. */
export function plainCue(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

/**
 * Découpe un sous-titre en lignes qui tiennent dans `maxWidth` (mesure fournie par l'appelant : canvas en vrai, longueur
 * en test). Les retours à la ligne d'origine sont gardés ; 3 lignes au plus (la dernière finit par « … » si besoin).
 */
export function wrapLines(text: string, maxWidth: number, measure: (s: string) => number, maxLines = 3): string[] {
  const out: string[] = [];
  for (const para of plainCue(text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const next = line ? line + ' ' + word : word;
      if (!line || measure(next) <= maxWidth) line = next;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
  }
  if (out.length <= maxLines) return out;
  const kept = out.slice(0, maxLines - 1);
  const last = out[maxLines - 1] ?? '';
  return [...kept, last.replace(/\s*\S*$/, '') + '…'];
}

/** Codes de langue à deux lettres → codes ISO 639-2 des pistes (MKV, MP4). */
const LANG3: Record<string, string[]> = {
  fr: ['fre', 'fra'], en: ['eng'], es: ['spa'], de: ['ger', 'deu'], it: ['ita'], pt: ['por'], ja: ['jpn'], ko: ['kor'],
  zh: ['chi', 'zho'], ru: ['rus'], nl: ['dut', 'nld'], ar: ['ara'], pl: ['pol'], tr: ['tur'], sv: ['swe'], hi: ['hin'],
};

/** Index de la piste audio à garder : celle de la langue écoutée, sinon la première. */
export function pickAudioIndex(languages: readonly string[], lang: string | null | undefined): number {
  const l = (lang || '').toLowerCase().slice(0, 2);
  if (!l || !languages.length) return 0;
  const want = new Set([l, ...(LANG3[l] ?? [])]);
  const i = languages.findIndex((x) => want.has((x || '').toLowerCase()) || want.has((x || '').toLowerCase().slice(0, 2)));
  return i >= 0 ? i : 0;
}

/** Raison d'échec de l'encodage → message affiché. */
export type ClipErrorCode = 'no_source' | 'no_webcodecs' | 'source_unreadable' | 'blocked' | 'codec' | 'canceled' | 'failed';

export function clipErrorCode(err: unknown): ClipErrorCode {
  const msg = String((err && typeof err === 'object' && 'message' in err ? (err as { message: unknown }).message : err) ?? '');
  if (/cancel|abort/i.test(msg) || (err && typeof err === 'object' && 'name' in err && /Abort|Cancel/.test(String((err as { name: unknown }).name)))) return 'canceled';
  if (/^clip_(no_source|no_webcodecs|source_unreadable|blocked|codec)$/.test(msg)) return msg.slice(5) as ClipErrorCode;
  if (/range_|mediabunny_size_unknown|range_auth|Failed to fetch|NetworkError|unsupported/i.test(msg)) return 'source_unreadable';
  return 'failed';
}

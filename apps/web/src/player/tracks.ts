import type { Probe, ProbeStream } from './server';
import { t as tx } from '../i18n';

const LANG_ALIASES: Record<string, string> = {
  fre: 'fr', fra: 'fr', french: 'fr', francais: 'fr', 'français': 'fr',
  eng: 'en', english: 'en', ger: 'de', deu: 'de', german: 'de', spa: 'es', spanish: 'es', ita: 'it', italian: 'it',
  por: 'pt', portuguese: 'pt', jpn: 'ja', japanese: 'ja', kor: 'ko', korean: 'ko', chi: 'zh', zho: 'zh', chinese: 'zh',
  rus: 'ru', russian: 'ru', ara: 'ar', arabic: 'ar', dut: 'nl', nld: 'nl', dutch: 'nl', pol: 'pl', tur: 'tr', swe: 'sv', und: '', unknown: '', mul: '', zxx: '', mis: '', qaa: '',
  vf: 'fr', vff: 'fr', vfq: 'fr', vfi: 'fr', truefrench: 'fr', vostfr: 'fr', jp: 'ja', jap: 'ja', cze: 'cs', ces: 'cs', por_br: 'pt',
};

const LANG_NAMES: Record<string, string> = {
  fr: tx('Français'), en: tx('Anglais'), de: tx('Allemand'), es: tx('Espagnol'), it: tx('Italien'), pt: tx('Portugais'), ja: tx('Japonais'), ko: tx('Coréen'),
  zh: tx('Chinois'), ru: tx('Russe'), ar: tx('Arabe'), nl: tx('Néerlandais'), pl: tx('Polonais'), tr: tx('Turc'), sv: tx('Suédois'),
};

export function normalizeLang(raw: string | undefined | null): string {
  const t = (raw ?? '').trim().toLowerCase();
  if (!t) return '';
  const direct = LANG_ALIASES[t];
  if (direct !== undefined) return direct;
  const [base = ''] = t.split(/[-_]/);
  const alias = LANG_ALIASES[base];
  if (alias !== undefined) return alias;
  return /^[a-z]{2}$/.test(base) ? base : base.length === 3 ? '' : base;
}

const stripAccents = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const TITLE_LANGS: Array<[RegExp, string]> = [
  [/\b(vff|vfq|vfi|vf|vostfr|truefrench|french|francais|fre|fra)\b/, 'fr'],
  [/\b(english|anglais|eng|vo)\b/, 'en'],
  [/\b(japanese|japonais|jpn|jap)\b/, 'ja'],
  [/\b(spanish|espagnol|espanol|castellano|spa)\b/, 'es'],
  [/\b(german|allemand|deutsch|ger|deu)\b/, 'de'],
  [/\b(italian|italien|italiano|ita)\b/, 'it'],
];

export function langFromTitle(title: string | undefined | null): string {
  const t = stripAccents(title ?? '');
  for (const [re, code] of TITLE_LANGS) if (re.test(t)) return code;
  return '';
}

export function trackLang(lang: string | undefined | null, title?: string | null): string {
  return normalizeLang(lang) || langFromTitle(title);
}

export function langName(code: string): string {
  const c = normalizeLang(code);
  return LANG_NAMES[c] ?? (c ? c.toUpperCase() : tx('Inconnue'));
}

const CODEC_LABEL: Record<string, string> = {
  aac: 'AAC', ac3: tx('Dolby Digital'), eac3: tx('Dolby Digital+'), truehd: 'TrueHD', dts: 'DTS', 'dts-hd': 'DTS-HD', mp3: 'MP3', opus: 'Opus', vorbis: tx('Vorbis'), flac: 'FLAC',
  subrip: 'SRT', srt: 'SRT', ass: 'ASS', ssa: 'SSA', webvtt: 'WebVTT', mov_text: tx('Texte'), hdmv_pgs_subtitle: 'PGS', dvd_subtitle: 'VobSub', dvb_subtitle: 'DVB',
};

export function codecLabel(codec: string | undefined): string {
  const c = (codec ?? '').toLowerCase();
  return CODEC_LABEL[c] ?? (c ? c.toUpperCase() : '');
}

function channelsLabel(n: number | undefined): string {
  if (!n || n <= 0) return '';
  return ({ 1: tx('Mono'), 2: tx('Stéréo'), 6: '5.1', 7: '6.1', 8: '7.1' } as Record<number, string>)[n] ?? tx('{n} canaux', { n });
}

export interface AudioTrack {
  id: string;
  title?: string;
  lang: string;
  label: string;
  codec: string;
  channels: number;
  selected: boolean;
}

export interface SubtitleTrack {
  id: string;
  title?: string;
  lang: string;
  label: string;
  codec: string;
  forced: boolean;
  origin: 'embedded' | 'external';
  renderable: boolean;
  url?: string;
  source?: string;
  release?: string;
  hashMatch?: boolean;
  downloads?: number;
  rating?: number;
  engineId?: string | number;
  selected: boolean;
}

export function audioTrackLabel(t: { lang: string; title?: string; codec?: string; channels?: number }): string {
  const ln = t.lang ? langName(t.lang) : '';
  const title = (t.title ?? '').trim();
  const base = title && ln ? (stripAccents(title).includes(stripAccents(ln)) ? title : ln + ' (' + title + ')') : ln || title || tx('Piste audio');
  const tech = [codecLabel(t.codec), channelsLabel(t.channels)].filter(Boolean).join(' ');
  return tech ? base + ' · ' + tech : base;
}

export const IMAGE_SUBS: ReadonlySet<string> = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'pgssub', 'dvdsub']);

export interface ProbeTracks {
  audio: AudioTrack[];
  subtitles: SubtitleTrack[];
  videoCodec: string;
  durationSec: number | null;
  startTime: number;
  fps: number | null;
  width: number | null;
  height: number | null;
}

export function parseProbe(probe: Probe | null): ProbeTracks {
  const empty: ProbeTracks = { audio: [], subtitles: [], videoCodec: '', durationSec: null, startTime: 0, fps: null, width: null, height: null };
  if (!probe) return empty;
  const video = probe.streams.find((s) => s.track === 'video');
  const audio = probe.streams.filter((s) => s.track === 'audio').map((s: ProbeStream, i) => {
    const lang = trackLang(s.lang ?? s.language, s.title ?? s.label);
    return { id: 'a' + (s.id ?? i), title: s.title ?? s.label ?? '', lang, codec: (s.codec ?? '').toLowerCase(), channels: s.channels ?? 0, selected: false, label: audioTrackLabel({ lang, title: s.title ?? s.label, codec: s.codec, channels: s.channels }) };
  });
  const subtitles = probe.streams.filter((s) => s.track === 'subtitle').map((s: ProbeStream, i): SubtitleTrack => {
    const lang = trackLang(s.lang ?? s.language, s.title ?? s.label);
    const codec = (s.codec ?? '').toLowerCase();
    const forced = s.forced === true || /forc/i.test(s.title ?? s.label ?? '');
    return {
      id: 's' + (s.id ?? i), title: s.title ?? s.label ?? '', lang, codec, forced, origin: 'embedded', renderable: !IMAGE_SUBS.has(codec), engineId: s.id ?? i, selected: false,
      label: (lang ? langName(lang) : s.title || tx('Sous-titres')) + (forced ? ' ' + tx('(forcés)') : '') + (codec ? ' · ' + codecLabel(codec) : ''),
    };
  });
  const d = probe.format?.duration;
  const vStart = (video as { startTime?: number } | undefined)?.startTime;
  const startTime = typeof vStart === 'number' && Number.isFinite(vStart) ? Math.max(0, vStart) : 0;
  const fps = typeof video?.frameRate === 'number' && video.frameRate > 0 ? video.frameRate : null;
  return { audio, subtitles, videoCodec: (video?.codec ?? '').toLowerCase(), durationSec: typeof d === 'number' && d > 0 ? d : null, startTime, fps, width: video?.width ?? null, height: video?.height ?? null };
}

export function pickDefaultAudio(tracks: readonly AudioTrack[], preferred: readonly string[]): number {
  if (!tracks.length) return -1;
  for (const p of preferred) {
    const lang = normalizeLang(p);
    const matches = tracks.map((t, i) => ({ t, i })).filter(({ t }) => t.lang === lang);
    if (matches.length) {
      return matches.sort((a, b) => b.t.channels - a.t.channels || a.i - b.i)[0]?.i ?? -1;
    }
  }
  return 0;
}

export type SubtitleMode = 'auto' | 'always' | 'off';

export function pickDefaultSubtitle(tracks: readonly SubtitleTrack[], preferredLang: string, audioLang: string, mode: SubtitleMode): number {
  const pref = normalizeLang(preferredLang);
  const usable = tracks.map((t, i) => ({ t, i })).filter(({ t }) => t.renderable);
  if (mode === 'off' || !usable.length) return -1;
  const mine = usable.filter(({ t }) => t.lang === pref);
  const audioIsPref = normalizeLang(audioLang) === pref;
  if (mode === 'auto' && audioIsPref) {
    const forced = mine.find(({ t }) => t.forced);
    return forced ? forced.i : -1;
  }
  const full = mine.find(({ t }) => !t.forced);
  return (full ?? mine[0])?.i ?? -1;
}

export function pickRememberedSubtitle(tracks: readonly SubtitleTrack[], code: string): number {
  if (code === 'off') return -1;
  const lang = normalizeLang(code);
  const mine = tracks.map((t, i) => ({ t, i })).filter(({ t }) => t.renderable && t.lang === lang);
  const full = mine.find(({ t }) => !t.forced);
  return (full ?? mine[0])?.i ?? -1;
}

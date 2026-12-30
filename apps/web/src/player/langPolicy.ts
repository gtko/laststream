import { LANG_MAIN, LANG_NONE, LANG_VO, type EffectiveLangPrefs, type LangPrefs } from '../data/langPrefs';
import { langName, normalizeLang, trackLang, type AudioTrack, type SubtitleTrack } from './tracks';
import { t as tx } from '../i18n';

const strip = (t: string | undefined | null): string => (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function langCode(raw: string | undefined | null, title?: string | null): string {
  return trackLang(raw, title);
}

const isForced = (t: { forced?: boolean; title?: string; label?: string }): boolean => t.forced === true || /\bforc|\bforced\b|\bforces\b/.test(strip(t.title) + ' ' + strip(t.label));
const isSdh = (t: { title?: string; label?: string }): boolean => /\b(sdh|cc|hearing|hoh|malentendant|sourds?)\b/.test(strip(t.title) + ' ' + strip(t.label));
const isFullTitle = (t: { title?: string }): boolean => /\b(full|complet|complets|dialog|dialogue|dialogues)\b/.test(strip(t.title));
const isCommentary = (t: { title?: string }): boolean => /commentar|commentaire|director/.test(strip(t.title));
const isDescriptive = (t: { title?: string }): boolean => /audio.?description|audiodescription|descriptive|\bad\b|malvoyant/.test(strip(t.title));
const looksOriginal = (t: { title?: string }): boolean => /\b(vo|original|version originale|ov)\b/.test(strip(t.title));

export interface TrackContext {
  originalLang?: string;
  unknownAudioLang?: string;
  alwaysSubs?: boolean;
  rememberedAudio?: string;
  rememberedSub?: string;
  canSecondary?: (t: SubtitleTrack) => boolean;
}

export interface TrackPick {
  audioId: string | null;
  subId: string | null;
  secondarySubId: string | null;
  audioLang: string;
  subLang: string;
  secondaryLang: string;
  learnAudioMissing: boolean;
  learnSubMissing: boolean;
  secondaryBlocked: boolean;
}

function wantedLang(pref: string, ctx: TrackContext): string {
  if (pref === LANG_VO) return normalizeLang(ctx.originalLang);
  return normalizeLang(pref);
}

const tl = (t: { lang?: string; title?: string }): string => trackLang(t.lang, t.title);

const audioQuality = (t: AudioTrack): number => (isCommentary(t) || isDescriptive(t) ? -1000 : 0) + (t.channels || 0);

function bestAudio(list: readonly AudioTrack[]): AudioTrack | null {
  let best: AudioTrack | null = null;
  for (const t of list) if (!best || audioQuality(t) > audioQuality(best)) best = t;
  return best;
}

function audioFor(pref: string, tracks: readonly AudioTrack[], prefs: LangPrefs, ctx: TrackContext): AudioTrack | null {
  if (pref === LANG_NONE || !pref) return null;
  const lang = (t: AudioTrack): string => tl(t) || ctx.unknownAudioLang || '';
  if (pref !== LANG_VO) return bestAudio(tracks.filter((t) => lang(t) === normalizeLang(pref)));
  const orig = wantedLang(LANG_VO, ctx);
  if (orig) {
    const m = bestAudio(tracks.filter((t) => lang(t) === orig));
    if (m) return m;
  }
  const byTitle = bestAudio(tracks.filter((t) => looksOriginal(t)));
  if (byTitle) return byTitle;
  const main = normalizeLang(prefs.audio);
  const other = tracks.filter((t) => lang(t) !== main && !isCommentary(t) && !isDescriptive(t));
  return other[0] ?? null;
}

function subRank(t: SubtitleTrack, wantForced: boolean): number {
  if (!t.renderable) return 99;
  const forced = isForced(t);
  if (wantForced) return forced ? (isSdh(t) ? 1 : 0) : 99;
  if (forced && !isFullTitle(t)) return 90;
  const sdh = isSdh(t);
  const origin = t.origin === 'external' ? 1 : 0;
  return (sdh ? 20 : 0) + origin * 10 + (isFullTitle(t) ? 0 : 1);
}

function bestSub(tracks: readonly SubtitleTrack[], lang: string, wantForced: boolean, exclude: ReadonlySet<string>, ok?: (t: SubtitleTrack) => boolean): SubtitleTrack | null {
  const code = normalizeLang(lang);
  if (!code) return null;
  let best: SubtitleTrack | null = null;
  let bestRank = 99;
  for (const t of tracks) {
    if (exclude.has(t.id) || tl(t) !== code || (ok && !ok(t))) continue;
    const r = subRank(t, wantForced);
    if (r < bestRank) { best = t; bestRank = r; }
  }
  return best;
}

const mainOf = (prefs: LangPrefs): string => normalizeLang(prefs.audio) || 'fr';

const learnOn = (prefs: LangPrefs): boolean => {
  const learned = normalizeLang(prefs.learnLang);
  return prefs.learn && !!learned && learned !== mainOf(prefs);
};

function secondaryOf(subTracks: readonly SubtitleTrack[], prefs: LangPrefs, first: SubtitleTrack | null, canSecondary?: (t: SubtitleTrack) => boolean): { track: SubtitleTrack | null; blocked: boolean } {
  const main = mainOf(prefs);
  if (!first || !learnOn(prefs) || tl(first) === main) return { track: null, blocked: false };
  const exclude = new Set([first.id]);
  const track = bestSub(subTracks, main, false, exclude, canSecondary);
  return { track, blocked: !track && bestSub(subTracks, main, false, exclude) !== null };
}

export function pickTracks(audioTracks: readonly AudioTrack[], subTracks: readonly SubtitleTrack[], prefs: EffectiveLangPrefs, ctx: TrackContext = {}): TrackPick {
  const main = mainOf(prefs);
  const learn = learnOn(prefs);
  const learned = normalizeLang(prefs.learnLang);
  const order = learn ? [prefs.learnLang, prefs.audio2, prefs.audio] : [prefs.audio, prefs.audio2];
  let audio: AudioTrack | null = ctx.rememberedAudio ? audioFor(ctx.rememberedAudio, audioTracks, prefs, ctx) : null;
  for (const pref of audio ? [] : order) {
    audio = audioFor(pref, audioTracks, prefs, ctx);
    if (audio) break;
  }
  if (!audio && audioTracks.length) audio = audioTracks.find((t) => t.selected && !isCommentary(t) && !isDescriptive(t)) ?? bestAudio(audioTracks);
  const audioLang = audio ? tl(audio) || ctx.unknownAudioLang || '' : '';

  const none = new Set<string>();
  const out: TrackPick = {
    audioId: audio ? audio.id : null, subId: null, secondarySubId: null, audioLang, subLang: '', secondaryLang: '',
    learnAudioMissing: learn && audioFor(prefs.learnLang, audioTracks, prefs, ctx) === null,
    learnSubMissing: learn && bestSub(subTracks, learned, false, none) === null,
    secondaryBlocked: false,
  };
  const take = (t: SubtitleTrack | null, slot: 'sub' | 'secondary'): void => {
    if (!t) return;
    if (slot === 'sub') { out.subId = t.id; out.subLang = tl(t); } else { out.secondarySubId = t.id; out.secondaryLang = tl(t); }
  };
  const takeSecond = (first: SubtitleTrack | null): void => {
    const second = secondaryOf(subTracks, prefs, first, ctx.canSecondary);
    take(second.track, 'secondary');
    out.secondaryBlocked = second.blocked;
  };

  if (ctx.rememberedSub) {
    if (ctx.rememberedSub === 'off') return out;
    const first = bestSub(subTracks, ctx.rememberedSub, false, none);
    take(first, 'sub');
    takeSecond(first);
    return out;
  }

  if (learn) {
    if (!prefs.subsOn) return out;
    const first = bestSub(subTracks, learned, false, none);
    if (first) {
      take(first, 'sub');
      takeSecond(first);
    } else {
      take(bestSub(subTracks, main, false, none), 'sub');
    }
    return out;
  }

  const anime = prefs.native !== undefined;
  const mine = anime ? normalizeLang(prefs.native) || main : main;
  if (prefs.noSubs) return out;
  if (prefs.forcedOnly) {
    take(bestSub(subTracks, mine, true, none), 'sub');
    return out;
  }
  const subLang = prefs.subs === LANG_MAIN ? mine : normalizeLang(prefs.subs) || mine;
  const always = ctx.alwaysSubs || prefs.subsAlways;
  if (audioLang && (audioLang === mine || (anime && audioLang === subLang)) && !always) {
    take(bestSub(subTracks, audioLang, true, none), 'sub');
    return out;
  }
  if (!prefs.subsOn) return out;
  take(bestSub(subTracks, subLang, false, none), 'sub');
  return out;
}

export function autoSubsToast(pick: TrackPick): string {
  if (!pick.subLang) return '';
  const audio = pick.audioLang ? audioName(pick.audioLang) : '';
  const both = pick.secondaryLang ? tx('Sous-titres {subLang} et {secondaryLang} activés', { subLang: subAdj(pick.subLang), secondaryLang: subAdj(pick.secondaryLang) }) : tx('Sous-titres {subLang} activés', { subLang: subAdj(pick.subLang) });
  return both + (audio ? ' ' + tx('(audio : {audio})', { audio }) : '');
}

const ADJ: Record<string, string> = {
  fr: tx('français'), en: 'anglais', ja: 'japonais', es: 'espagnols', de: 'allemands', it: 'italiens', ko: tx('coréens'), pt: 'portugais', zh: 'chinois', ru: 'russes', ar: 'arabes', nl: tx('néerlandais'), pl: 'polonais', tr: 'turcs', sv: tx('suédois'),
};

const subAdj = (code: string): string => ADJ[code] ?? langName(code).toLowerCase();

const audioName = (code: string): string => langName(code).toLowerCase();

export function secondaryFor(subTracks: readonly SubtitleTrack[], prefs: LangPrefs, firstId: string | null, canSecondary?: (t: SubtitleTrack) => boolean): string | null {
  if (firstId === null) return null;
  const first = subTracks.find((t) => t.id === firstId) ?? null;
  return secondaryOf(subTracks, prefs, first, canSecondary).track?.id ?? null;
}

export function secondaryChoices(subTracks: readonly SubtitleTrack[], prefs: LangPrefs, firstId: string | null, canSecondary?: (t: SubtitleTrack) => boolean): SubtitleTrack[] {
  const main = mainOf(prefs);
  const first = subTracks.find((t) => t.id === firstId) ?? null;
  if (!first || !learnOn(prefs) || tl(first) === main) return [];
  return subTracks.filter((t) => t.id !== first.id && tl(t) === main && t.renderable && (!canSecondary || canSecondary(t)));
}

interface LearnNoticeOpts {
  engineKind?: string;
  audioUnknown?: boolean;
  subsOff?: boolean;
}

export function learnNotice(pick: TrackPick, prefs: LangPrefs, opts: LearnNoticeOpts = {}): string {
  const learned = normalizeLang(prefs.learnLang);
  const parts: string[] = [];
  if (pick.learnAudioMissing) parts.push(`${tx('Pas d\'audio')} ${audioName(learned)}` + (pick.audioLang ? ` ${tx(': audio')} ${audioName(pick.audioLang)}` : ''));
  if (pick.learnSubMissing && !opts.subsOff) parts.push(`${tx('Pas de sous-titres')} ${subAdj(learned)}` + (pick.subLang ? ` ${tx(': {subLang} seuls', { subLang: subAdj(pick.subLang) })}` : ''));
  if (pick.secondaryBlocked && !opts.subsOff) {
    parts.push(opts.engineKind === 'native' ? `${tx('Un seul sous-titre sur ce lecteur : {subAdj} seuls', { subAdj: subAdj(pick.subLang || learned) })}` : tx('Second sous-titre indisponible (sous-titres intégrés)'));
  }
  if (opts.audioUnknown) parts.push(tx('Langue audio non modifiable avec cette source'));
  return parts.join(' · ');
}

export const SECONDARY_OFF_MSG = tx('Second sous-titre retiré');
export const SECONDARY_UNSUPPORTED_MSG = tx('Second sous-titre non pris en charge ici');
export const SECONDARY_EMPTY_MSG = tx('Second sous-titre vide ou illisible');
export const SECONDARY_LOAD_FAIL_MSG = tx('Impossible de charger le second sous-titre');

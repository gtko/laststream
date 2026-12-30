import { BANDWIDTH_HEADROOM, devicePenalty, matchesLanguage, pickAutoplay, QUALITY_GROUP_ORDER, type DeviceHardwareCaps, type QualityGroupKey } from '../data/sources';
import type { Lang } from '../data/stream';
import { fileCodecsOf } from '../party/compat';
import { capLabel, capViews, GROUP_HEIGHT } from './resolutionCap';
import type { SourceView } from './info';
import { t } from '../i18n';

export type SortKey = 'recommended' | 'quality' | 'size' | 'bitrate';
export const SORT_LABELS: Record<SortKey, string> = { recommended: t('Recommandé'), quality: t('Qualité'), size: t('Taille'), bitrate: t('Débit') };
export const SORT_KEYS: readonly SortKey[] = ['recommended', 'quality', 'size', 'bitrate'];

export type LangFilter = 'fr' | 'vo' | 'multi';

export interface SourceFilters {
  resolutions: ReadonlySet<QualityGroupKey>;
  langs: ReadonlySet<LangFilter>;
  cachedOnly: boolean;
  hdrOnly: boolean;
  origins: ReadonlySet<string>;
}

export const NO_FILTERS: SourceFilters = { resolutions: new Set(), langs: new Set(), cachedOnly: false, hdrOnly: false, origins: new Set() };

export function filtersActive(f: SourceFilters): boolean {
  return f.resolutions.size > 0 || f.langs.size > 0 || f.cachedOnly || f.hdrOnly || f.origins.size > 0;
}

function matchesLangFilter(v: SourceView, l: LangFilter): boolean {
  const langs = v.info?.languages ?? [];
  if (l === 'multi') return langs.includes('multi') || v.langs.some((b) => /multi/i.test(b.label));
  if (l === 'fr') return v.hasFrench && !v.langs.every((b) => /vostfr/i.test(b.label));
  return langs.includes('original') || langs.includes('en') || v.langs.some((b) => /^(vo|vostfr)$/i.test(b.label)) || (!v.hasFrench && langs.length > 0);
}

export function applyFilters(views: readonly SourceView[], f: SourceFilters): SourceView[] {
  return views.filter((v) => {
    if (f.resolutions.size && !f.resolutions.has(v.group)) return false;
    if (f.langs.size && ![...f.langs].some((l) => matchesLangFilter(v, l))) return false;
    if (f.cachedOnly && v.status !== 'cached') return false;
    if (f.hdrOnly && v.hdr.length === 0) return false;
    if (f.origins.size && !v.origins.some((o) => f.origins.has(o.name))) return false;
    return true;
  });
}

const groupRank = (v: SourceView): number => QUALITY_GROUP_ORDER.indexOf(v.group);

export function sortViews(views: readonly SourceView[], key: SortKey, recommendedIndex: number | null = null): SourceView[] {
  const list = [...views];
  const by = (cmp: (a: SourceView, b: SourceView) => number) => list.sort((a, b) => cmp(a, b) || a.index - b.index);
  switch (key) {
    case 'quality': by((a, b) => groupRank(a) - groupRank(b) || b.score - a.score); break;
    case 'size': by((a, b) => b.sizeBytes - a.sizeBytes); break;
    case 'bitrate': by((a, b) => (b.bitrateKbps ?? -1) - (a.bitrateKbps ?? -1)); break;
    default: by((a, b) => b.score - a.score);
  }
  if (key === 'recommended' && recommendedIndex !== null) {
    const i = list.findIndex((v) => v.index === recommendedIndex);
    if (i > 0) list.unshift(...list.splice(i, 1));
  }
  return list;
}

export interface ViewGroup {
  key: QualityGroupKey;
  views: SourceView[];
}

export function groupViews(views: readonly SourceView[]): ViewGroup[] {
  return QUALITY_GROUP_ORDER.map((key) => ({ key, views: views.filter((v) => v.group === key) })).filter((g) => g.views.length > 0);
}

export function countByGroup(views: readonly SourceView[]): Partial<Record<QualityGroupKey, number>> {
  const out: Partial<Record<QualityGroupKey, number>> = {};
  views.forEach((v) => { out[v.group] = (out[v.group] ?? 0) + 1; });
  return out;
}

export interface Recommendation {
  view: SourceView;
  languageFallback: boolean;
  reason: string;
  atCap?: boolean;
}

const LANG_NAME: Record<string, string> = { original: 'VO', multi: 'multi-audio', fr: 'VF', en: t('VO anglaise'), es: t('VO espagnole'), de: t('VO allemande'), it: t('VO italienne') };
const mbps = (kbps: number): string => String(Math.round(kbps / 1000));

export function recommendationReason(v: SourceView, bwKbps: number | null, preferred: Lang, fallback: false | 'no-vf' | 'vf-too-heavy'): string {
  const lang = LANG_NAME[preferred] ?? preferred.toUpperCase();
  const fit = bwKbps && bwKbps > 0 ? ' ' + t('qui tient dans ta connexion ({bwKbps} Mb/s)', { bwKbps: mbps(bwKbps) }) : '';
  const extras = [v.status === 'cached' ? t('déjà en cache') : ''].filter(Boolean).join(', ');
  const tail = extras ? ', ' + extras : '';
  if (fallback === 'no-vf') return t('Pas de {lang} disponible : meilleure VO', { lang }) + fit + tail;
  if (fallback === 'vf-too-heavy') return t('Les {lang} sont trop lourdes pour ta connexion{v} : meilleure VO', { lang, v: (bwKbps ? ' (' + mbps(bwKbps) + ' Mb/s)' : '') }) + tail;
  return t('Meilleure {lang}', { lang }) + (fit || ' disponible') + tail;
}

export interface RecommendOptions {
  alsoAccept?: readonly Lang[];
  preferDirect?: boolean;
  preferAac?: boolean;
  maxHeight?: number | null;
  hwCaps?: DeviceHardwareCaps | null;
}

const TIER: Record<QualityGroupKey, number> = { '2160p': 3, '1440p': 2.5, '1080p': 2, '720p': 1, SD: 0, other: 0 };

const soundOf = (v: SourceView): string | null => fileCodecsOf(v).audio;
const isDolbySound = (v: SourceView): boolean => { const s = soundOf(v); return s === 'ac3' || s === 'eac3'; };
const isAacOpusSound = (v: SourceView): boolean => { const s = soundOf(v); return s === 'aac' || s === 'opus'; };

function aacInstead(ordered: readonly SourceView[]): SourceView | null {
  const top = ordered[0];
  if (!top || !isDolbySound(top)) return null;
  const floor = Math.max(TIER['720p'], TIER[top.group] - 1);
  return ordered.find((v) => TIER[v.group] >= floor && isAacOpusSound(v)) ?? null;
}

export function webRank(v: SourceView): number {
  return TIER[v.group] - (v.web !== 'convert' ? 0 : v.convert === 'video' ? 3 : 1);
}

export function recommend(views: readonly SourceView[], bwKbps: number | null, preferred: Lang = 'fr', opts: RecommendOptions = {}): Recommendation | null {
  const maxHeight = opts.maxHeight ?? null;
  const playable = balancedPool(views.filter((v) => v.playable), (v) => !!v.info && matchesLanguage(v.info, preferred, opts.alsoAccept));
  if (maxHeight === null) return recommendPool(playable, bwKbps, preferred, opts);
  const langOk = (v: SourceView): boolean => !!v.info && matchesLanguage(v.info, preferred, opts.alsoAccept);
  let capped = capViews(playable, maxHeight);
  if (!capped.pool.some(langOk) && playable.some(langOk)) capped = capViews(playable.filter(langOk), maxHeight);
  const rec = recommendPool(capped.pool, bwKbps, preferred, opts);
  if (!rec) return null;
  const label = capLabel(maxHeight);
  if (capped.above) return { ...rec, reason: t('{reason} · aucune source en {label} ou moins, la plus proche est proposée', { reason: rec.reason, label }) };
  const atCap = GROUP_HEIGHT[rec.view.group] >= maxHeight;
  return { ...rec, ...(atCap ? { atCap } : {}), ...(capped.hidden === 0 ? {} : { reason: t('{reason} · plafond {label}', { reason: rec.reason, label }) }) };
}

export const BALANCED_MAX_KBPS = 25_000;
const DISC_RE = /\bremux\b|\biso\b|\.iso$|\bbdmv\b|\bbd ?(25|50|66|100)\b|complete[ ._-]?(uhd[ ._-]?)?blu-?ray|\bm2ts\b/i;

export function isDiscView(v: Pick<SourceView, 'sourceType' | 'filename' | 'info'>): boolean {
  return DISC_RE.test(v.sourceType) || DISC_RE.test(v.filename) || DISC_RE.test(v.info?.source ?? '') || DISC_RE.test(v.info?.filename ?? '');
}

export function isBalancedView(v: Pick<SourceView, 'sourceType' | 'filename' | 'info' | 'bitrateKbps'>, maxKbps: number = BALANCED_MAX_KBPS): boolean {
  return !isDiscView(v) && (v.bitrateKbps === null || v.bitrateKbps <= maxKbps);
}

export function balancedPool<T extends SourceView>(views: readonly T[], langOk: (v: T) => boolean): T[] {
  const light = views.filter((v) => isBalancedView(v));
  if (!light.length || (!light.some(langOk) && views.some(langOk))) return [...views];
  return light;
}

function playbackNote(view: SourceView): string {
  if (view.web === 'direct') return ' ' + t('· lecture directe');
  if (view.appAudio === 'app') return ' ' + t('· son décodé par l’app');
  if (view.appAudio === 'unsupported') return ' ' + t('· sans son (DTS)');
  if (view.convert === 'video') return ' ' + t('· avec réencodage vidéo');
  return view.web === 'convert' ? ' ' + t('· avec conversion audio') : '';
}

function recommendPool(playable: readonly SourceView[], bwKbps: number | null, preferred: Lang, opts: RecommendOptions): Recommendation | null {
  if (!playable.length) return null;
  const budget = bwKbps === null || !Number.isFinite(bwKbps) ? Infinity : Math.max(0, bwKbps) * BANDWIDTH_HEADROOM;
  const fits = (v: SourceView): boolean => v.bitrateKbps === null || v.bitrateKbps <= budget;
  const langOk = (v: SourceView): boolean => !!v.info && matchesLanguage(v.info, preferred, opts.alsoAccept);
  if (opts.preferDirect) {
    const fits0 = playable.filter((v) => v.info && fits(v));
    const fitting = fits0.some((v) => v.appAudio !== 'unsupported') ? fits0.filter((v) => v.appAudio !== 'unsupported') : fits0;
    if (fitting.length) {
      const webOrder = (a: SourceView, b: SourceView): number =>
        webRank(b) - webRank(a) || (b.web === 'direct' ? 1 : 0) - (a.web === 'direct' ? 1 : 0) || b.score - a.score || a.index - b.index;
      const withLang = fitting.filter(langOk).sort(webOrder);
      const pool = withLang.length ? withLang : [...fitting].sort(webOrder);
      const aac = opts.preferAac ? aacInstead(pool) : null;
      const view = aac ?? pool[0];
      if (!view) return null;
      const fallback = withLang.length ? false : playable.some(langOk) ? 'vf-too-heavy' : 'no-vf';
      const soundNote = aac ? ' ' + t('· son AAC plutôt que Dolby') : '';
      return { view, languageFallback: fallback !== false, reason: recommendationReason(view, bwKbps, preferred, fallback) + playbackNote(view) + soundNote };
    }
  } else {
    const streams = playable.map((v) => v.stream);
    const pick = pickAutoplay(streams, bwKbps, preferred, { alsoAccept: opts.alsoAccept, hwCaps: opts.hwCaps ?? null });
    const view = pick && playable[streams.indexOf(pick.stream)];
    if (pick && view) {
      return { view, languageFallback: pick.languageFallback, reason: recommendationReason(view, bwKbps, preferred, pick.languageFallback ? pick.fallbackReason ?? 'no-vf' : false) };
    }
  }
  const hw = opts.hwCaps ?? null;
  const penaltyOf = (v: SourceView): number => (hw && v.info ? devicePenalty(v.info, hw) : 0);
  const lighter = (a: SourceView, b: SourceView): number =>
    penaltyOf(a) - penaltyOf(b) || (a.bitrateKbps ?? Infinity) - (b.bitrateKbps ?? Infinity) || b.score - a.score;
  const lightest = playable.reduce((best, v) => (lighter(v, best) < 0 ? v : best));
  const usable = budget === Infinity ? 0 : Math.round(budget / 1000);
  return { view: lightest, languageFallback: !lightest.hasFrench, reason: t('Aucune source ne tient dans ta connexion{v} : la moins lourde est proposée', { v: (usable ? ' ' + t('({usable} Mb/s utiles)', { usable }) : '') }) };
}

export function isGoodMatch(rec: Recommendation | null): boolean {
  return !!rec && !rec.languageFallback && rec.view.status === 'cached' && (rec.atCap === true || rec.view.group === '2160p' || rec.view.group === '1440p' || rec.view.group === '1080p');
}

function pendingNames(pending: readonly string[]): string {
  const shown = pending.slice(0, 2).join(', ');
  const more = pending.length - 2;
  return shown + (more > 0 ? ' ' + t('et {more} autre', { more }) + (more > 1 ? 's' : '') : '');
}

export function describePending(pending: readonly string[]): string {
  if (!pending.length) return '';
  return t('Recherche encore sur {pending}…', { pending: pendingNames(pending) });
}

export function describeLaunch(count: number, pending: readonly string[]): string {
  return t('Lancement avec {count} source{v} ({pending} encore en recherche)', { count, v: (count > 1 ? 's' : ''), pending: pendingNames(pending) });
}

export function countOrigins(views: readonly SourceView[]): Array<{ name: string; count: number; logo?: string }> {
  const map = new Map<string, { name: string; count: number; logo?: string }>();
  for (const v of views) {
    for (const o of v.origins) {
      const e = map.get(o.name) ?? { name: o.name, count: 0, logo: o.logo };
      e.count += 1;
      if (!e.logo && o.logo) e.logo = o.logo;
      map.set(o.name, e);
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

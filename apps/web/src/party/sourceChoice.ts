import { matchesLanguage } from '../data/sources';
import type { Lang } from '../data/stream';
import type { Fingerprint } from '../data/socialApi';
import { langName } from '../player/tracks';
import type { SourceView } from '../sources/info';
import { pickByFingerprint } from './fingerprint';
import { t } from '../i18n';

type ChoiceMotif = 'explicit' | 'fingerprint' | 'host' | 'language' | 'languageFallback' | 'none';

interface SourceChoice {
  view: SourceView | null;
  motif: ChoiceMotif;
}

interface SourceChoiceOptions {
  explicit?: SourceView | null;
  fingerprint?: Partial<Fingerprint> | null;
  hostLabel?: string | null;
  roomLanguage: Lang | null;
}

export const LANG_WAIT_MS = 10_000;

const SUPPORTED: readonly Lang[] = ['fr', 'en', 'es', 'de', 'it'];

function sourceLangTag(v: SourceView): string {
  if (v.hasFrench) return 'VF';
  const langs = v.info?.languages ?? [];
  if (langs.includes('multi')) return 'multi';
  const [first] = langs;
  if (langs.includes('original') || !first) return 'VO';
  return 'VO ' + first.toUpperCase();
}

export function sourceLabel(v: SourceView): string {
  return sourceLangTag(v) + ' · ' + (v.quality || v.group);
}

export function sourceLangCode(v: SourceView): string | null {
  const langs = v.info?.languages ?? [];
  if (langs.includes('multi')) return null;
  if (v.hasFrench) return 'fr';
  if (langs.includes('original')) return 'vo';
  const code = (langs[0] ?? '').toLowerCase();
  return /^[a-z]{2,3}$/.test(code) ? code : null;
}

export function partyFallbackNotice(v: SourceView, roomLanguage: Lang | null): string | null {
  return languageChanged(v, roomLanguage) ? t('Source indisponible, essai de la suivante : {v} · hors langue du salon', { v: sourceLabel(v) }) : null;
}

export function roomLangOf(roomLanguage: string | null | undefined, originalLang = ''): Lang | null {
  const code = (roomLanguage ?? '').trim().toLowerCase();
  if (!code) return null;
  if (code === 'vo' || code === 'original') return 'original';
  if (SUPPORTED.includes(code as Lang)) return code as Lang;
  return originalLang.trim().toLowerCase() === code ? 'original' : 'multi';
}

export function roomAudioLang(roomLanguage: string | null | undefined, originalLang = ''): string | undefined {
  const code = (roomLanguage ?? '').trim().toLowerCase();
  if (!code) return undefined;
  if (code === 'vo' || code === 'original') return originalLang.trim().toLowerCase() || undefined;
  return code;
}

export function bestSource(views: readonly SourceView[]): SourceView | null {
  const unsupported = (v: SourceView): number => (v.appAudio === 'unsupported' ? 1 : 0);
  const sorted = views.filter((v) => v.playable).sort((a, b) => unsupported(a) - unsupported(b) || b.score - a.score || a.index - b.index);
  return sorted[0] ?? null;
}

export function chooseSource(views: readonly SourceView[], opts: SourceChoiceOptions): SourceChoice {
  const playable = views.filter((v) => v.playable);
  if (!playable.length) return { view: null, motif: 'none' };
  const wanted = opts.explicit;
  const explicit = wanted ? playable.find((v) => v.index === wanted.index) : undefined;
  if (explicit) return { view: explicit, motif: 'explicit' };
  const byFingerprint = pickByFingerprint(playable, opts.fingerprint);
  if (byFingerprint) return { view: byFingerprint, motif: 'fingerprint' };
  if (opts.hostLabel) {
    const host = bestSource(playable.filter((v) => sourceLabel(v) === opts.hostLabel && !languageChanged(v, opts.roomLanguage)));
    if (host) return { view: host, motif: 'host' };
  }
  const lang = opts.roomLanguage;
  const inLang = lang ? playable.filter((v) => !!v.info && matchesLanguage(v.info, lang)) : playable;
  const best = bestSource(inLang);
  return best ? { view: best, motif: 'language' } : { view: null, motif: 'languageFallback' };
}

export function choiceReason(motif: ChoiceMotif): string {
  return motif === 'fingerprint' || motif === 'host' ? t('Même version que l’hôte du salon') : t('Source dans la langue du salon');
}

export function languageChanged(v: SourceView, roomLanguage: Lang | null): boolean {
  if (!roomLanguage || !v.info) return false;
  return !matchesLanguage(v.info, roomLanguage);
}

export function languageFallbackNotice(v: SourceView, roomLanguage: string): string {
  const code = roomLanguage.trim().toLowerCase();
  const room = code === 'vo' || code === 'original' ? 'VO' : langName(code);
  return t('Pas de source en {room} : lecture en', { room }) + ' ' + sourceLangTag(v);
}

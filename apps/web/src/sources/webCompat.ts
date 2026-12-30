import type { SourceView } from './info';
import { t } from '../i18n';

type WebCompatLevel = 'ok' | 'check' | 'blocked';

export interface WebCompat { level: WebCompatLevel; reason: string }

export interface WebCompatContext {
  web: boolean;
  serverUp: boolean;
  rangeDenied: (url: string | undefined | null) => boolean;
  external?: ((v: SourceView) => boolean) | null;
  av?: boolean;
}

const OK: WebCompat = { level: 'ok', reason: '' };

export function webCompatOf(v: SourceView, ctx: WebCompatContext): WebCompat {
  if (!ctx.web) return OK;
  const c = browserCompat(v, ctx);
  return c.level !== 'ok' && ctx.external?.(v) ? OK : c;
}

function browserCompat(v: SourceView, ctx: WebCompatContext): WebCompat {
  if (ctx.av && !ctx.serverUp && !ctx.rangeDenied(v.stream?.url)) {
    if (v.appAudio === 'unsupported') return { level: 'check', reason: t('Son DTS / TrueHD décodé par l’app : le TrueHD peut rester muet') };
    return OK;
  }
  if (v.badContainer && !ctx.serverUp) return { level: 'blocked', reason: t('Format {badContainer} non pris en charge par ce navigateur', { badContainer: v.badContainer.toUpperCase() }) };
  if (v.convert === 'video' && !ctx.serverUp) {
    return { level: 'blocked', reason: t('Vidéo {v} non prise en charge par ce navigateur', { v: (v.codec || 'inconnue') }) };
  }
  if (v.appAudio === 'unsupported') return { level: 'blocked', reason: t('Son DTS / TrueHD non pris en charge par ce navigateur') };
  if (v.appAudio === 'app') {
    if (ctx.rangeDenied(v.stream?.url)) return { level: 'blocked', reason: t('L’hébergeur de ce fichier empêche le navigateur de lire son son') };
    return { level: 'check', reason: t('Son Dolby décodé par l’app : peut rester muet selon l’hébergeur') };
  }
  return OK;
}

export function failoverCandidates<V extends SourceView>(pool: readonly V[], current: SourceView | null | undefined, ctx: WebCompatContext): V[] {
  const keep: WebCompatLevel[] = current && webCompatOf(current, ctx).level === 'check' ? ['ok', 'check'] : ['ok'];
  return pool.filter((v) => keep.includes(webCompatOf(v, ctx).level));
}

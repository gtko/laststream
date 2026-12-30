import { copySignature, originSummary, sourceKeyOf, type SourceView } from './info';
import { t } from '../i18n';

const SIZE_TOLERANCE = 0.005;
const SIZE_ONLY_MIN_BYTES = 100e6;

export function normalizedFilename(name: string): string {
  const base = String(name ?? '').trim().toLowerCase().replace(/^.*[\\/]/, '');
  return base.replace(/[\s._-]+/g, '.').replace(/\.(mkv|mp4|avi|m4v|ts|m2ts|mov|webm)$/i, '').replace(/^\.+|\.+$/g, '');
}

const hashOf = (v: SourceView): string => (v.stream?.infoHash ?? '').toLowerCase();

function sizesMatch(a: number, b: number): boolean {
  if (!(a > 0) || !(b > 0)) return false;
  return Math.abs(a - b) <= Math.max(a, b) * SIZE_TOLERANCE;
}

export function sameRelease(a: SourceView, b: SourceView): boolean {
  const ha = hashOf(a);
  const hb = hashOf(b);
  if (ha && hb && ha === hb) {
    const fa = a.stream?.fileIdx;
    const fb = b.stream?.fileIdx;
    return fa === undefined || fa === null || fb === undefined || fb === null || fa === fb;
  }
  const na = normalizedFilename(a.filename ?? '');
  const nb = normalizedFilename(b.filename ?? '');
  if (na && nb) {
    if (na !== nb) return false;
    return !(a.sizeBytes > 0 && b.sizeBytes > 0) || sizesMatch(a.sizeBytes, b.sizeBytes);
  }
  if (na || nb) return false;
  return a.sizeBytes >= SIZE_ONLY_MIN_BYTES && a.sizeBytes === b.sizeBytes && a.quality === b.quality && copySignature(a) === copySignature(b);
}

export function providerOf(v: SourceView): string {
  const parts: string[] = [];
  const origin = originSummary(v.origins ?? [], 1);
  if (origin) parts.push(origin);
  const debrid = (v.provider ?? '').trim();
  if (debrid && !parts.some((p) => p.toLowerCase().includes(debrid.toLowerCase()))) parts.push(debrid);
  if (!parts.length && v.viaDevice) parts.push(t('via ton appareil'));
  return parts.join(' · ');
}

const providerKey = (v: SourceView): string => (v.origins?.[0]?.name || v.provider || sourceKeyOf(v)).toLowerCase();

export function sourceDetail(v: SourceView): string {
  const seeders = typeof v.seeders === 'number' && v.seeders >= 0 ? v.seeders + (v.seeders > 1 ? ' seeders' : ' seeder') : '';
  return [v.sourceType, v.codec, (v.hdr ?? []).join(' '), v.audio, v.bitrateLabel, seeders].filter((x) => !!x && x.trim()).join(' · ');
}

export const releaseName = (v: SourceView): string => (v.filename || v.releaseGroup || '').trim();

export interface ReleaseGroup {
  lead: SourceView;
  members: SourceView[];
  others: number;
}

export function groupReleases(views: readonly SourceView[], prefer?: (members: SourceView[]) => SourceView | undefined): ReleaseGroup[] {
  const groups: [SourceView, ...SourceView[]][] = [];
  for (const v of views) {
    const g = groups.find((members) => members.some((m) => sameRelease(m, v)));
    if (g) g.push(v); else groups.push([v]);
  }
  return groups.map((members) => {
    const lead = prefer?.(members) ?? members[0];
    const others = new Set(members.map(providerKey));
    others.delete(providerKey(lead));
    return { lead, members, others: others.size };
  });
}

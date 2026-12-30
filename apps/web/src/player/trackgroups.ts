import { codecLabel, langName, normalizeLang, type AudioTrack, type SubtitleTrack } from './tracks';
import { t as tr } from '../i18n';

const strip = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function variantOf(title: string | undefined | null): string {
  const t = strip(title ?? '');
  const m = /\b(vff|vfq|vfi|vf|truefrench|vo|vostfr)\b/.exec(t);
  return (m?.[1] ?? '').toUpperCase().replace('TRUEFRENCH', 'VF');
}

interface AudioItem {
  track: AudioTrack;
  label: string;
  detail: string;
  badges: string[];
}

export interface AudioGroup {
  lang: string;
  name: string;
  items: AudioItem[];
}

const isCommentary = (t: string): boolean => /commentar|commentaire|director/.test(strip(t));
const isDescriptive = (t: string): boolean => /audio.?description|audiodescription|descriptive|\bad\b|malvoyant/.test(strip(t));

export function channelLayout(n: number): string {
  return ({ 1: '1.0', 2: '2.0', 3: '2.1', 6: '5.1', 7: '6.1', 8: '7.1' } as Record<number, string>)[n] ?? (n > 0 ? String(n) : '');
}

export function audioDetail(t: Pick<AudioTrack, 'codec' | 'channels'>, title = ''): string {
  const atmos = /atmos/i.test(title) ? ' Atmos' : '';
  const codec = t.codec === 'eac3' ? 'E-AC3' : t.codec === 'ac3' ? 'AC3' : codecLabel(t.codec);
  return [codec + atmos, channelLayout(t.channels)].filter(Boolean).join(' ');
}

export function groupAudioTracks(tracks: readonly AudioTrack[], preferred: readonly string[], titles: Readonly<Record<string, string>> = {}, defaultId?: string): AudioGroup[] {
  const prefs = preferred.map(normalizeLang).filter(Boolean);
  const groups = new Map<string, AudioGroup>();
  tracks.forEach((track, i) => {
    const lang = track.lang || '';
    const title = titles[track.id] ?? '';
    const variant = variantOf(title);
    const name = lang ? langName(lang) : tr('Langue inconnue');
    const badges: string[] = [];
    if (track.id === defaultId || (defaultId === undefined && i === 0)) badges.push(tr('Par défaut'));
    if (isCommentary(title)) badges.push(tr('Commentaire'));
    if (isDescriptive(title)) badges.push(tr('Audiodescription'));
    const item: AudioItem = { track, label: variant ? name + ' (' + variant + ')' : name, detail: audioDetail(track, title), badges };
    const g = groups.get(lang) ?? { lang, name, items: [] };
    g.items.push(item);
    groups.set(lang, g);
  });
  const rank = (g: AudioGroup): number => { const k = prefs.indexOf(g.lang); return k < 0 ? 99 : k; };
  return [...groups.values()].map((g, i) => ({ g, i })).sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i).map(({ g }) => g);
}

interface SubtitleItem {
  track: SubtitleTrack;
  label: string;
  chips: string[];
  unsupported: string;
}

interface SubtitleGroup {
  lang: string;
  name: string;
  items: SubtitleItem[];
}

export interface SubtitleSection {
  id: 'embedded' | 'external';
  title: string;
  groups: SubtitleGroup[];
}

const FORMAT: Record<string, string> = { subrip: 'SRT', srt: 'SRT', ass: 'ASS', ssa: 'SSA', webvtt: 'VTT', mov_text: 'TXT', hdmv_pgs_subtitle: 'PGS', dvd_subtitle: 'VobSub', dvb_subtitle: 'DVB' };

export function subtitleLabel(t: SubtitleTrack, title = ''): string {
  const base = t.lang ? langName(t.lang) : title || tr('Sous-titres');
  const sdh = /\b(sdh|cc|hearing|malentendant)/.test(strip(title)) ? ' ' + tr('— SDH/malentendants') : '';
  const forced = t.forced ? ' ' + tr('— forcés') : '';
  return base + forced + sdh;
}

function groupSubs(tracks: readonly SubtitleTrack[], prefs: readonly string[], titles: Readonly<Record<string, string>>): SubtitleGroup[] {
  const groups = new Map<string, SubtitleGroup>();
  for (const track of tracks) {
    const title = titles[track.id] ?? '';
    const chips: string[] = [];
    const fmt = FORMAT[track.codec];
    if (fmt) chips.push(fmt);
    if (track.origin === 'external' && track.source) chips.push(track.source);
    if (track.hashMatch) chips.push(tr('Synchronisé avec ce fichier'));
    if (track.downloads) chips.push(track.downloads >= 1000 ? tr('{v} k téléch.', { v: String(Math.round(track.downloads / 100) / 10).replace('.', ',') }) : tr('{downloads} téléch.', { downloads: track.downloads }));
    if (track.rating) chips.push('★ ' + track.rating.toFixed(1));
    const item: SubtitleItem = { track, label: subtitleLabel(track, title), chips, unsupported: track.renderable ? '' : tr('Image (PGS) : non pris en charge dans le navigateur') };
    const g = groups.get(track.lang) ?? { lang: track.lang, name: track.lang ? langName(track.lang) : tr('Langue inconnue'), items: [] };
    g.items.push(item);
    groups.set(track.lang, g);
  }
  const rank = (g: SubtitleGroup): number => { const k = prefs.indexOf(g.lang); return k < 0 ? 99 : k; };
  return [...groups.values()].map((g, i) => ({ g, i })).sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i).map(({ g }) => g);
}

export function sectionSubtitleTracks(tracks: readonly SubtitleTrack[], preferred: readonly string[], titles: Readonly<Record<string, string>> = {}): SubtitleSection[] {
  const prefs = preferred.map(normalizeLang).filter(Boolean);
  const out: SubtitleSection[] = [];
  const emb = tracks.filter((t) => t.origin === 'embedded');
  const ext = tracks.filter((t) => t.origin === 'external');
  if (emb.length) out.push({ id: 'embedded', title: tr('Intégrés au fichier'), groups: groupSubs(emb, prefs, titles) });
  if (ext.length) out.push({ id: 'external', title: tr('Externes'), groups: groupSubs(ext, prefs, titles) });
  return out;
}

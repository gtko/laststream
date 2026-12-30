import type { Lang } from '../data/stream';
import type { PartyParticipant } from '../data/socialApi';
import { sourceKeyOf, type SourceView } from '../sources/info';
import { groupReleases, providerOf, releaseName, sourceDetail } from '../sources/release';
import { languageChanged, sourceLabel } from './sourceChoice';
import {
  COUNTDOWN_DEFAULT_SEC, type ControlMode, type EventKind, type ReactionMode, type VoteView, type WaitLateMode,
} from './protocol';
import { t as tr } from '../i18n';

export type PrepView = { state: 'ready' | 'searching' | 'buffering'; label: string };

export const CONTROL_OPTIONS: ReadonlyArray<readonly [ControlMode, string]> = [['all', tr('Tout le monde')], ['host', tr('L’hôte')]];
export const WAIT_LATE_OPTIONS: ReadonlyArray<readonly [WaitLateMode, string]> = [['off', tr('Non')], ['10s', tr('10 s max')], ['always', tr('Toujours')]];
export const REACTION_OPTIONS: ReadonlyArray<readonly [ReactionMode, string]> = [['float', tr('Flottantes')], ['discreet', tr('Discrètes')], ['off', tr('Off')]];


export function initialsOf(name: string, guest = false): string {
  const chars = Array.from(String(name ?? '').trim());
  if (chars.length === 0) return '?';
  return chars.slice(0, guest ? 2 : 1).join('').toLocaleUpperCase('fr');
}

function knownQuality(q: unknown): string {
  const t = typeof q === 'string' ? q.trim() : '';
  return /[\p{L}\p{N}]/u.test(t) ? t : '';
}

export type PrepSource = Partial<Pick<PartyParticipant, 'ready' | 'quality' | 'status'>> & { guest?: boolean };

export function prepView(p: PrepSource): PrepView {
  const quality = knownQuality(p.quality);
  if (p.status === 'buffering') return { state: 'buffering', label: tr('Tampon en cours…') };
  if (p.status === 'searching') return { state: 'searching', label: tr('Cherche une source…') };
  if (p.ready === false) return { state: 'searching', label: tr('Pas encore prêt') };
  if (quality) return { state: 'ready', label: tr('Prêt · {quality}', { quality }) };
  return { state: 'ready', label: p.guest ? tr('Prêt · via le lien') : tr('Prêt') };
}

export function qualityLabel(view: { quality?: string | null; hdr?: readonly string[] | null } | null | undefined): string {
  if (!view) return '';
  const q = knownQuality(view.quality);
  const hdr = Array.isArray(view.hdr) && typeof view.hdr[0] === 'string' ? view.hdr[0].trim() : '';
  return [q, hdr].filter(Boolean).join(' ').slice(0, 40);
}

export interface ReadySummary {
  ready: number;
  total: number;
  waiting: string[];
}

export function readySummary(list: readonly (PrepSource & Pick<PartyParticipant, 'username'>)[]): ReadySummary {
  const waiting = list.filter((p) => prepView(p).state !== 'ready').map((p) => p.username);
  return { ready: list.length - waiting.length, total: list.length, waiting };
}

export function readyText(sum: ReadySummary): string {
  if (sum.total > 0 && sum.ready === sum.total) return sum.total === 1 ? tr('Tu es prêt') : tr('Tout le monde est prêt');
  return sum.ready + (sum.ready > 1 ? ' ' + tr('prêts') : ' ' + tr('prêt')) + ' ' + tr('sur {total}', { total: sum.total });
}

export function startWithoutText(waiting: readonly string[]): string {
  if (waiting.length === 0) return '';
  return waiting.length === 1 ? tr('Démarrer sans {v}', { v: waiting[0] }) : tr('Démarrer sans {length} personnes', { length: waiting.length });
}

export const launchText = (sec: number = COUNTDOWN_DEFAULT_SEC): string => tr('Lancer dans {sec} s', { sec });

export function countdownLeft(at: number | null, serverNow: number): number | null {
  if (at === null || !Number.isFinite(at)) return null;
  return Math.max(0, Math.ceil((at - serverNow) / 1000));
}

export function formatTimecode(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? h + ':' + two(m) + ':' + two(r) : m + ':' + two(r);
}

export function formatDelta(sec: number): string {
  const s = Math.round(Math.abs(sec));
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  const r = s % 60;
  return tr('{m} min', { m }) + (r ? ' ' + r + ' s' : '');
}

export function eventText(ev: { kind: EventKind; by: string; pos: number; delta?: number }): string {
  switch (ev.kind) {
    case 'pause': return tr('{by} a mis en pause · {pos}', { by: ev.by, pos: formatTimecode(ev.pos) });
    case 'play': return tr('{by} a relancé la lecture', { by: ev.by });
    case 'seek': {
      const d = typeof ev.delta === 'number' && Number.isFinite(ev.delta) ? ev.delta : 0;
      if (d < 0) return tr('{by} a reculé de {d}', { by: ev.by, d: formatDelta(d) });
      if (d > 0) return tr('{by} a avancé de {d}', { by: ev.by, d: formatDelta(d) });
      return tr('{by} a changé de position · {pos}', { by: ev.by, pos: formatTimecode(ev.pos) });
    }
    case 'join': return tr('{by} a rejoint le salon', { by: ev.by });
    case 'leave': return tr('{by} a quitté le salon', { by: ev.by });
    default: return '';
  }
}

export const isPlaybackEvent = (kind: EventKind): boolean => kind === 'pause' || kind === 'play' || kind === 'seek';

export function syncText(drift: number | null): { ok: boolean; text: string } {
  if (drift === null || !Number.isFinite(drift)) return { ok: true, text: tr('Synchronisés') };
  const abs = Math.abs(drift);
  const shown = (Math.round(abs * 10) / 10).toFixed(1).replace('.', ',');
  if (abs >= 1.5) return { ok: false, text: tr('Resynchronisation… écart {shown} s', { shown }) };
  return { ok: true, text: tr('Synchronisés · écart {shown} s', { shown }) };
}

export function voteShare(option: Pick<VoteView, 'votes'>, options: readonly Pick<VoteView, 'votes'>[]): number {
  const total = options.reduce((sum, o) => sum + o.votes, 0);
  return total > 0 ? Math.round((option.votes / total) * 100) : 0;
}

const BUBBLE_MS = 8000;

export function recentBubbles(lines: readonly { from: string; text: string; at: number }[], now: number, ms = BUBBLE_MS, max = 2): { bubbles: Map<string, string>; next: number | null } {
  const bubbles = new Map<string, string>();
  let next: number | null = null;
  for (let i = lines.length - 1; i >= 0 && bubbles.size < max; i--) {
    const l = lines[i]!;
    if (now - l.at >= ms) break;
    if (bubbles.has(l.from)) continue;
    bubbles.set(l.from, l.text);
    next = l.at + ms;
  }
  return { bubbles, next };
}

export function neighborKey(keys: readonly string[], selected: string, step: 1 | -1): string | null {
  if (!keys.length) return null;
  const i = keys.indexOf(selected);
  const j = i < 0 ? 0 : i + step;
  return j >= 0 && j < keys.length && j !== i ? keys[j]! : null;
}

export function settingsSummary(s: { control?: string; waitLate?: string; reactions?: string }): string {
  const label = (opts: ReadonlyArray<readonly [string, string]>, v: string | undefined) => (opts.find(([k]) => k === v) ?? opts[0]!)[1];
  return [label(CONTROL_OPTIONS, s.control), label(WAIT_LATE_OPTIONS, s.waitLate), label(REACTION_OPTIONS, s.reactions)].join(' · ');
}

export const QUICK_REPLIES = [tr('Prêt !'), tr('J’arrive'), tr('On attend 2 min'), tr('Lancez sans moi')] as const;

export const STAGE_EMOJIS = ['😂', '🔥', '😮', '❤️', '👏', '🎉'] as const;
export const LOBBY_EMOJIS = ['👍', '🎉', '🔥', '😂'] as const;

export interface SourceRow {
  key: string;
  label: string;
  meta: string;
  selected: boolean;
  badge: 'host' | 'other' | null;
  warn: string | null;
  provider: string;
  others: number;
  release: string;
  detail: string;
}

const SOURCE_ROWS_MAX = 8;
export const SOURCE_BADGE_TEXT = { host: tr('Même version que l’hôte'), other: tr('Autre langue que le salon') } as const;

const STATUS_TEXT: Record<string, string> = { cached: tr('En cache'), uncached: tr('À la demande'), direct: tr('Direct') };

export function buildSourceRows(
  views: readonly SourceView[],
  opts: { selectedKey: string; hostLabel: string | null; roomLanguage: Lang | null; compat?: (v: SourceView) => string | null; order?: string[]; max?: number },
): SourceRow[] {
  const sorted: SourceView[] = [];
  const seen = new Set<string>();
  for (const v of [...views].filter((x) => x.playable).sort((a, b) => b.score - a.score || a.index - b.index)) {
    if (!seen.has(sourceKeyOf(v))) { seen.add(sourceKeyOf(v)); sorted.push(v); }
  }
  const shownBefore = opts.order ?? [];
  const groups = groupReleases(sorted, (members) => members.find((m) => sourceKeyOf(m) === opts.selectedKey)
    ?? members.map((m) => ({ m, at: shownBefore.indexOf(sourceKeyOf(m)) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)[0]?.m);
  const byKey = new Map(groups.map((g) => [sourceKeyOf(g.lead), g] as const));
  const order = opts.order ?? [];
  for (const key of byKey.keys()) if (!order.includes(key)) order.push(key);
  const keys = order.filter((key) => byKey.has(key));
  const top = keys.slice(0, opts.max ?? SOURCE_ROWS_MAX);
  if (byKey.has(opts.selectedKey) && !top.includes(opts.selectedKey)) top[top.length - 1] = opts.selectedKey;
  const shown = top.map((key) => byKey.get(key)!);
  return shown.map(({ lead: v, others }) => {
    const label = sourceLabel(v);
    const badge = opts.hostLabel && label === opts.hostLabel ? 'host' : languageChanged(v, opts.roomLanguage) ? 'other' : null;
    return {
      key: sourceKeyOf(v),
      label,
      meta: [STATUS_TEXT[v.status] ?? '', v.sizeLabel].filter(Boolean).join(' · '),
      selected: sourceKeyOf(v) === opts.selectedKey,
      badge,
      warn: opts.compat?.(v) ?? null,
      provider: providerOf(v),
      others,
      release: releaseName(v),
      detail: sourceDetail(v),
    };
  });
}

export function sourceFilters(labels: readonly string[]): { id: string; n: number }[] {
  const count = (part: 0 | 1) => {
    const m = new Map<string, number>();
    for (const l of labels) { const v = l.split(' · ')[part]; if (v) m.set(v, (m.get(v) ?? 0) + 1); }
    return m.size > 1 ? [...m].map(([id, n]) => ({ id, n })) : [];
  };
  return [{ id: '', n: labels.length }, ...count(1), ...count(0)];
}

export const matchesSourceFilter = (label: string, filter: string) => !filter || label.split(' · ').includes(filter);

export const hostSourceLine = (hostLabel: string | null | undefined): string | null => (hostLabel ? tr('Hôte : {hostLabel}', { hostLabel }) : null);

export function sourceSearchText(count: number, searching: boolean): string {
  if (searching) return count > 0 ? tr('Recherche en cours… {count}', { count }) + (count > 1 ? ' sources' : ' source') : tr('Recherche en cours…');
  return count > 0 ? count + (count > 1 ? ' ' + tr('sources trouvées') : ' ' + tr('source trouvée')) : tr('Aucune source trouvée');
}

export function sourceLanguageWarning(view: SourceView | null, roomLanguage: Lang | null, roomName: string): string | null {
  return view && languageChanged(view, roomLanguage) ? tr('Cette source n’est pas dans la langue du salon ({roomName}) : tu la liras dans une autre langue.', { roomName }) : null;
}

export function noSourceInRoomLanguage(views: readonly SourceView[], roomLanguage: Lang | null): boolean {
  const playable = views.filter((v) => v.playable);
  return !!roomLanguage && playable.length > 0 && playable.every((v) => languageChanged(v, roomLanguage));
}

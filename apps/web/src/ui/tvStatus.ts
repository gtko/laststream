import { t } from '../i18n';
export const AUDIO_ONLY_MS = 5000;

type Reason = 'network' | 'refused' | 'format' | 'read' | 'box';
export interface TvStatus { phase: string; time: number; since: number | null; reason: string }
export interface TvView { tone: string; text: string; reason: string; hidden?: boolean }
interface TvEvent { type?: string; reason?: string; now?: number; time?: unknown; hasVideo?: boolean; paused?: boolean }
const reasonOf = (r: unknown): Reason => (typeof r === 'string' && r in REASONS ? (r as Reason) : 'read');

const REASONS: Record<Reason, string> = {
  network: t('Problème réseau'),
  refused: t('Flux refusé (accès ou CORS)'),
  format: t('Format non pris en charge'),
  read: t('Erreur de lecture'),
  box: t('Chaîne de ta box : disponible sur le réseau de la box'),
};

export const LABELS = {
  connecting: t('Connexion à la chaîne…'),
  live: t('En direct'),
  audio: t('Son seul — pas d\'image'),
  failed: t('Chaîne indisponible'),
};

export function initialStatus(): TvStatus {
  return { phase: 'idle', time: -1, since: null, reason: '' };
}

export function reduceTvStatus(state: TvStatus, ev: TvEvent | null | undefined): TvStatus {
  switch (ev && ev.type) {
    case 'connect': return { phase: 'connecting', time: -1, since: null, reason: '' };
    case 'stop': return initialStatus();
    case 'fail': return { phase: 'failed', time: state.time, since: null, reason: reasonOf((ev as TvEvent).reason) };
    case 'sample': return sample(state, ev as TvEvent);
    default: return state;
  }
}

function sample(state: TvStatus, ev: TvEvent): TvStatus {
  if (state.phase === 'idle' || state.phase === 'failed' || ev.paused) return state;
  const time = Number(ev.time) || 0;
  const advancing = state.time >= 0 && time > state.time;
  const next = { ...state, time };
  if (!advancing) return next;
  if (ev.hasVideo) return { ...next, phase: 'live', since: null };
  const since = state.since == null ? Number(ev.now) : state.since;
  return { ...next, phase: Number(ev.now) - since >= AUDIO_ONLY_MS ? 'audio' : 'connecting', since };
}

export function statusView(state: TvStatus | null | undefined): TvView {
  switch (state && state.phase) {
    case 'connecting': return { tone: 'loading', text: LABELS.connecting, reason: '' };
    case 'live': return { tone: 'live', text: LABELS.live, reason: '' };
    case 'audio': return { tone: 'warn', text: LABELS.audio, reason: '' };
    case 'failed': return { tone: 'error', text: LABELS.failed, reason: REASONS[reasonOf((state as TvStatus).reason)] };
    default: return { tone: '', text: '', reason: '', hidden: true };
  }
}

export function pillView(state: TvStatus | null | undefined): TvView {
  const v = statusView(state);
  return v.tone === 'live' ? { tone: '', text: '', reason: '', hidden: true } : v;
}

export function reasonOfExternal(err: unknown): Reason {
  const e = err as { message?: string; code?: unknown } | null;
  const msg = typeof err === 'string' ? err : String((e && (e.message || e.code)) || '');
  if (/40[13]|forbidden|denied|refus/i.test(msg)) return 'refused';
  if (/format|unrecogni|unsupported|codec|decod|demux|not supported/i.test(msg)) return 'format';
  if (/network|r[ée]seau|timeout|timed out|connect|resolve|loading failed|http|socket/i.test(msg)) return 'network';
  return 'read';
}

export function reasonOfHls(d: { type?: string; response?: { code?: unknown } } | null | undefined, types: { NETWORK_ERROR: string; MEDIA_ERROR: string }, web: boolean): Reason {
  if (!d) return 'read';
  if (d.type === types.NETWORK_ERROR) {
    const code = d.response ? Number(d.response.code) : null;
    if (code === 401 || code === 403) return 'refused';
    if (web && (code == null || code === 0)) return 'refused';
    return 'network';
  }
  if (d.type === types.MEDIA_ERROR) return 'format';
  return 'read';
}

export function renderTvStatus(el: HTMLElement | null | undefined, view: TvView): void {
  if (!el) return;
  const key = view.hidden ? '' : [view.tone, view.text, view.reason].join('|');
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.hidden = !!view.hidden;
  el.dataset.tone = view.tone || '';
  el.replaceChildren();
  if (view.hidden) return;
  const mark = document.createElement('span');
  mark.className = view.tone === 'loading' ? 'ps-spin' : 'ps-dot';
  mark.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'ps-text';
  text.textContent = view.text;
  el.append(mark, text);
  if (view.reason) {
    const reason = document.createElement('span');
    reason.className = 'ps-reason';
    reason.textContent = view.reason;
    el.append(reason);
  }
}

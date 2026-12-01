/* Téléphone télécommande (LAST-1690) : état du lecteur envoyé au téléphone, et commandes de lecture reçues de lui. Passe par
 * les mêmes actions que les boutons du lecteur (onAction, seekTo), donc mêmes règles : salon, diffusion, mémoire des langues. */
import { S, headingFor, nextRef } from './sessionState.js';
import { allSubtitleTracks } from './sessionTracks.js';
import { onAction, seekTo } from './sessionActions.js';
import { activeSkip } from './skip';
import { stepVolume } from './keys';

/** Libellé court d'une piste (borné : il part sur le réseau). */
const label = (t) => String(t.label || t.title || t.lang || '?').slice(0, 80);

/** État du lecteur pour le téléphone, ou null s'il est fermé. */
export function remoteSnapshot() {
  const p = S.P;
  if (!p) return null;
  const [title, sub] = headingFor(p);
  const eng = p.view && p.engine ? p.engine : null;
  const st = eng ? eng.state() : null;
  const audio = eng ? eng.audioTracks().map((t) => ({ id: String(t.id), label: label(t), on: !!t.selected })) : [];
  const subs = eng ? allSubtitleTracks().map((t) => ({ id: String(t.id), label: label(t), on: !!t.selected })) : [];
  return {
    title: String(title || '').slice(0, 200),
    sub: String(sub || '').slice(0, 200),
    ready: !!st,
    paused: st ? !!st.paused : true,
    time: st ? Math.round(st.time || 0) : 0,
    dur: st ? Math.round(st.duration || 0) : 0,
    vol: st ? Math.round((st.volume ?? 1) * 100) / 100 : 1,
    muted: st ? !!st.muted : false,
    audio,
    subs,
    canNext: !!nextRef(),
    canSkip: !!(st && activeSkip(p.segments, st.time)),
  };
}

/** Applique une commande de lecture du téléphone. Vrai si la commande concernait le lecteur. */
export function remoteControl(c) {
  const p = S.P;
  if (!p) return false;
  const eng = p.view && p.engine ? p.engine : null;
  const st = eng ? eng.state() : null;
  switch (c.a) {
    case 'toggle': onAction('toggle-play'); return true;
    case 'play': if (st && st.paused) onAction('toggle-play'); return true;
    case 'pause': if (st && !st.paused) onAction('toggle-play'); return true;
    case 'seek': if (st) seekTo(Math.min(st.duration || Infinity, Math.max(0, st.time + c.by))); return true;
    case 'seekTo': seekTo(c.t); return true;
    case 'vol': if (eng) { eng.setMuted(false); eng.setVolume(stepVolume(c.v, 0)); } return true;
    case 'mute': if (eng) eng.setMuted(c.on); return true;
    case 'audio': onAction('audio', { id: c.id }); return true;
    case 'sub': onAction('sub', { id: c.id }); return true;
    case 'next': onAction('next'); return true;
    case 'skip': onAction('skip'); return true;
    case 'stop': onAction('close'); return true;
    default: return false;
  }
}

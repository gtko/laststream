import { LI } from './icons';
import { formatClock } from './progress';
import { t as tr } from '../i18n';
import type { UiMark, UiPlayState } from './uiTypes';

export interface HudElements {
  root: HTMLElement;
  seek: HTMLElement;
  vs: HTMLInputElement;
  q: <T extends HTMLElement = HTMLElement>(sel: string) => T;
  setIcon: (el: Element, html: string) => void;
  setMarks: (marks: UiMark[]) => void;
}

export interface HudContext {
  dragging: boolean;
  remaining: boolean;
  marks?: UiMark[];
  endsText: string;
}

function bufferedEnd(time: number, ranges: readonly [number, number][]): number {
  let end = time;
  for (const [s, e] of ranges) if (time >= s - 0.3 && time <= e) end = e;
  return end;
}

function syncSeekBar(els: HudElements, st: UiPlayState, ctx: HudContext): void {
  const { seek, q } = els;
  const dur = st.duration || 0;
  const pct = dur ? Math.min(100, (st.time / dur) * 100) : 0;
  if (!ctx.dragging) {
    q('.lp-played').style.width = pct + '%';
    q('.lp-thumb').style.left = pct + '%';
  }
  const bufEnd = bufferedEnd(st.time, st.buffered as Array<[number, number]>);
  q('.lp-buf').style.width = dur ? Math.min(100, (bufEnd / dur) * 100) + '%' : '0%';
  const left = ctx.remaining && dur ? '−' + formatClock(Math.max(0, dur - st.time)) : formatClock(st.time);
  q('.lp-time').textContent = left + ' / ' + formatClock(dur);
  seek.setAttribute('aria-valuemax', String(Math.round(dur)));
  seek.setAttribute('aria-valuenow', String(Math.round(st.time)));
  seek.setAttribute('aria-valuetext', tr('{time} sur {dur}', { time: formatClock(st.time), dur: formatClock(dur) }));
}

function syncControls(els: HudElements, st: UiPlayState, ctx: HudContext): void {
  const { root, vs, q, setIcon, setMarks } = els;
  const state = st.paused ? 'paused' : 'playing';
  const playIcon = st.paused ? LI.play : LI.pause;
  for (const sel of ['[data-role="play"]', '[data-role="bigplay"]']) {
    const b = q(sel);
    if (b.dataset.state !== state) { b.dataset.state = state; setIcon(b, playIcon); }
  }
  setIcon(q('[data-role="mute"]'), st.muted || st.volume === 0 ? LI.mute : LI.vol);
  if (document.activeElement !== vs) vs.value = String(Math.round((st.muted ? 0 : st.volume) * 100));
  const full = st.fullscreen !== undefined ? st.fullscreen : document.fullscreenElement === root;
  setIcon(q('[data-role="full"]'), full ? LI.fullExit : LI.full);
  q('[data-role="pip"]').classList.toggle('is-active', !!st.pip);
  const ends = q('.lp-ends');
  if (ends.textContent !== ctx.endsText) ends.textContent = ctx.endsText;
  ends.hidden = !ctx.endsText;
  if (ctx.marks) setMarks(ctx.marks);
}

/**
 * Synchronise la barre de lecture, le temps, les attributs ARIA et les icônes dans le DOM.
 * Appelé seulement lorsque l'interface est visible (`root.classList.contains('is-ui')`) afin d'éviter
 * 4 repeints/s de la WebView transparente au-dessus de mpv sur Android TV.
 */
export function syncVisibleHud(els: HudElements, st: UiPlayState, ctx: HudContext): void {
  syncSeekBar(els, st, ctx);
  syncControls(els, st, ctx);
}

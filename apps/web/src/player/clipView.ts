/* Clip à partager (LAST-1725) : panneau du bas du lecteur. Frise d'une minute autour de la position, plage de 15 s au plus,
 * aperçu dans le lecteur, choix vidéo / GIF, sous-titres incrustés, puis partage du fichier. Chargé à la demande (bouton
 * « Partager ») ; l'encodeur (mediabunny, gifenc) ne l'est qu'au clic sur « Créer le clip ». */
import '../styles/player-clip.css';
import type { FetchRange } from '../thumbs/bytes';
import {
  CLIP_MAX, CLIP_MIN, clampRange, clipErrorCode, clipFileName, defaultRange, lengthLabel, timeLabel, windowAround,
  type ClipFormat, type Range,
} from '../clip/plan';
import type { ClipResult } from '../clip/encode';
import { t as tr } from '../i18n';

export interface ClipDeps {
  root: HTMLElement;
  title: string;
  season?: number | null;
  episode?: number | null;
  pos: number;
  duration: number;
  /** Un sous-titre est affiché : l'option « Incruster les sous-titres » est proposée. */
  hasSubs: boolean;
  subtitleAt: (t: number) => string | null;
  audioLang?: string;
  fetchRange: FetchRange;
  loadAc3?: () => Promise<void>;
  /** Lit la plage dans le lecteur (aperçu), puis met en pause à la fin. */
  preview: (range: Range) => void;
  stopPreview: () => void;
  /** Position de lecture courante (tête de lecture sur la frise). */
  now: () => number;
  toast: (msg: string) => void;
  /** Envoyer ce moment à un ami sur Laststream (fenêtre de partage sociale), si le social est disponible. */
  sendToFriend?: () => void;
  onClose?: () => void;
}

export interface ClipViewApi { close(): void; readonly el: HTMLElement }

const SVG = {
  close: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  play: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  share: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v14"/></svg>',
  save: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 19h16"/></svg>',
  friend: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>',
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string | null, text?: string | null, attrs?: Record<string, string>): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

const sizeLabel = (bytes: number) => (bytes >= 1e6 ? (bytes / 1e6).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' Mo' : Math.max(1, Math.round(bytes / 1e3)) + ' Ko');

function errorText(code: ReturnType<typeof clipErrorCode>): string {
  switch (code) {
    case 'no_webcodecs': return tr('Cet appareil ne sait pas encoder de vidéo. Essaie avec Chrome, Edge ou l’application.');
    case 'codec': return tr('Le format vidéo de cette source ne peut pas être découpé sur cet appareil. Essaie une autre source.');
    case 'blocked': return tr('Le site de cette source refuse d’être relu par le navigateur. Le clip marche dans l’application Windows ou Android.');
    case 'source_unreadable': return tr('Impossible de relire ce passage depuis la source. Essaie une autre source.');
    default: return tr('Le clip n’a pas pu être créé. Réessaie.');
  }
}

/** Code court de l'échec, montré sous le message pour les signalements (jamais d'adresse). */
function errorDetail(err: unknown): string {
  const cause = err instanceof Error && err.cause ? err.cause : null;
  if (cause) return errorDetail(cause);
  const raw = err && typeof err === 'object' ? String((err as { code?: unknown }).code ?? (err as { message?: unknown }).message ?? '') : String(err ?? '');
  return raw.replace(/\b[a-z]+:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

let current: ClipViewApi | null = null;
export const isClipOpen = (): boolean => !!current;
export function closeClipView(): void { current?.close(); }

export function openClipView(d: ClipDeps): ClipViewApi {
  closeClipView();
  const st = {
    range: defaultRange(d.pos, d.duration),
    win: windowAround(d.pos, d.duration),
    format: 'mp4' as ClipFormat,
    subs: d.hasSubs,
    busy: null as AbortController | null,
    result: null as (ClipResult & { url: string; name: string }) | null,
  };
  let alive = true;
  const opener = document.activeElement as HTMLElement | null;

  const box = el('section', 'lp-clip', null, { role: 'dialog', 'aria-modal': 'false', 'aria-label': tr('Créer un clip'), tabindex: '-1' });
  const head = el('header', 'lp-clip-head');
  const titles = el('div', 'lp-clip-titles');
  titles.append(el('h2', 'lp-clip-t', tr('Créer un clip')), el('p', 'lp-clip-sub', tr('{title} · {max} s maximum', { title: d.title, max: CLIP_MAX })));
  const xBtn = el('button', 'lp-clip-x', null, { type: 'button', 'aria-label': tr('Fermer') });
  // eslint-disable-next-line laststream/no-html-sink -- icône SVG statique interne
  xBtn.innerHTML = SVG.close;
  xBtn.addEventListener('click', () => close());
  head.append(titles, xBtn);
  const body = el('div', 'lp-clip-body');
  box.append(head, body);
  d.root.append(box);
  d.root.classList.add('is-clip');

  // ---------- Fermeture, clavier ----------
  function close() {
    if (!alive) return;
    alive = false;
    st.busy?.abort();
    d.stopPreview();
    clearInterval(headTimer);
    if (st.result) URL.revokeObjectURL(st.result.url);
    box.remove();
    d.root.classList.remove('is-clip');
    if (current === api) current = null;
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    d.onClose?.();
  }
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    // Le lecteur ne voit pas les touches du panneau (Espace, flèches) : elles servent aux boutons et aux poignées.
    e.stopPropagation();
  });
  const api: ClipViewApi = { close, el: box };
  current = api;

  // ---------- Étape 1 : choisir le passage ----------
  const ui: { bar?: HTMLElement; sel?: HTMLElement; hs?: HTMLElement; he?: HTMLElement; ph?: HTMLElement; label?: HTMLElement; len?: HTMLElement; go?: HTMLButtonElement; ws?: HTMLElement; we?: HTMLElement } = {};
  const headTimer = window.setInterval(() => paintHead(), 250);

  const pct = (t: number) => ((t - st.win.start) / Math.max(1, st.win.end - st.win.start)) * 100;
  const timeAt = (clientX: number): number | null => {
    const r = ui.bar?.getBoundingClientRect();
    if (!r || !r.width) return null;
    return st.win.start + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * (st.win.end - st.win.start);
  };

  function setRange(r: Range) {
    st.range = r;
    // La plage sort de la frise (bouton « décaler ») : la frise la suit.
    if (r.start < st.win.start || r.end > st.win.end) { st.win = windowAround(r.end, d.duration); paintPick(); return; }
    paintRange();
  }
  const move = (which: 'start' | 'end', t: number) => setRange(clampRange(which === 'start' ? t : st.range.start, which === 'end' ? t : st.range.end, d.duration, which));
  const shift = (by: number) => {
    const len = st.range.end - st.range.start;
    let s = Math.max(0, st.range.start + by);
    if (d.duration > 0) s = Math.min(s, Math.max(0, d.duration - len));
    setRange(clampRange(s, s + len, d.duration, 'start'));
  };

  function handle(which: 'start' | 'end', label: string): HTMLElement {
    const h = el('div', 'lp-clip-h is-' + which, null, { role: 'slider', tabindex: '0', 'aria-label': label, 'aria-orientation': 'horizontal' });
    let drag = false;
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      drag = true;
      try { h.setPointerCapture(e.pointerId); } catch { /* suivi sans capture */ }
      h.focus({ preventScroll: true });
    });
    h.addEventListener('pointermove', (e) => { if (drag) { const t = timeAt(e.clientX); if (t !== null) move(which, t); } });
    const stop = () => { drag = false; };
    h.addEventListener('pointerup', stop);
    h.addEventListener('pointercancel', stop);
    h.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 1 : 0.5;
      const cur = which === 'start' ? st.range.start : st.range.end;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') move(which, cur - step);
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') move(which, cur + step);
      else return;
      e.preventDefault();
    });
    return h;
  }

  function paintPick() {
    body.textContent = '';
    const strip = el('div', 'lp-clip-strip');
    const bar = el('div', 'lp-clip-bar');
    ui.bar = bar;
    for (let t = Math.ceil(st.win.start / 5) * 5; t <= st.win.end; t += 5) {
      const tick = el('span', 'lp-clip-tick' + (t % 15 === 0 ? ' is-big' : ''), null, { 'aria-hidden': 'true' });
      tick.style.left = pct(t) + '%';
      bar.append(tick);
    }
    ui.sel = el('div', 'lp-clip-sel', null, { 'aria-hidden': 'true' });
    ui.ph = el('div', 'lp-clip-ph', null, { 'aria-hidden': 'true' });
    ui.hs = handle('start', tr('Début du clip'));
    ui.he = handle('end', tr('Fin du clip'));
    // Glisser la sélection entière ; un clic ailleurs sur la frise y place le bord le plus proche.
    let grab: number | null = null;
    ui.sel.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const t = timeAt(e.clientX);
      if (t === null) return;
      grab = t - st.range.start;
      try { ui.sel?.setPointerCapture(e.pointerId); } catch { /* suivi sans capture */ }
    });
    ui.sel.addEventListener('pointermove', (e) => {
      if (grab === null) return;
      const t = timeAt(e.clientX);
      if (t !== null) shift(t - grab - st.range.start);
    });
    const ungrab = () => { grab = null; };
    ui.sel.addEventListener('pointerup', ungrab);
    ui.sel.addEventListener('pointercancel', ungrab);
    bar.addEventListener('pointerdown', (e) => {
      if (e.target !== bar) return;
      const t = timeAt(e.clientX);
      if (t === null) return;
      move(Math.abs(t - st.range.start) <= Math.abs(t - st.range.end) ? 'start' : 'end', t);
    });
    bar.append(ui.sel, ui.ph, ui.hs, ui.he);
    const scale = el('div', 'lp-clip-scale');
    ui.ws = el('span');
    ui.we = el('span');
    scale.append(ui.ws, ui.we);
    strip.append(bar, scale);

    const row = el('div', 'lp-clip-row');
    const back = el('button', 'lp-clip-btn is-ghost', '−5 s', { type: 'button', 'aria-label': tr('Décaler le clip de 5 secondes plus tôt') });
    back.addEventListener('click', () => shift(-5));
    const fwd = el('button', 'lp-clip-btn is-ghost', '+5 s', { type: 'button', 'aria-label': tr('Décaler le clip de 5 secondes plus tard') });
    fwd.addEventListener('click', () => shift(5));
    const info = el('div', 'lp-clip-info');
    ui.label = el('b', 'lp-clip-range', null, { 'aria-live': 'polite' });
    ui.len = el('span', 'lp-clip-len');
    info.append(ui.label, ui.len);
    const prev = el('button', 'lp-clip-btn is-ghost', null, { type: 'button' });
    // eslint-disable-next-line laststream/no-html-sink -- icône SVG statique interne
    prev.innerHTML = SVG.play;
    prev.append(document.createTextNode(' ' + tr('Aperçu')));
    prev.addEventListener('click', () => d.preview(st.range));
    row.append(back, info, fwd, prev);

    const opts = el('div', 'lp-clip-opts');
    const fmt = el('div', 'lp-clip-seg', null, { role: 'radiogroup', 'aria-label': tr('Format') });
    for (const [id, label, hint] of [['mp4', tr('Vidéo'), tr('MP4, avec le son')], ['gif', tr('GIF'), tr('sans le son, plus petit')]] as const) {
      const on = st.format === id;
      const b = el('button', 'lp-clip-segb' + (on ? ' is-on' : ''), null, { type: 'button', role: 'radio', 'aria-checked': on ? 'true' : 'false' });
      b.append(el('span', 'lp-clip-segt', label), el('span', 'lp-clip-segh', hint));
      b.addEventListener('click', () => { st.format = id; paintPick(); body.querySelector<HTMLElement>('.lp-clip-segb.is-on')?.focus(); });
      fmt.append(b);
    }
    const subs = el('label', 'lp-clip-check' + (d.hasSubs ? '' : ' is-off'));
    const cb = el('input', null, null, { type: 'checkbox' });
    cb.checked = st.subs && d.hasSubs;
    cb.disabled = !d.hasSubs;
    cb.addEventListener('change', () => { st.subs = cb.checked; });
    subs.append(cb, el('span', null, d.hasSubs ? tr('Incruster les sous-titres') : tr('Pas de sous-titre affiché')));
    opts.append(fmt, subs);

    const acts = el('div', 'lp-clip-acts');
    if (d.sendToFriend) {
      const fr = el('button', 'lp-clip-btn is-ghost', null, { type: 'button' });
      // eslint-disable-next-line laststream/no-html-sink -- icône SVG statique interne
      fr.innerHTML = SVG.friend;
      fr.append(document.createTextNode(' ' + tr('Envoyer ce moment à un ami')));
      fr.addEventListener('click', () => { const go = d.sendToFriend; close(); go?.(); });
      acts.append(fr);
    }
    ui.go = el('button', 'lp-clip-btn is-main', tr('Créer le clip'), { type: 'button' });
    ui.go.addEventListener('click', () => { void create(); });
    acts.append(ui.go);
    body.append(strip, row, opts, acts);
    paintRange();
  }

  function paintRange() {
    if (!ui.sel || !ui.hs || !ui.he || !ui.label || !ui.len) return;
    const { start, end } = st.range;
    ui.sel.style.left = pct(start) + '%';
    ui.sel.style.width = pct(end) - pct(start) + '%';
    ui.hs.style.left = pct(start) + '%';
    ui.he.style.left = pct(end) + '%';
    for (const [h, v] of [[ui.hs, start], [ui.he, end]] as const) {
      h.setAttribute('aria-valuenow', String(v));
      h.setAttribute('aria-valuetext', timeLabel(v));
    }
    ui.label.textContent = tr('De {start} à {end}', { start: timeLabel(start), end: timeLabel(end) });
    ui.len.textContent = lengthLabel(end - start) + (end - start >= CLIP_MAX - 0.05 ? ' · ' + tr('maximum') : '');
    if (ui.ws) ui.ws.textContent = timeLabel(st.win.start);
    if (ui.we) ui.we.textContent = timeLabel(st.win.end);
    paintHead();
  }
  function paintHead() {
    if (!ui.ph) return;
    const t = d.now();
    const inside = t >= st.win.start && t <= st.win.end;
    ui.ph.hidden = !inside;
    if (inside) ui.ph.style.left = pct(t) + '%';
  }

  // ---------- Étape 2 : fabrication ----------
  async function create() {
    if (st.busy || st.range.end - st.range.start < CLIP_MIN - 0.01) return;
    d.stopPreview();
    const ac = new AbortController();
    st.busy = ac;
    body.textContent = '';
    const wrap = el('div', 'lp-clip-work');
    const label = el('p', 'lp-clip-wl', tr('Préparation du clip…'), { 'aria-live': 'polite' });
    const meter = el('div', 'lp-clip-meter', null, { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' });
    const fill = el('span');
    meter.append(fill);
    const note = el('p', 'lp-clip-note', tr('Tout se fait sur cet appareil : rien n’est envoyé à un serveur.'));
    const cancel = el('button', 'lp-clip-btn is-ghost', tr('Annuler'), { type: 'button' });
    cancel.addEventListener('click', () => { ac.abort(); });
    wrap.append(label, meter, note, cancel);
    body.append(wrap);
    cancel.focus({ preventScroll: true });
    const range = { ...st.range };
    const format = st.format;
    try {
      const { makeClip } = await import('../clip/encode');
      const res = await makeClip({
        fetchRange: d.fetchRange, range, format,
        subtitleAt: st.subs && d.hasSubs ? d.subtitleAt : undefined,
        audioLang: d.audioLang, loadAc3: d.loadAc3, signal: ac.signal,
        onProgress: (f) => {
          const v = Math.round(f * 100);
          fill.style.width = v + '%';
          meter.setAttribute('aria-valuenow', String(v));
          label.textContent = tr('Création du clip… {v} %', { v });
        },
      });
      if (!alive) return;
      st.busy = null;
      const name = clipFileName(d.title, range.start, format, { season: d.season, episode: d.episode });
      st.result = { ...res, url: URL.createObjectURL(res.blob), name };
      paintResult();
    } catch (err) {
      st.busy = null;
      if (!alive) return;
      const code = clipErrorCode(err);
      if (code === 'canceled') { paintPick(); return; }
      paintError(errorText(code), errorDetail(err));
    }
  }

  function paintError(msg: string, detail: string) {
    body.textContent = '';
    const wrap = el('div', 'lp-clip-work');
    wrap.append(el('p', 'lp-clip-err', msg, { role: 'alert' }));
    if (detail) wrap.append(el('p', 'lp-clip-note', tr('Détail : {code}', { code: detail })));
    const again = el('button', 'lp-clip-btn is-ghost', tr('Retour'), { type: 'button' });
    again.addEventListener('click', () => paintPick());
    wrap.append(again);
    body.append(wrap);
    again.focus({ preventScroll: true });
  }

  // ---------- Étape 3 : le clip est prêt ----------
  function paintResult() {
    const r = st.result;
    if (!r) return;
    body.textContent = '';
    const wrap = el('div', 'lp-clip-done');
    const media = r.blob.type === 'image/gif' ? el('img', 'lp-clip-prev', null, { alt: tr('Aperçu du clip') }) : el('video', 'lp-clip-prev', null, { 'aria-label': tr('Aperçu du clip') });
    if (media instanceof HTMLVideoElement) {
      media.src = r.url;
      media.loop = true;
      media.muted = true;
      media.autoplay = true;
      media.playsInline = true;
      media.controls = true;
    } else media.src = r.url;
    const side = el('div', 'lp-clip-side');
    side.append(
      el('p', 'lp-clip-ready', tr('Ton clip est prêt')),
      el('p', 'lp-clip-meta', [timeLabel(st.range.start) + ' → ' + timeLabel(st.range.end), sizeLabel(r.blob.size), r.width + '×' + r.height].join(' · ')),
    );
    if (r.muted && r.blob.type !== 'image/gif') side.append(el('p', 'lp-clip-note', tr('Sans le son : le format audio de cette source n’est pas pris en charge ici.')));
    const file = typeof File === 'function' ? new File([r.blob], r.name, { type: r.blob.type }) : null;
    const canShare = !!(file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }));
    const acts = el('div', 'lp-clip-acts is-col');
    if (canShare && file) {
      const sh = el('button', 'lp-clip-btn is-main', null, { type: 'button' });
      // eslint-disable-next-line laststream/no-html-sink -- icône SVG statique interne
      sh.innerHTML = SVG.share;
      sh.append(document.createTextNode(' ' + tr('Partager')));
      sh.addEventListener('click', () => {
        navigator.share({ files: [file], title: d.title }).catch((e: unknown) => {
          if (!(e && typeof e === 'object' && 'name' in e && (e as { name: string }).name === 'AbortError')) save();
        });
      });
      acts.append(sh);
    }
    const sv = el('button', 'lp-clip-btn ' + (canShare ? 'is-ghost' : 'is-main'), null, { type: 'button' });
    // eslint-disable-next-line laststream/no-html-sink -- icône SVG statique interne
    sv.innerHTML = SVG.save;
    sv.append(document.createTextNode(' ' + tr('Enregistrer')));
    sv.addEventListener('click', save);
    acts.append(sv);
    const again = el('button', 'lp-clip-btn is-ghost', tr('Refaire un clip'), { type: 'button' });
    again.addEventListener('click', () => { if (st.result) URL.revokeObjectURL(st.result.url); st.result = null; paintPick(); });
    acts.append(again);
    side.append(acts);
    wrap.append(media, side);
    body.append(wrap);
    (acts.querySelector('button') as HTMLButtonElement | null)?.focus({ preventScroll: true });
  }

  function save() {
    const r = st.result;
    if (!r) return;
    const a = el('a', null, null, { href: r.url, download: r.name });
    a.style.display = 'none';
    document.body.append(a);
    a.click();
    a.remove();
    d.toast(tr('Clip enregistré : {name}', { name: r.name }));
  }

  paintPick();
  box.focus({ preventScroll: true });
  return api;
}

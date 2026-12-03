/*
 * Dessin du karaoké sur le sous-titre affiché : chaque mot de la réplique devient un <span class="kw">, et une boucle
 * d'animation (60 i/s, seulement quand une réplique calée est à l'écran) marque le mot prononcé (« kw-now », avec sa
 * progression dans --kp), les mots passés (« kw-past ») et ceux à venir. Le HTML du sous-titre reste celui du lecteur :
 * on ne fait que découper ses nœuds de texte, il n'y a donc rien à échapper.
 */
import type { CueTimes } from './engine';

export interface KaraokeViewSource {
  /** Élément du sous-titre principal (la ligne en haut en double sous-titre), null si rien n'est affiché. */
  line(): HTMLElement | null;
  /** Réplique affichée et ses mots calés (null : rien à animer). */
  current(): { index: number; times: CueTimes } | null;
  /** Heure de lecture (s). */
  time(): number;
}

/** Découpe les nœuds de texte de `el` en mots ; renvoie les <span> créés, dans l'ordre. */
export function wrapWords(el: HTMLElement): HTMLElement[] {
  const spans: HTMLElement[] = [];
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
  for (const node of texts) {
    const parts = (node.nodeValue ?? '').split(/(\s+)/);
    if (parts.every((p) => !p.trim())) continue;
    const frag = el.ownerDocument.createDocumentFragment();
    for (const part of parts) {
      if (!part) continue;
      if (!part.trim()) { frag.append(part); continue; }
      const s = el.ownerDocument.createElement('span');
      s.className = 'kw';
      s.textContent = part;
      spans.push(s);
      frag.append(s);
    }
    node.replaceWith(frag);
  }
  return spans;
}

/** État de chaque mot à l'instant `t` : -1 passé, 0 à venir, sinon progression ]0, 1] du mot en cours. Pur. */
export function wordStates(times: CueTimes, t: number): number[] {
  const n = times.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = times[2 * i];
    // Un mot reste « en cours » jusqu'au début du suivant (pas de trou entre deux mots).
    const b = i + 1 < n ? Math.max(times[2 * i + 1], Math.min(times[2 * i + 2], times[2 * i + 1] + 0.6)) : times[2 * i + 1];
    out.push(t >= b ? -1 : t >= a ? Math.max(0.001, Math.min(1, (t - a) / Math.max(0.05, b - a))) : 0);
  }
  return out;
}

export interface KaraokeView {
  /** Relance la boucle (nouvelle réplique, mots arrivés, reprise de la lecture). */
  wake(): void;
  stop(): void;
}

export function createKaraokeView(src: KaraokeViewSource): KaraokeView {
  let raf = 0;
  let spans: HTMLElement[] = [];
  let decorated: { el: HTMLElement; html: string; index: number } | null = null;
  let lastT = NaN;
  let stopped = false;

  function frame(): void {
    raf = 0;
    if (stopped) return;
    const el = src.line();
    const cur = src.current();
    if (!el || !cur) { decorated = null; return; }
    const host = el.closest('.lp-subs') as HTMLElement | null;
    const html = host?.dataset.html ?? '';
    if (!decorated || decorated.el !== el || decorated.html !== html || decorated.index !== cur.index || !el.querySelector('.kw')) {
      spans = wrapWords(el);
      decorated = { el, html, index: cur.index };
      host?.classList.add('is-karaoke');
      lastT = NaN;
    }
    if (spans.length * 2 !== cur.times.length) { host?.classList.remove('is-karaoke'); return; }
    const t = src.time();
    if (t !== lastT) {
      lastT = t;
      const st = wordStates(cur.times, t);
      for (let i = 0; i < spans.length; i++) {
        const s = st[i];
        const cls = s < 0 ? 'kw kw-past' : s > 0 ? 'kw kw-now' : 'kw';
        if (spans[i].className !== cls) spans[i].className = cls;
        if (s > 0) spans[i].style.setProperty('--kp', s.toFixed(3));
      }
    }
    raf = requestAnimationFrame(frame);
  }

  return {
    wake() {
      stopped = false;
      if (!raf) raf = requestAnimationFrame(frame);
    },
    stop() {
      stopped = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      decorated = null;
    },
  };
}

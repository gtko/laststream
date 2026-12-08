/*
 * Dessin du karaoké sur le sous-titre affiché : chaque mot de la réplique devient un <span class="kw">, et une boucle
 * d'animation (60 i/s, seulement quand une réplique calée est à l'écran) marque le mot prononcé (« kw-now », avec sa
 * progression dans --kp, lissée entre deux heures de lecture), les mots passés (« kw-past ») et ceux à venir. Styles
 * (classe k-sweep, k-glow ou k-pill sur le sous-titre) : le mot se remplit de couleur sans changer de taille, ou une pastille
 * glisse d'un mot à l'autre. Couleur de chaque mot dans --kc (une par personnage). Le HTML du sous-titre reste celui du
 * lecteur : on ne fait que découper ses nœuds de texte, il n'y a donc rien à échapper.
 */
import type { CueTimes } from './engine';
import { val as v } from './num';

export interface KaraokeViewSource {
  /** Élément du sous-titre principal (la ligne en haut en double sous-titre), null si rien n'est affiché. */
  line(): HTMLElement | null;
  /** Réplique affichée et ses mots calés (null : rien à animer) ; `colors` : couleur de chaque mot (personnage), sinon défaut. */
  current(): { index: number; times: CueTimes; colors?: readonly string[] | null } | null;
  /** Heure de lecture (s). */
  time(): number;
  /** Lecture en cours (l'heure avance entre deux valeurs du lecteur). */
  playing?(): boolean;
  /** Style : 'sweep' (défaut), 'glow' ou 'pill'. */
  style?(): string;
}

/**
 * Heure lissée : le lecteur ne donne pas toujours une heure neuve à chaque image ; entre deux valeurs on avance au rythme
 * réel (0,5 s au plus), sans revenir en arrière de moins de 0,3 s (même règle que KaraokeClock sur Android). Pur à l'appel.
 */
export function createSmoothClock(): (raw: number, playing: boolean, nowMs: number) => number {
  let last = NaN;
  let at = 0;
  let shown = 0;
  return (raw, playing, nowMs) => {
    if (raw !== last) { last = raw; at = nowMs; }
    const t = playing ? raw + Math.min(0.5, (nowMs - at) / 1000) : raw;
    shown = t >= shown || shown - t > 0.3 ? t : shown;
    return shown;
  };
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
      s.dataset.t = part;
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
    const a = v(times, 2 * i);
    const end = v(times, 2 * i + 1);
    // Un mot reste « en cours » jusqu'au début du suivant (pas de trou entre deux mots).
    const b = i + 1 < n ? Math.max(end, Math.min(v(times, 2 * i + 2), end + 0.6)) : end;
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
  let pill: HTMLElement | null = null;
  let pillX = NaN;
  let pillW = 0;
  let lastFrame = 0;
  const clock = createSmoothClock();

  function frame(): void {
    raf = 0;
    if (stopped) return;
    const el = src.line();
    const cur = src.current();
    if (!el || !cur) { decorated = null; pill?.remove(); pill = null; return; }
    const host = el.closest('.lp-subs') as HTMLElement | null;
    const html = host?.dataset.html ?? '';
    const style = src.style?.() || 'sweep';
    if (host && !host.classList.contains('k-' + style)) {
      host.classList.remove('k-sweep', 'k-glow', 'k-pill');
      host.classList.add('k-' + style);
      lastT = NaN;
    }
    if (!decorated || decorated.el !== el || decorated.html !== html || decorated.index !== cur.index || !el.querySelector('.kw')) {
      spans = wrapWords(el);
      decorated = { el, html, index: cur.index };
      host?.classList.add('is-karaoke');
      lastT = NaN;
      pillX = NaN;
    }
    if (spans.length * 2 !== cur.times.length) { host?.classList.remove('is-karaoke'); return; }
    const now = performance.now();
    const dt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 0;
    lastFrame = now;
    const t = clock(src.time(), src.playing?.() ?? true, now);
    let current = -1;
    if (t !== lastT) {
      lastT = t;
      const st = wordStates(cur.times, t);
      spans.forEach((span, i) => {
        const s = st[i] ?? 0;
        const cls = s < 0 ? 'kw kw-past' : s > 0 ? 'kw kw-now' : 'kw';
        if (span.className !== cls) span.className = cls;
        if (s > 0) { span.style.setProperty('--kp', s.toFixed(3)); current = i; }
        const c = cur.colors?.[i] ?? '';
        if (span.dataset.kc !== c) { span.dataset.kc = c; if (c) span.style.setProperty('--kc', c); else span.style.removeProperty('--kc'); }
      });
    } else current = spans.findIndex((s) => s.classList.contains('kw-now'));
    movePill(el, style === 'pill' ? spans[current] ?? null : null, dt);
    raf = requestAnimationFrame(frame);
  }

  /** Pastille : glisse vers le mot dit (rattrapage exponentiel, pas de saut), cachée sans mot en cours. */
  function movePill(line: HTMLElement, word: HTMLElement | null, dt: number): void {
    if (!word) { if (pill) pill.style.opacity = '0'; return; }
    if (!pill || pill.parentElement !== line) {
      pill?.remove();
      pill = line.ownerDocument.createElement('i');
      pill.className = 'kw-pill';
      pill.setAttribute('aria-hidden', 'true');
      line.prepend(pill);
      pillX = NaN;
    }
    const x = word.offsetLeft - 4;
    const w = word.offsetWidth + 8;
    if (Number.isNaN(pillX) || !dt) { pillX = x; pillW = w; } else {
      const k = Math.min(1, dt * 18);
      pillX += (x - pillX) * k;
      pillW += (w - pillW) * k;
    }
    pill.style.transform = `translate(${pillX.toFixed(1)}px, ${word.offsetTop - 1}px)`;
    pill.style.width = pillW.toFixed(1) + 'px';
    pill.style.height = word.offsetHeight + 2 + 'px';
    const c = word.dataset.kc;
    if (c) pill.style.setProperty('--kc', c); else pill.style.removeProperty('--kc');
    pill.style.opacity = '1';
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
      lastFrame = 0;
      pill?.remove();
      pill = null;
    },
  };
}

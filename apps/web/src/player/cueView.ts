/* Sous-titre à l'écran à l'instant courant : cue active (décalage, vitesse, second sous-titre) et HTML mémorisé. Le HTML d'une cue
 * n'est recalculé que si son texte change, et l'interface n'est touchée que si l'affichage change. Logique pure, testée. */
import { activeCue, cueHtml, type Cue } from './subs';

/** Ce que la vue lit de l'état des sous-titres de la session (`P.subs`). */
export interface CueSubs {
  cues: readonly Cue[];
  /** Cues du second sous-titre (mode apprentissage). */
  cues2: readonly Cue[];
  /** Cues lues dans la vidéo du navigateur (pistes intégrées) : rafraîchies par l'appelant. */
  nativeCues: readonly Cue[] | null;
  /** Sous-titres rendus par le moteur lui-même (mpv, natif) ou par la vidéo du navigateur. */
  native: boolean;
  native2: boolean;
  secondaryId: string | null;
  offset: number;
  shift: number;
  shift2: number;
  rate: number;
  style: unknown;
  /** mpv en double sous-titre : texte des deux pistes qu'il lit (la page les dessine), null sinon. */
  mpvText?: readonly [string, string] | null;
}

/** Cues de `cues` (heures de lecture : `start + shift`) qui recouvrent [a, b] pour au moins 40 % de la plus courte. Pur. */
function overlapping(cues: readonly Cue[], shift: number, a: number, b: number): Cue[] {
  let lo = 0;
  let hi = cues.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (cues[mid].start + shift < a - 30) lo = mid + 1; else hi = mid; }
  const out: Cue[] = [];
  for (let i = lo; i < cues.length && cues[i].start + shift < b; i++) {
    const s = cues[i].start + shift;
    const e = cues[i].end + shift;
    const ov = Math.min(b, e) - Math.max(a, s);
    if (ov > 0 && ov >= 0.4 * Math.min(b - a, e - s)) out.push(cues[i]);
  }
  return out;
}

/**
 * Cue à montrer pour le premier et le second sous-titre ('' : rien). Le second suit le premier : tant qu'une réplique du
 * premier est affichée, on montre les répliques du second qui lui correspondent (même moment), et elles disparaissent
 * ensemble. Deux pistes découpées différemment ne donnent plus « tout en français, puis les deux, puis tout en anglais ».
 */
export function cueTexts(s: CueSubs, kind: string, time: number): [string, string] {
  const cues = s.native && kind === 'html' ? s.nativeCues ?? [] : s.cues;
  // Le lecteur natif affiche ses sous-titres lui-même ; mpv aussi quand la piste est intégrée.
  const own = !(kind === 'native' || (s.native && kind === 'mpv'));
  const mpv = kind === 'mpv' && s.mpvText ? s.mpvText : null;
  if (mpv && s.native) {
    // Les deux lignes viennent de mpv (pistes intégrées) : la seconde est celle de la piste que la page a chargée, sinon mpv.
    const second = s.native2 ? mpv[1] : (activeCue(s.cues2, time, s.shift2, 1)?.text ?? '');
    return [mpv[0], second];
  }
  const main = own ? activeCue(cues, time, s.offset + s.shift, s.rate) : null;
  if (mpv && s.native2) return [main ? main.text : '', mpv[1]];
  const dual = !!s.secondaryId && !s.native2 && kind !== 'native';
  if (!dual) return [main ? main.text : '', ''];
  const rate = s.rate > 0 ? s.rate : 1;
  const off = s.offset + s.shift;
  if (main) {
    const pair = overlapping(s.cues2, s.shift2, main.start * rate + off, main.end * rate + off).slice(0, 2);
    return [main.text, pair.map((c) => c.text).join('\n')];
  }
  // Pas de réplique du premier : le second seul, sauf s'il appartient à une réplique du premier (pas encore ou déjà affichée).
  const second = activeCue(s.cues2, time, s.shift2, 1);
  if (!second || (own && overlapping(cues, 0, (second.start + s.shift2 - off) / rate, (second.end + s.shift2 - off) / rate).length)) return ['', ''];
  return ['', second.text];
}

export interface CueView {
  /** Calcule le sous-titre de `time` et appelle `push(html, style, html2)` seulement s'il diffère du précédent. */
  render(s: CueSubs, kind: string, time: number, push: (html: string, style: unknown, html2: string) => void): boolean;
  /** Oublie l'affichage précédent : le prochain `render` pousse toujours (nouvelle session). */
  forget(): void;
}

/** Une entrée de mémoire par sous-titre : une cue dure plusieurs secondes, son HTML ne change pas entre deux relevés. */
function memoHtml(toHtml: (text: string) => string): (text: string) => string {
  let key = '';
  let val = '';
  return (text) => {
    if (text === '') return '';
    if (text !== key) { key = text; val = toHtml(text); }
    return val;
  };
}

export function createCueView(toHtml: (text: string) => string = cueHtml): CueView {
  const html1 = memoHtml(toHtml);
  const html2 = memoHtml(toHtml);
  let shown: { a: string; b: string; style: unknown } | null = null;
  let held = '';
  let heldFor = '';
  return {
    render(s, kind, time, push) {
      const [t1, t] = cueTexts(s, kind, time);
      // Texte lu en direct dans mpv : la traduction qui finit avant la réplique apprise reste affichée jusqu'à sa fin.
      let t2 = t;
      if (s.mpvText && t1) {
        if (t2) { held = t2; heldFor = t1; } else if (heldFor === t1) t2 = held;
      }
      const a = html1(t1);
      const b = html2(t2);
      if (shown && shown.a === a && shown.b === b && shown.style === s.style) return false;
      shown = { a, b, style: s.style };
      push(a, s.style, b);
      return true;
    },
    forget() { shown = null; },
  };
}

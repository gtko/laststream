/*
 * Mot touché dans le sous-titre karaoké (LAST-1729) : la lecture se met en pause, une bulle donne les sens du mot
 * (Wiktionnaire) et propose de l'ajouter au carnet avec la réplique et son extrait sonore. Échap ou un clic ailleurs la ferme.
 */
import { t } from '../i18n';
import { lookupWord, lookupForm, type WordEntry } from './dict';
import { addWord, type WordCard } from './notebook';

export interface WordContext {
  word: string;
  lang: string;
  ui: string;
  sentence: string;
  sentenceTr: string;
  title: string;
  mediaKey: string;
  time: number;
  /** Extrait sonore de la réplique, lu au moment de l'ajout (null si le son n'est pas lisible). */
  clip: () => Promise<Int16Array | null>;
}

let open: { el: HTMLElement; close: () => void } | null = null;

export const closeWordPopover = (): void => open?.close();
export const wordPopoverOpen = (): boolean => !!open;

function sensesText(e: WordEntry | null): string[] {
  if (!e) return [];
  return e.groups.flatMap((g) => g.senses.slice(0, 2).map((s) => (g.pos ? `${g.pos} · ${s}` : s))).slice(0, 4);
}

/** Ouvre la bulle au-dessus du mot `anchor`, dans `root` (le lecteur). */
export function showWordPopover(root: HTMLElement, anchor: HTMLElement, ctx: WordContext): void {
  open?.close();
  const doc = root.ownerDocument;
  const el = doc.createElement('div');
  el.className = 'lp-word';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', t('Mot : {w}', { w: lookupForm(ctx.word) }));
  const head = doc.createElement('div');
  head.className = 'lp-word-head';
  const w = doc.createElement('strong');
  w.textContent = lookupForm(ctx.word);
  const lang = doc.createElement('span');
  lang.className = 'lp-word-lang';
  lang.textContent = ctx.lang.toUpperCase();
  head.append(w, lang);
  const body = doc.createElement('div');
  body.className = 'lp-word-body';
  body.textContent = t('Recherche dans le Wiktionnaire…');
  const tr = doc.createElement('p');
  tr.className = 'lp-word-tr';
  tr.textContent = ctx.sentenceTr;
  tr.hidden = !ctx.sentenceTr;
  const actions = doc.createElement('div');
  actions.className = 'lp-word-actions';
  const add = doc.createElement('button');
  add.type = 'button';
  add.className = 'btn btn-primary btn-sm';
  add.textContent = t('Ajouter au carnet');
  const more = doc.createElement('a');
  more.className = 'btn btn-ghost btn-sm';
  more.target = '_blank';
  more.rel = 'noopener';
  more.textContent = t('Wiktionnaire');
  more.hidden = true;
  actions.append(add, more);
  el.append(head, body, tr, actions);
  root.append(el);

  // Position : centrée sur le mot, au-dessus, sans sortir du lecteur.
  const r = anchor.getBoundingClientRect();
  const rr = root.getBoundingClientRect();
  const width = Math.min(340, rr.width - 24);
  el.style.width = `${width}px`;
  el.style.left = `${Math.max(12, Math.min(rr.width - width - 12, r.left - rr.left + r.width / 2 - width / 2))}px`;
  el.style.bottom = `${Math.max(12, rr.bottom - r.top + 10)}px`;

  const ctrl = new AbortController();
  let entry: WordEntry | null = null;
  lookupWord(ctx.word, ctx.lang, ctx.ui, ctrl.signal).then((e) => {
    entry = e;
    const lines = sensesText(e);
    body.textContent = '';
    if (!lines.length) { body.textContent = t('Pas de définition trouvée pour ce mot.'); return; }
    const ol = doc.createElement('ol');
    for (const s of lines) { const li = doc.createElement('li'); li.textContent = s; ol.append(li); }
    body.append(ol);
    if (e) { more.href = e.url; more.hidden = false; }
  }, () => { body.textContent = t('Wiktionnaire injoignable pour le moment.'); });

  add.addEventListener('click', async () => {
    add.disabled = true;
    add.textContent = t('Ajout…');
    try {
      const clip = await ctx.clip().catch(() => null);
      const card: Omit<WordCard, 'due' | 'interval' | 'ease' | 'reps' | 'lapses' | 'id' | 'added'> = {
        word: entry?.word ?? lookupForm(ctx.word),
        lang: ctx.lang,
        sentence: ctx.sentence,
        sentenceTr: ctx.sentenceTr,
        senses: sensesText(entry),
        title: ctx.title,
        mediaKey: ctx.mediaKey,
        time: ctx.time,
        ...(clip ? { clip } : {}),
      };
      await addWord(card);
      add.textContent = t('Dans ton carnet ✓');
    } catch {
      add.disabled = false;
      add.textContent = t('Ajouter au carnet');
    }
  });

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); }
  };
  const onDown = (e: Event): void => {
    if (!el.contains(e.target as Node) && !(e.target as Element | null)?.closest?.('.kw')) close();
  };
  function close(): void {
    ctrl.abort();
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('pointerdown', onDown, true);
    el.remove();
    anchor.classList.remove('kw-picked');
    if (open && open.el === el) open = null;
  }
  doc.addEventListener('keydown', onKey, true);
  doc.addEventListener('pointerdown', onDown, true);
  anchor.classList.add('kw-picked');
  open = { el, close };
  add.focus({ preventScroll: true });
}

/* Téléphone télécommande, onglet « Saisie » : la TV publie dans son état le champ qui attend un texte (`input` : numéro,
 * nom du champ, type, texte déjà là). L'onglet s'ouvre tout seul, le texte tapé repart à chaque frappe (au plus toutes les
 * 120 ms), « Valider » fait comme OK sur la TV. La demande retirée, le téléphone revient à son onglet d'avant.
 * Tout ce qui vient de l'écran est vérifié ici et posé en textContent / value. */
import { t } from '../i18n';

export interface InputAsk { n: number; label: string; kind: string; value: string }
type Send = (c: Record<string, unknown> & { a: string }) => void;

const KINDS: Record<string, { type: string; mode: string }> = {
  text: { type: 'text', mode: 'text' }, search: { type: 'search', mode: 'search' }, url: { type: 'url', mode: 'url' },
  email: { type: 'email', mode: 'email' }, password: { type: 'password', mode: 'text' }, number: { type: 'text', mode: 'decimal' },
  tel: { type: 'tel', mode: 'tel' },
};
const SEND_EVERY_MS = 120;

/** Demande de saisie de l'état de l'écran, vérifiée ; null : aucune. */
export function cleanInput(v: unknown): InputAsk | null {
  if (!v || typeof v !== 'object') return null;
  const x = v as Record<string, unknown>;
  const n = Number(x.n);
  if (!Number.isInteger(n) || n < 0 || n > 1e9) return null;
  const str = (s: unknown, max: number): string => (typeof s === 'string' ? s.slice(0, max) : '');
  return { n, label: str(x.label, 120) || t('Saisir un texte'), kind: typeof x.kind === 'string' && x.kind in KINDS ? x.kind : 'text', value: str(x.value, 2000) };
}

export interface Typing {
  /** Nouvel état de l'écran ; vrai si la demande a changé (onglet à ouvrir ou à fermer). */
  apply(v: unknown): boolean;
  active(): boolean;
}

/** Branche l'onglet « Saisie » ; `onChange(on)` : une demande arrive (on) ou disparaît (off). */
export function mountTyping(root: ParentNode, send: Send, onChange: (on: boolean) => void): Typing {
  const form = root.querySelector('[data-type-form]') as HTMLFormElement;
  const field = root.querySelector('[data-type-in]') as HTMLInputElement;
  const label = root.querySelector('[data-type-label]') as HTMLElement;
  const paste = root.querySelector('[data-type-paste]') as HTMLButtonElement;
  let ask: InputAsk | null = null;
  let timer = 0;
  let lastSent = 0;
  paste.hidden = typeof navigator.clipboard?.readText !== 'function';

  const flush = (go: boolean): void => {
    clearTimeout(timer);
    timer = 0;
    if (!ask) return;
    lastSent = Date.now();
    send({ a: 'text', v: field.value, n: ask.n, go });
  };
  field.addEventListener('input', () => {
    if (timer) return;
    timer = window.setTimeout(() => flush(false), Math.max(0, SEND_EVERY_MS - (Date.now() - lastSent)));
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    flush(true);
    field.blur();
  });
  paste.addEventListener('click', () => {
    navigator.clipboard.readText().then((text) => {
      field.value = (field.value + text).slice(0, 2000);
      flush(false);
    }, () => undefined);
  });

  function show(next: InputAsk): void {
    const kind = KINDS[next.kind] ?? (KINDS.text as { type: string; mode: string });
    field.type = kind.type;
    field.inputMode = kind.mode;
    field.value = next.value;
    label.textContent = next.label;
    try { navigator.vibrate?.(30); } catch (_) { /* vibreur absent */ }
    // Le clavier ne s'ouvre qu'après un geste sur certains téléphones : le champ est prêt, un toucher suffit.
    try { field.focus({ preventScroll: true }); } catch (_) { /* rien */ }
  }

  return {
    apply(v) {
      const next = cleanInput(v);
      if ((next?.n ?? null) === (ask?.n ?? null)) return false;
      ask = next;
      if (next) show(next);
      else { clearTimeout(timer); timer = 0; field.blur(); }
      onChange(!!next);
      return true;
    },
    active: () => ask !== null,
  };
}

/* Port du prototype (voir tools/port-prototype.mjs). */
import { feedbackAvailable, noteError } from '../data/feedback';
import { t } from '../i18n';


/** Bouton d'un message bref, durée d'affichage. */
type ToastOpts = { action?: { label: string; run: () => void }; ms?: number };

let toastTimer: ReturnType<typeof setTimeout> | undefined;
/* Éléments fixes de index.html, toujours présents dans l'application (les tests qui importent ce module chargent index.html). */
export const app = document.getElementById('app') as HTMLElement;
export const detailEl = document.getElementById('detail') as HTMLElement;
export const modal = document.getElementById('modal') as HTMLElement;
export const modalBox = modal.querySelector('.modal') as HTMLElement;
export const modalBody = document.getElementById('modal-body') as HTMLElement;
export const modalClose = document.getElementById('modal-close') as HTMLElement;
const toastEl = document.getElementById('toast');
/** Message bref. `opts.action` ajoute un bouton (ex. « Annuler »), `opts.ms` règle la durée. */
export function toast(msg: string, opts?: ToastOpts) {
  if (!toastEl) return;
  const o = opts || {};
  toastEl.textContent = msg;
  toastEl.classList.toggle('has-action', !!o.action);
  if (o.action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = o.action.label;
    const { run } = o.action;
    btn.addEventListener('click', () => { toastEl.classList.remove('is-on'); run(); });
    toastEl.appendChild(btn);
  }
  toastEl.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), o.ms || 2400);
}

/**
 * Message d'une erreur interceptée (try/catch) : l'erreur est notée pour le feedback (LAST-1654) et le message gagne un
 * bouton « Signaler » qui ouvre la fenêtre avec l'erreur jointe. `where` : écran ou module (« social », « listes »…).
 */
export function toastError(msg: string, err: unknown, where = 'app', opts?: ToastOpts) {
  const detail = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const noted = noteError({ where, title: msg, message: detail, error: err });
  if (!feedbackAvailable()) { toast(msg, opts); return; }
  toast(msg, { ms: 6000, ...opts, action: { label: t('Signaler'), run: () => { void import('./feedback').then((m) => m.openFeedback({ error: noted })); } } });
}

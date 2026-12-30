import { feedbackAvailable, noteError } from '../data/feedback';
import { t } from '../i18n';


type ToastOpts = { action?: { label: string; run: () => void }; ms?: number };

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export const app = document.getElementById('app') as HTMLElement;
export const detailEl = document.getElementById('detail') as HTMLElement;
export const modal = document.getElementById('modal') as HTMLElement;
export const modalBox = modal.querySelector('.modal') as HTMLElement;
export const modalBody = document.getElementById('modal-body') as HTMLElement;
export const modalClose = document.getElementById('modal-close') as HTMLElement;
const toastEl = document.getElementById('toast');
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

export function toastError(msg: string, err: unknown, where = 'app', opts?: ToastOpts) {
  const detail = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const noted = noteError({ where, title: msg, message: detail, error: err });
  if (!feedbackAvailable()) { toast(msg, opts); return; }
  toast(msg, { ms: 6000, ...opts, action: { label: t('Signaler'), run: () => { void import('./feedback').then((m) => m.openFeedback({ error: noted })); } } });
}

/* Discussions Social v3 (lot F3) : petite boîte de dialogue modale (création de groupe, de sondage). Échap annule, Tab reste
 * dans la boîte, le focus revient au déclencheur. `build(body, ctl)` remplit la boîte et appelle ctl.setValid(bool). */
import { h } from './socialConvDom';
import { t } from '../i18n';

let seq = 0;

/** Contrôle donné à `build` : bouton de confirmation actif ou non, message d'erreur. */
interface DialogCtl { setValid(v: boolean): void; setError(msg: string): void }
/** Options de la boîte de dialogue. */
interface DialogOpts { title: string; confirmLabel: string; build(body: HTMLElement, ctl: DialogCtl): void; onConfirm(): Promise<unknown>; opener?: HTMLElement | null }

export function openDialog(o: DialogOpts): { close(): void; el: HTMLElement } {
  const id = 'cvd-' + ++seq;
  const veil = h('div', 'cvd-veil');
  const box = h('div', 'cvd', null, { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id });
  box.append(h('h2', 'cvd-title', o.title, { id }));
  const body = h('div', 'cvd-body');
  const err = h('p', 'cvd-err', '', { role: 'alert' });
  const foot = h('div', 'cvd-foot');
  const cancel = h('button', 'cvm-btn', t('Annuler'), { type: 'button' });
  const ok = h('button', 'cvm-btn is-accent', o.confirmLabel, { type: 'button' });
  ok.disabled = true;
  foot.append(cancel, ok);
  box.append(body, err, foot);
  veil.append(box);
  document.body.append(veil);

  let busy = false;
  let valid = false;
  const refresh = () => { ok.disabled = busy || !valid; };
  const ctl: DialogCtl = {
    setValid(v: boolean) { valid = !!v; refresh(); },
    setError(msg: string) { err.textContent = msg || ''; },
  };
  function close() {
    veil.remove();
    document.removeEventListener('keydown', onKey, true);
    if (o.opener && o.opener.isConnected && typeof o.opener.focus === 'function') o.opener.focus();
  }
  async function confirm() {
    if (busy || !valid) return;
    busy = true;
    refresh();
    ctl.setError('');
    try {
      await o.onConfirm();
      close();
    } catch (e) {
      busy = false;
      refresh();
      ctl.setError(e && (e as Error).message ? (e as Error).message : t('Impossible pour le moment.'));
    }
  }
  function onKey(e: KeyboardEvent) {
    if (!veil.isConnected) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      const f = Array.from(box.querySelectorAll('button, input, textarea, select, [tabindex]') as NodeListOf<HTMLButtonElement>).filter((x) => !x.disabled && x.tabIndex >= 0);
      if (!f.length) return;
      const first = f[0] as HTMLElement;
      const last = f[f.length - 1] as HTMLElement;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  document.addEventListener('keydown', onKey, true);
  veil.addEventListener('mousedown', (e: Event) => { if (e.target === veil) close(); });
  cancel.addEventListener('click', close);
  ok.addEventListener('click', () => { void confirm(); });
  o.build(body, ctl);
  const first = body.querySelector<HTMLElement>('input, textarea, button');
  if (first) first.focus();
  return { close, el: box };
}

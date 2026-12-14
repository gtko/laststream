/* Port du prototype (voir tools/port-prototype.mjs). */
import { userStore } from '../data/userStore';
import { t, intlLocale } from '../i18n';

export { escapeHtml as esc } from '../data/format';

/** Réécrit `el.innerHTML` en rendant le focus clavier au contrôle qui l'avait (retrouvé par data-ensh-friend, data-hsn-join, data-hsr-evening, data-ens-invite, data-wp-more, data-evening-act, data-fw-open, data-fw-join, data-fw-act, data-ww-pick ou href). */
export function rewriteKeepingFocus(el: Element, html: string): void {
  const a = document.activeElement;
  let sel = '';
  if (a && a !== el && el.contains(a)) {
    for (const attr of ['data-ensh-friend', 'data-hsn-join', 'data-hsr-evening', 'data-ens-invite', 'data-wp-more', 'data-evening-act', 'data-fw-open', 'data-fw-join', 'data-fw-act', 'data-ww-pick', 'href']) {
      const v = a.getAttribute(attr);
      if (v !== null) { sel = '[' + attr + (v ? '="' + v.replace(/["\\]/g, '\\$&') + '"' : '') + ']'; break; }
    }
  }
  // eslint-disable-next-line laststream/no-html-sink -- données serveur échappées par esc dans chaque gabarit
  el.innerHTML = html;
  const next = sel ? el.querySelector(sel) : null;
  if (next) (next as HTMLElement).focus({ preventScroll: true });
}
export const fmtNum = (v: unknown, d?: number): string => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n.toFixed(d).replace('.', ',') : '';
};
export const fmtMin = (n: number | null | undefined): string => {
  if (!n || n <= 0) return '';
  if (n < 60) return t('{n} min', { n });
  const h = Math.floor(n / 60);
  const r = n % 60;
  return r ? h + ' h ' + String(r).padStart(2, '0') : h + ' h';
};
export const fmtDate = (s: string | null | undefined): string => {
  if (!s) return '';
  const d = new Date(String(s).slice(0, 10) + 'T00:00:00');
  return isNaN(d.getTime()) ? s : d.toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
};
export const plural = (n: number, one: string, many: string): string => n + ' ' + (n > 1 ? many : one);
export const typeLabel = (it: { type?: string }): string => (it.type === 'tv' ? t('Série') : t('Film'));
export const cut = <T,>(list: T[] | null | undefined, n: number): T[] | null => (list ? list.slice(0, n) : null);
export function store(key: string, value?: unknown): any {
  try {
    if (value === undefined) {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : null;
    }
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) { /* stockage indisponible */ }
  return null;
}
export const names = (type: Intl.DisplayNamesType, code: string): string => {
  try {
    return new Intl.DisplayNames([intlLocale()], { type }).of(code) || code;
  } catch (_) {
    return code;
  }
};
export const getSeen = () => userStore.getSeen();

/**
 * Copie un texte dans le presse-papiers. Repli par champ de texte temporaire quand l'API n'existe pas ou refuse (Safari hors
 * geste de l'utilisateur, WebView Android, page non sécurisée).
 * @param {string} text
 * @returns {Promise<boolean>} vrai si la copie a réussi
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* repli ci-dessous */ }
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  try { return !!document.execCommand('copy'); } catch { return false; } finally { field.remove(); }
}

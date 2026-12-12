/* Panneau « Saisir » du mode TV (maquette B, 2026-12-12) : OK sur un champ de texte l'ouvre à droite de l'écran.
 * - Aucun téléphone connecté : grand QR code de la télécommande (lisible du canapé) et ses trois étapes, ou « Clavier de
 *   la TV » (focus de départ : un seul OK pour qui n'a pas de téléphone).
 * - Téléphone connecté (après le scan, ou déjà là) : le texte tapé s'affiche en très grand, Valider / Effacer.
 * Retour ou Échap ferme sans rien changer. Les textes venus du téléphone sont posés en textContent. */
import { qrSvg } from './qrcode';
import { pushLayer } from './backStack';
import { ask, fieldLabel, focusQuietly, loadScreen, onlinePhones, release, scopeField, setPanelOpen, setValue, submit, useTvKeyboard, watch } from './tvInput';
import { t } from '../i18n';
import type { ScreenView } from '../remote/screen';

type Field = HTMLInputElement | HTMLTextAreaElement;

const STATUS: Partial<Record<ScreenView['status'], () => string>> = {
  unavailable: () => t('Le clavier du téléphone n’est pas disponible sur ce serveur.'),
  error: () => t('Impossible de préparer le QR code. Vérifie la connexion.'),
};

function panelHTML(): string {
  return '<div class="tvin-veil" data-tvin-close></div>' +
    '<section class="tvin" role="dialog" aria-modal="true" aria-labelledby="tvin-title">' +
    '<p class="tvin-eyebrow">' + t('Saisir') + '</p><h2 class="tvin-title" id="tvin-title" data-tvin-title></h2>' +
    '<div class="tvin-wait" data-tvin-wait><div class="tvin-qr is-empty" data-tvin-qr aria-live="polite"></div>' +
    '<ol class="tvin-steps"><li>' + t('Ouvre l’appareil photo du téléphone') + '</li><li>' + t('Scanne : le clavier s’ouvre tout seul') + '</li>' +
    '<li>' + t('Tape, le texte s’affiche ici') + '</li></ol><p class="tvin-status" data-tvin-status></p>' +
    '<p class="tvin-or"><span>' + t('ou') + '</span></p></div>' +
    '<div class="tvin-live" data-tvin-live hidden><p class="tvin-pill"><i aria-hidden="true"></i><span data-tvin-who></span></p>' +
    '<p class="tvin-text" data-tvin-text></p><p class="tvin-hint">' + t('Valide sur le téléphone, ou ici.') + '</p>' +
    '<div class="tvin-row"><button type="button" class="btn btn-primary" data-tvin-ok>' + t('Valider') + '</button>' +
    '<button type="button" class="btn btn-ghost" data-tvin-clear>' + t('Effacer') + '</button></div></div>' +
    '<button type="button" class="btn btn-ghost tvin-tvkb" data-tvin-tvkb>' + t('Clavier de la TV') + '</button></section>';
}

/** Texte affiché en grand : points pour un mot de passe, tiret quand rien n'est encore tapé. */
export function shownText(f: Field): string {
  if (!f.value) return '—';
  return f instanceof HTMLInputElement && f.type === 'password' ? '•'.repeat(Math.min(f.value.length, 24)) : f.value;
}

let openOne: (() => void) | null = null;

/**
 * Ouvre le panneau pour ce champ ; une seule fois à la fois. `back` : élément qui reprend le focus à la fermeture, pour un
 * champ hors du parcours de la télécommande (recherche TV) ; sinon le champ lui-même.
 */
export function openTvInputPanel(field: Field, back?: HTMLElement): void {
  if (openOne) return;
  const root = document.createElement('div');
  root.className = 'tvin-root';
  // eslint-disable-next-line laststream/no-html-sink -- gabarit fixe, textes traduits ; ce qui vient du téléphone passe par textContent
  root.innerHTML = panelHTML();
  document.body.append(root);
  setPanelOpen(true);
  const $ = (sel: string): HTMLElement => root.querySelector(sel) as HTMLElement;
  $('[data-tvin-title]').textContent = fieldLabel(field);
  let stopArming: (() => void) | null = null;
  let unsubscribe: (() => void) | null = null;
  let shownQr = '';
  let mode: 'wait' | 'live' | '' = '';

  const paint = (v?: ScreenView): void => {
    const phone = onlinePhones()[0];
    const next = phone ? 'live' : 'wait';
    $('[data-tvin-wait]').hidden = next !== 'wait';
    $('[data-tvin-live]').hidden = next !== 'live';
    if (phone) $('[data-tvin-who]').textContent = t('{name} écrit…', { name: phone.name });
    $('[data-tvin-text]').textContent = shownText(field);
    if (v) paintQr(v);
    if (next !== mode) {
      mode = next;
      // Téléphone arrivé : Valider au focus, la demande part vers lui. Sinon « Clavier de la TV ».
      ($(next === 'live' ? '[data-tvin-ok]' : '[data-tvin-tvkb]') as HTMLButtonElement).focus();
      if (phone) ask(field, false);
    }
  };
  const paintQr = (v: ScreenView): void => {
    const qrEl = $('[data-tvin-qr]');
    if (v.qr && v.qr !== shownQr) { shownQr = v.qr; qrEl.replaceChildren(qrSvg(v.qr, t('QR code du clavier du téléphone'))); }
    qrEl.classList.toggle('is-empty', !v.qr);
    qrEl.hidden = v.status === 'unavailable' || v.status === 'error';
    $('[data-tvin-status]').textContent = STATUS[v.status]?.() ?? '';
  };

  const stopWatch = watch(() => paint());
  const refocus = (): void => { if (back) back.focus(); else focusQuietly(field); };
  const onDone = (): void => { close(false); refocus(); };
  window.addEventListener('tvinput:done', onDone);
  let dropLayer = (): void => {};
  function close(again: boolean): void {
    if (!root.isConnected) return;
    openOne = null;
    stopWatch();
    window.removeEventListener('tvinput:done', onDone);
    unsubscribe?.();
    stopArming?.();
    dropLayer();
    setPanelOpen(false);
    root.remove();
    if (again) (back ?? field).focus();
    const a = document.activeElement;
    if (a !== field && scopeField(a) !== field) release();
  }
  openOne = () => close(true);
  dropLayer = pushLayer(() => close(true));

  root.addEventListener('click', (e) => {
    const tg = e.target instanceof Element ? e.target : null;
    if (!tg) return;
    if (tg.closest('[data-tvin-close]')) close(true);
    else if (tg.closest('[data-tvin-tvkb]')) { close(false); useTvKeyboard(field); }
    else if (tg.closest('[data-tvin-ok]')) { close(false); refocus(); submit(field); }
    else if (tg.closest('[data-tvin-clear]')) { setValue(field, ''); ask(field); paint(); }
  });
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key !== 'GoBack' && e.key !== 'BrowserBack') return;
    e.preventDefault();
    e.stopPropagation();
    close(true);
  });

  paint();
  void loadScreen().then((m) => {
    if (!root.isConnected) return;
    stopArming = m.startArming();
    unsubscribe = m.subscribe(paint);
  });
}

/** Ferme le panneau ouvert (tests, navigation). */
export function closeTvInputPanel(): void { openOne?.(); }

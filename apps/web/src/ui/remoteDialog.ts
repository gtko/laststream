/* Fenêtre « Piloter avec mon téléphone » (LAST-1690) : QR code à scanner, téléphones appairés et déconnexion. Chargée à la
 * demande, avec la télécommande (remote/screen.ts). */
import { openModal } from './modal.js';
import { qrSvg } from './qrcode';
import { esc } from './util';
import { revoke, revokeAll, startArming, subscribe, unpair } from '../remote/screen';
import { t as tr } from '../i18n';
import type { ScreenView } from '../remote/screen';
import '../styles/remote.css';

const STATUS: Record<Exclude<ScreenView['status'], 'ready'>, () => string> = {
  connecting: () => tr('Préparation du code…'),
  unavailable: () => tr('La télécommande n’est pas disponible sur ce serveur.'),
  error: () => tr('Impossible de préparer le code. Vérifie la connexion puis rouvre cette fenêtre.'),
  idle: () => tr('Préparation du code…'),
};

/** Ouvre la fenêtre ; elle garde un code valide affiché tant qu'elle reste ouverte. */
export function openRemoteDialog(opener: Element) {
  openModal(
    '<div class="rm-dlg" data-remote-dlg><h2 class="rm-title">' + tr('Piloter avec mon téléphone') + '</h2>' +
    '<div class="rm-pair"><div class="rm-qr" data-rm-qr aria-live="polite"></div><div class="rm-how">' +
    '<p>' + tr('Scanne ce code avec l’appareil photo de ton téléphone : il devient la télécommande de cet écran (flèches, recherche au clavier, lecture, langues et volume).') + '</p>' +
    '<p class="rm-hint">' + tr('Le code change toutes les 5 minutes et ne sert qu’une fois. Aucun compte n’est demandé sur le téléphone.') + '</p>' +
    '<p class="rm-status" data-rm-status></p></div></div>' +
    '<div class="rm-phones" data-rm-phones></div></div>',
    opener,
    'modal-remote',
  );
  const root = document.querySelector<HTMLElement>('[data-remote-dlg]');
  if (!root) return;
  const stopArming = startArming();
  let shownQr = '';
  const unsubscribe = subscribe((v) => {
    if (!root.isConnected) return;
    const qrEl = root.querySelector('[data-rm-qr]') as HTMLElement;
    const status = root.querySelector('[data-rm-status]') as HTMLElement;
    if (v.qr && v.qr !== shownQr) {
      shownQr = v.qr;
      qrEl.replaceChildren(qrSvg(v.qr, tr('QR code de la télécommande')));
    } else if (!v.qr && shownQr) {
      shownQr = '';
      qrEl.replaceChildren();
    }
    qrEl.classList.toggle('is-empty', !v.qr);
    status.textContent = v.status === 'ready' ? '' : (STATUS[v.status as keyof typeof STATUS] || STATUS.idle)();
    const list = root.querySelector('[data-rm-phones]') as HTMLElement;
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local, noms des téléphones échappés par esc
    list.innerHTML = v.phones.length
      ? '<h3>' + tr('Téléphones appairés') + '</h3><ul>' + v.phones.map((p) =>
        '<li data-nav><span class="rm-dot' + (p.online ? ' is-on' : '') + '" aria-hidden="true"></span><span class="rm-name">' + esc(p.name) + '</span>' +
        '<span class="rm-state">' + (p.online ? tr('connecté') : tr('hors ligne')) + '</span>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-rm-revoke="' + esc(p.rid) + '">' + tr('Déconnecter') + '</button></li>').join('') + '</ul>' +
        '<div class="rm-actions" data-nav><button type="button" class="btn btn-ghost btn-sm" data-rm-revoke-all>' + tr('Déconnecter tous les téléphones') + '</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-rm-unpair>' + tr('Ne plus utiliser la télécommande sur cet écran') + '</button></div>'
      : '';
  });
  root.addEventListener('click', (e) => {
    const tg = e.target instanceof Element ? e.target : null;
    if (!tg) return;
    const one = tg.closest('[data-rm-revoke]');
    if (one) { revoke(one.getAttribute('data-rm-revoke') || ''); return; }
    if (tg.closest('[data-rm-revoke-all]')) { revokeAll(); return; }
    if (tg.closest('[data-rm-unpair]')) { unpair(); }
  });
  // Fenêtre fermée (bouton, Échap, retour) : plus de code affiché ni demandé.
  const watch = window.setInterval(() => {
    if (root.isConnected) return;
    clearInterval(watch);
    unsubscribe();
    stopArming();
  }, 500);
}

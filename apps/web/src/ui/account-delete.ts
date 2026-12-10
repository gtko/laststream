/* Suppression du compte par son titulaire (Réglages, carte « Compte et profils ») : confirmation par le mot de passe, puis
 * DELETE /user/account (profils, bibliothèque, amis, messages et abonnement de soutien arrêtés), déconnexion et retour à
 * l'accueil. Chargé à la demande : la carte des réglages fait partie du démarrage, dont le budget est plein. */
import { deleteAccount, UserApiError } from '../data/userApi';
import { signOut } from '../data/auth';
import { esc } from './util';
import { t as tr } from '../i18n';

function formHTML(msg: string) {
  return '<form class="set-del" data-del-form style="display:grid;gap:8px;padding:8px 0 14px">' +
    '<p class="set-hint">' + esc(tr('Le compte, tous ses profils, la bibliothèque, la progression, les amis et les messages sont supprimés définitivement. Un abonnement de soutien en cours est arrêté. Cette action est irréversible.')) + '</p>' +
    '<label class="set-hint" for="set-del-pw">' + esc(tr('Mot de passe')) + '</label>' +
    '<input id="set-del-pw" class="set-input" type="password" autocomplete="current-password" required data-del-pw>' +
    (msg ? '<p class="set-hint" role="alert">' + esc(msg) + '</p>' : '') +
    '<div class="set-actions"><button type="submit" class="btn btn-ghost btn-sm sub-danger" data-del-yes>' + esc(tr('Supprimer définitivement')) + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-del-no>' + esc(tr('Annuler')) + '</button></div></form>';
}

function errText(err: unknown) {
  if (err instanceof UserApiError) {
    if (err.code === 'invalid_password') return tr('Mot de passe incorrect.');
  }
  return tr('Une erreur est survenue. Réessaie dans un instant.');
}

/** Ouvre la confirmation sous le bouton « Supprimer le compte » (`host` : la ligne des réglages). */
export function openAccountDelete(host: Element | null) {
  if (!host || host.querySelector('[data-del-form]')) return;
  const box = document.createElement('div');
  const paint = (msg: string) => {
    // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes échappés par esc
    box.innerHTML = formHTML(msg);
    box.querySelector<HTMLElement>('[data-del-pw]')?.focus();
  };
  paint('');
  host.after(box);
  box.addEventListener('click', (e) => {
    if (e.target instanceof Element && e.target.closest('[data-del-no]')) box.remove();
  });
  box.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = box.querySelector('[data-del-pw]');
    const btn = box.querySelector('[data-del-yes]');
    const password = input instanceof HTMLInputElement ? input.value : '';
    if (!password) return;
    if (btn instanceof HTMLButtonElement) btn.disabled = true;
    try {
      await deleteAccount(password);
    } catch (err) {
      paint(errText(err));
      return;
    }
    // Compte supprimé : la session n'existe plus côté serveur, on nettoie l'appareil sans appeler /logout.
    await signOut(true).catch(() => undefined);
    location.hash = '#/';
    location.reload();
  });
}

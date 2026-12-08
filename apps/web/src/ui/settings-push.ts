/* Réglages > Profil et compte : carte « Notifications » (LAST-1701). Abonne CET appareil, pour le profil actif, aux
 * notifications push (récap du mois), reçues même app fermée. Absente si l'appareil n'a pas de voie de push (app de bureau)
 * ou si le serveur n'est pas configuré pour elle. Chargé à la demande par settings.js. */
import { auth, isKidProfile, isServerMode } from '../data/auth';
import { disablePush, enablePush, type PushFailure, pushAvailable, pushBlocked, pushStateHere, sendTestPush } from '../data/push';
import { t as tr } from '../i18n';
import { detailEl } from './dom.js';
import { card, rowHTML, switchRow } from './settings-ui.js';

const slot = (): Element | null => detailEl?.querySelector('[data-push-slot]') ?? null;
const pid = (): string => auth.profile?.id || '';

const FAILURES: Record<PushFailure, string> = {
  denied: tr('Notifications refusées par le système : autorise-les pour Laststream, puis réessaie.'),
  unsupported: tr('Cet appareil ne peut pas recevoir de notifications push.'),
  unavailable: tr('Les notifications ne sont pas encore disponibles sur ce serveur.'),
  error: tr('Impossible pour le moment : vérifie ta connexion et réessaie.'),
};

function paint(on: boolean, message = ''): void {
  const s = slot();
  if (!s) return;
  const blocked = pushBlocked();
  const desc = blocked
    ? tr('Notifications bloquées pour ce site : autorise-les dans les réglages du navigateur.')
    : tr('Le 1er de chaque mois au soir, sur cet appareil, même app fermée.');
  // eslint-disable-next-line laststream/no-html-sink -- gabarits de settings-ui.js, textes traduits échappés par esc
  s.innerHTML = card(tr('Notifications'),
    switchRow(tr('Récap du mois'), desc, on, 'data-set-pref="push-recap"' + (blocked && !on ? ' disabled' : '')) +
    (on ? rowHTML(tr('Notification d’essai'), tr('Vérifie que les notifications arrivent bien ici.'), () => '<button type="button" class="btn btn-ghost btn-sm" data-push-test>' + tr('Envoyer') + '</button>') : '') +
    '<p class="set-msg" data-push-msg role="status"></p>');
  say(message);
}

function say(text: string): void {
  const m = slot()?.querySelector('[data-push-msg]');
  if (m) m.textContent = text;
}

/** Monte la carte (à rappeler après chaque rendu de la page des réglages). */
export async function mountPushCard(): Promise<void> {
  if (!isServerMode() || isKidProfile() || !slot()) return;
  const id = pid();
  if (!id || !(await pushAvailable(id))) return;
  const on = await pushStateHere(id);
  if (pid() === id) paint(on);
}

/** Interrupteur « Récap du mois » (déjà basculé par la page) : abonne ou désabonne, et revient en arrière si ça échoue. */
export async function togglePush(on: boolean): Promise<void> {
  const id = pid();
  if (!id) return;
  say(on ? tr('Activation…') : '');
  if (!on) {
    try {
      await disablePush(id);
      paint(false);
    } catch {
      paint(true, FAILURES.error);
    }
    return;
  }
  const result = await enablePush(id);
  if (result === true) paint(true, tr('C’est noté : tu seras prévenu au début de chaque mois.'));
  else paint(false, FAILURES[result]);
}

detailEl?.addEventListener('click', async (e) => {
  const btn = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('[data-push-test]') : null;
  if (!btn) return;
  e.preventDefault();
  btn.disabled = true;
  say(tr('Envoi…'));
  const result = await sendTestPush(pid());
  btn.disabled = false;
  if (result === 'ok') say(tr('Envoyée : elle arrive dans quelques secondes.'));
  else if (result === 'gone') paint(false, tr('Cet appareil n’est plus abonné : réactive les notifications.'));
  else say(FAILURES.error);
});

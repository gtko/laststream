/* Connexion par QR code, côté appareil à connecter (TV, ordinateur, tablette…), façon Steam : l'écran de connexion affiche
 * un QR code et un code court ; un téléphone déjà connecté à Laststream le scanne (ou saisit le code dans Réglages) et
 * valide ; cet appareil reçoit alors sa propre session. Chargé à la demande par l'écran de connexion (auth-ui.js). */
import { cancelDeviceLogin, pollDeviceLogin, startDeviceLogin, type DeviceLoginStart } from '../data/deviceLoginApi';
import { signInWithDevice, type AuthStatus } from '../data/auth';
import { requireBase } from '../data/config';
import { UserApiError } from '../data/userApi';
import { isTvDevice, isWebOs } from './device';
import { qrSvg } from './qrcode';
import { t as tr } from '../i18n';
import '../styles/qr-login.css';

/** Nouvel essai après une coupure du réseau ou une limite atteinte. */
const RETRY_MS = 5000;
/** Marge avant l'échéance : le code est renouvelé avant de ne plus rien valoir. */
const RENEW_MARGIN_MS = 5000;

/** Adresse codée dans le QR code : la page « Connecter un appareil » de l'interface web, code compris. */
export const approveUrl = (base: string, code: string): string => base.replace(/\/+$/, '') + '/#/appareil/' + code.replace('-', '');

/** Nom montré au téléphone (« TV LG ») ; sans nom, le serveur décrit l'appareil par son navigateur. */
export function deviceHint(): string | undefined {
  if (isWebOs()) return tr('TV LG');
  return isTvDevice() ? tr('TV') : undefined;
}

/** Erreur après laquelle on retente plus tard plutôt que de renouveler le code. */
const isTransient = (err: unknown): err is UserApiError =>
  err instanceof UserApiError && (err.code === 'network' || err.status === 429 || err.status >= 500);

/** Gabarit de la vue : QR code, étapes, code à saisir, état. */
export function qrLoginHTML(): string {
  return '<div class="qrl" data-qrl>' +
    '<div class="qrl-qr is-empty" data-qrl-qr aria-live="polite"></div>' +
    '<div class="qrl-how"><ol class="qrl-steps">' +
    '<li>' + tr('Scanne ce QR code avec l’appareil photo de ton téléphone.') + '</li>' +
    '<li>' + tr('Sur ton téléphone connecté à Laststream, touche « Connecter ».') + '</li></ol>' +
    '<p class="qrl-alt">' + tr('Ou dans Laststream sur ton téléphone : Réglages, Lecture, « Connecter un appareil », puis saisis ce code :') + '</p>' +
    '<p class="qrl-code" data-qrl-code aria-label="' + tr('Code de connexion') + '">····-····</p>' +
    '<p class="qrl-status" data-qrl-status role="status"></p></div></div>';
}

/**
 * Lance la connexion par QR code dans `host` (qui contient `qrLoginHTML()`). Le code est renouvelé avant son échéance ;
 * tout s'arrête dès que `host` quitte la page (la demande en cours est abandonnée). `onSignedIn` reçoit l'état de
 * connexion une fois la session reçue.
 */
export function mountQrLogin(host: HTMLElement, onSignedIn: (status: AuthStatus) => void): void {
  const qrEl = host.querySelector('[data-qrl-qr]') as HTMLElement;
  const codeEl = host.querySelector('[data-qrl-code]') as HTMLElement;
  const statusEl = host.querySelector('[data-qrl-status]') as HTMLElement;
  let current: DeviceLoginStart | null = null;
  let timer = 0;
  let done = false;

  const alive = (): boolean => {
    if (done) return false;
    if (host.isConnected) return true;
    done = true;
    clearTimeout(timer);
    if (current) void cancelDeviceLogin(current.poll).catch(() => undefined);
    return false;
  };
  const later = (fn: () => void, ms: number): void => {
    clearTimeout(timer);
    timer = window.setTimeout(() => { if (alive()) fn(); }, ms);
  };
  const say = (text: string): void => { statusEl.textContent = text; };

  function show(req: DeviceLoginStart): void {
    current = req;
    qrEl.replaceChildren(qrSvg(approveUrl(requireBase(), req.code), tr('QR code de connexion')));
    qrEl.classList.remove('is-empty');
    codeEl.textContent = req.code;
    say(tr('En attente de ton téléphone…'));
  }

  async function begin(): Promise<void> {
    current = null;
    qrEl.classList.add('is-empty');
    try {
      const req = await startDeviceLogin(deviceHint());
      if (!alive()) { void cancelDeviceLogin(req.poll).catch(() => undefined); return; }
      show(req);
      later(() => void poll(), req.interval * 1000);
    } catch (err) {
      if (!alive()) return;
      if (isTransient(err)) {
        say(tr('Serveur injoignable, nouvel essai dans un instant…'));
        later(() => void begin(), (err.retryAfterSec ?? 0) * 1000 || RETRY_MS);
        return;
      }
      qrEl.replaceChildren();
      say(tr('La connexion par QR code n’est pas disponible sur ce serveur. Utilise ton nom d’utilisateur et ton mot de passe.'));
    }
  }

  async function poll(): Promise<void> {
    const req = current;
    if (!req) return;
    if (Date.now() >= Date.parse(req.expiresAt) - RENEW_MARGIN_MS) { void cancelDeviceLogin(req.poll).catch(() => undefined); void begin(); return; }
    try {
      const res = await pollDeviceLogin(req.poll);
      if (!alive()) return;
      if (res.status === 'pending') { later(() => void poll(), req.interval * 1000); return; }
      done = true;
      current = null;
      say(tr('Connexion…'));
      onSignedIn(await signInWithDevice(res));
    } catch (err) {
      if (!alive()) return;
      // Code refusé par le téléphone, échu ou abandonné : un nouveau code s'affiche.
      if (isTransient(err)) later(() => void poll(), RETRY_MS);
      else void begin();
    }
  }

  void begin();
}

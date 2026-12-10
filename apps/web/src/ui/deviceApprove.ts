/* Page « Connecter un appareil » (#/appareil, #/appareil/<code>) : le téléphone valide la connexion d'une TV ou d'un autre
 * appareil qui affiche un QR code sur son écran de connexion (ui/qrLogin.ts). Le QR code mène ici avec le code ; sans
 * appareil photo, on saisit le code affiché. Module chargé à la demande. */
import '../styles/qr-login.css';
import { approveDeviceLogin, denyDeviceLogin, deviceLoginInfo } from '../data/deviceLoginApi';
import { auth } from '../data/auth';
import { UserApiError } from '../data/userApi';
import { detailEl } from './dom.js';
import { teardownFiche } from './fiche.js';
import { topBar } from './fragments';
import { state } from './state.js';
import { esc } from './util';
import { t as tr } from '../i18n';

const root = detailEl as HTMLElement;
/** Code canonique (8 signes, sans tiret) lu dans l'adresse ou saisi, ou null. */
const CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;
let runId = 0;

/** Code saisi (minuscules, tiret, espaces tolérés) ramené à sa forme canonique, ou null. */
export function cleanCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  return CODE_RE.test(code) ? code : null;
}

/** Code affiché en deux blocs (« ABCD-EFGH »). */
const pretty = (code: string): string => code.slice(0, 4) + '-' + code.slice(4);

/** Message d'une erreur du serveur sur un code. */
export function codeErrorText(err: unknown): string {
  const code = err instanceof UserApiError ? err.code : '';
  if (code === 'code_invalid') return tr('Ce code ne correspond à aucun appareil. Vérifie-le sur l’écran à connecter.');
  if (code === 'code_expired') return tr('Ce code a expiré. L’appareil en affiche un nouveau : scanne-le à nouveau.');
  if (code === 'code_used') return tr('Cet appareil est déjà connecté.');
  if (code === 'rate_limited') return tr('Trop d’essais. Patiente une minute puis réessaie.');
  if (code === 'network') return tr('Serveur injoignable. Vérifie ta connexion puis réessaie.');
  return tr('Une erreur est survenue.');
}

const body = (): HTMLElement | null => root.querySelector<HTMLElement>('[data-dva-body]');

function paint(html: string, focus?: string): void {
  const el = body();
  if (!el) return;
  el.innerHTML = html; // eslint-disable-line laststream/no-html-sink -- gabarits fixes, nom de l'appareil échappé par esc
  if (focus) el.querySelector<HTMLElement>(focus)?.focus();
}

const errorHTML = (msg: string): string => (msg ? '<p class="dva-error" role="alert">' + esc(msg) + '</p>' : '');

/** Saisie du code affiché par l'appareil. */
function enterView(msg = '', value = ''): void {
  paint('<form class="dva-form" data-dva-form><label class="dva-label" for="dva-code">' + tr('Code affiché sur l’appareil') + '</label>' +
    '<input id="dva-code" class="dva-input" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="ABCD-EFGH" value="' + esc(value) + '">' +
    errorHTML(msg) + '<button type="submit" class="btn btn-primary">' + tr('Continuer') + '</button></form>', '#dva-code');
}

/** Demande lue : nom de l'appareil, compte qui sera connecté, Connecter / Ce n'est pas moi. */
async function confirmView(code: string): Promise<void> {
  const id = ++runId;
  paint('<p class="dva-wait" aria-busy="true">' + tr('Recherche de l’appareil…') + '</p>');
  try {
    const info = await deviceLoginInfo(code);
    if (id !== runId) return;
    if (info.state === 'approved') { doneView(info.device); return; }
    paint('<div class="dva-card"><p class="dva-ask">' + tr('<strong>{device}</strong> demande à se connecter à ton compte <strong>{user}</strong>.', { device: esc(info.device), user: esc(auth.username) }) + '</p>' +
      '<p class="dva-code">' + pretty(code) + '</p>' +
      '<p class="dva-hint">' + tr('Vérifie que ce code est bien celui affiché sur l’appareil. Il aura accès à tes profils, comme s’il s’était connecté avec ton mot de passe.') + '</p>' +
      '<div class="dva-actions" data-nav><button type="button" class="btn btn-primary" data-dva-approve="' + code + '">' + tr('Connecter') + '</button>' +
      '<button type="button" class="btn btn-ghost" data-dva-deny="' + code + '">' + tr('Ce n’est pas moi') + '</button></div></div>', '[data-dva-approve]');
  } catch (err) {
    if (id === runId) enterView(codeErrorText(err), pretty(code));
  }
}

function doneView(device: string): void {
  paint('<div class="dva-card dva-done" role="status"><p class="dva-ask">' + tr('C’est fait : <strong>{device}</strong> est connecté.', { device: esc(device) }) + '</p>' +
    '<p class="dva-hint">' + tr('L’appareil ouvre ton compte dans un instant. Tu peux poser ton téléphone.') + '</p>' +
    '<a class="btn" href="#/">' + tr('Retour à l’accueil') + '</a></div>', '.dva-done a');
}

async function approve(code: string, button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  const device = root.querySelector('.dva-ask strong')?.textContent ?? '';
  try {
    await approveDeviceLogin(code);
    doneView(device);
  } catch (err) {
    button.disabled = false;
    enterView(codeErrorText(err), pretty(code));
  }
}

async function deny(code: string): Promise<void> {
  try { await denyDeviceLogin(code); } catch (_) { /* demande déjà partie : rien à refuser */ }
  paint('<div class="dva-card" role="status"><p class="dva-ask">' + tr('Demande refusée : rien n’a été connecté.') + '</p>' +
    '<button type="button" class="btn" data-dva-again>' + tr('Saisir un autre code') + '</button></div>', '[data-dva-again]');
}

/** Ouvre la page ; `raw` : code venu du QR code (vide : saisie). */
export function showDeviceApprove(raw = ''): void {
  teardownFiche();
  state.kind = 'device';
  runId++;
  document.title = tr('Connecter un appareil · Laststream');
  root.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink -- gabarit fixe
    '<article class="svc-page dva-page" aria-labelledby="dva-title"><header class="dva-head">' +
    '<p class="svc-eyebrow">' + tr('Compte') + '</p><h1 class="dva-title" id="dva-title" tabindex="-1">' + tr('Connecter un appareil') + '</h1>' +
    '<p class="dva-intro">' + tr('Sur la TV ou l’ordinateur à connecter, choisis « Se connecter avec mon téléphone » : scanne le QR code affiché, ou saisis son code ici.') + '</p>' +
    '</header><div class="dva-body" data-dva-body></div></article>';
  const code = cleanCode(raw);
  if (code) void confirmView(code);
  else enterView();
}

root.addEventListener('submit', (e) => {
  const form = e.target instanceof HTMLFormElement && e.target.matches('[data-dva-form]') ? e.target : null;
  if (!form) return;
  e.preventDefault();
  const value = (form.elements.namedItem('code') as HTMLInputElement).value;
  const code = cleanCode(value);
  if (code) void confirmView(code);
  else enterView(tr('Le code compte 8 lettres ou chiffres, comme ABCD-EFGH.'), value);
});

root.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || !t.closest('.dva-page')) return;
  const ok = t.closest<HTMLButtonElement>('[data-dva-approve]');
  if (ok) { void approve(ok.dataset.dvaApprove ?? '', ok); return; }
  const no = t.closest<HTMLElement>('[data-dva-deny]');
  if (no) { void deny(no.dataset.dvaDeny ?? ''); return; }
  if (t.closest('[data-dva-again]')) enterView();
});

/* Carte « Trakt et Simkl » des réglages (LAST-1684), par profil. Connexion par code : l'app affiche un code court (et
 * un QR code, pratique depuis la TV) à saisir sur trakt.tv/activate depuis un téléphone ; le serveur garde les jetons.
 * Ensuite : options (vus, Ma liste, en cours de lecture, reprises), synchro à la demande, déliaison. */
import { auth, canAdmin, isServerMode, refreshRemote } from '../data/auth';
import { getSyncState, pollDevice, runSync, setSyncOptions, startDevice, unlinkSync } from '../data/syncApi';
import { confirmDialog } from './admin-dialog.js';
import { detailEl, toast } from './dom.js';
import { qrSvg } from './qrcode.js';
import { card } from './settings-ui.js';
import { esc } from './util.js';
import { t as tr, intlLocale } from '../i18n';
import '../styles/sync.css';

/** État de la carte : services lus sur le serveur, connexion en cours, message. */
const ui = { services: null, device: null, timer: 0, busy: false, msg: '', msgBad: false };

const profileId = () => (auth.profile ? auth.profile.id : '');
const slot = () => detailEl.querySelector('[data-sync-slot]');

const ERROR_TEXT = {
  reconnect: tr('Trakt a refusé l’accès : reconnecte le compte.'),
  unavailable: tr('Trakt ne répond pas pour le moment. Nouvel essai plus tard.'),
  busy: tr('Une synchro est déjà en cours.'),
};

const OPTIONS = [
  ['history', tr('Films et épisodes vus'), tr('Dans les deux sens. Rien n’est jamais retiré de l’historique par la synchro.')],
  ['watchlist', tr('« Ma liste » ↔ watchlist'), tr('Un ajout ou un retrait d’un côté est repris de l’autre.')],
  ['scrobble', tr('En cours de lecture'), tr('Trakt affiche ce que tu regardes, et le marque vu à la fin.')],
  ['playback', tr('Reprendre la lecture'), tr('Un film mis en pause dans une autre app reprend au bon endroit ici.')],
];

function ago(iso) {
  if (!iso) return tr('jamais');
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return tr('à l’instant');
  if (min < 60) return tr('il y a {n} min', { n: min });
  return new Date(iso).toLocaleString(intlLocale(), { dateStyle: 'medium', timeStyle: 'short' });
}

function sw(key, on) {
  return '<button type="button" class="set-switch" role="switch" data-sync-opt="' + key + '" aria-checked="' + (on ? 'true' : 'false') + '"' +
    (ui.busy ? ' disabled' : '') + ' aria-label="' + esc(OPTIONS.find((o) => o[0] === key)[1]) + '"><span class="set-switch-k"></span></button>';
}

function row(label, desc, control) {
  return '<div class="set-row" data-nav><div class="set-row-t"><span class="set-row-l">' + esc(label) + '</span>' +
    (desc ? '<span class="set-row-d">' + esc(desc) + '</span>' : '') + '</div><div class="set-row-c">' + control + '</div></div>';
}

const msgHTML = () => (ui.msg ? '<p class="set-hint sync-msg' + (ui.msgBad ? ' is-bad' : '') + '" role="status">' + esc(ui.msg) + '</p>' : '<p class="set-hint sync-msg" role="status"></p>');

function deviceHTML(d) {
  const url = d.verificationUrl;
  return '<div class="sync-device">' +
    '<div class="sync-device-t"><p class="set-hint">' + tr('Sur ton téléphone ou ton ordinateur, ouvre') + ' <a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(url.replace(/^https?:\/\//, '')) + '</a> ' + tr('et saisis ce code :') + '</p>' +
    '<p class="sync-code" aria-label="' + esc(tr('Code à saisir')) + '">' + esc(d.userCode) + '</p>' +
    '<p class="set-hint">' + tr('En attente de ta validation sur Trakt…') + '</p>' +
    '<div class="set-actions"><button type="button" class="btn btn-ghost btn-sm" data-sync-cancel>' + tr('Annuler') + '</button></div></div>' +
    '<div class="sync-qr" data-sync-qr aria-hidden="true"></div></div>';
}

function traktHTML(s) {
  if (!s.configured) {
    return '<p class="set-hint">' + (canAdmin()
      ? tr('Pour activer Trakt, pose le Client ID et le Client Secret de ton application Trakt dans Administration › Plateforme › Clés des services.')
      : tr('Trakt n’est pas encore activé sur ce serveur.')) + '</p>';
  }
  if (ui.device) return deviceHTML(ui.device);
  const link = s.link;
  if (!link) {
    return '<p class="set-hint">' + tr('Relie ce profil à ton compte Trakt : tes films et séries vus, ta watchlist et ce que tu regardes restent les mêmes partout. Chaque profil a son propre compte.') + '</p>' +
      msgHTML() + '<div class="set-actions"><button type="button" class="btn btn-primary" data-sync-connect' + (ui.busy ? ' disabled' : '') + '>' + tr('Connecter Trakt') + '</button></div>';
  }
  const err = link.lastError ? ERROR_TEXT[link.lastError] || ERROR_TEXT.unavailable : '';
  return row(tr('Compte Trakt'), err, '<span class="set-val">' + esc(link.username || tr('connecté')) + '</span>') +
    row(tr('Dernière synchro'), '', '<span class="set-val">' + esc(ago(link.lastSyncAt)) + '</span>') +
    OPTIONS.map(([k, l, d]) => row(l, d, sw(k, link.options[k]))).join('') + msgHTML() +
    '<div class="set-actions">' +
    (link.lastError === 'reconnect' ? '<button type="button" class="btn btn-primary btn-sm" data-sync-connect>' + tr('Reconnecter') + '</button>' : '') +
    '<button type="button" class="btn btn-ghost btn-sm" data-sync-run' + (ui.busy ? ' disabled' : '') + '>' + tr('Synchroniser maintenant') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm sub-danger" data-sync-unlink' + (ui.busy ? ' disabled' : '') + '>' + tr('Déconnecter') + '</button></div>';
}

function paint() {
  const el = slot();
  if (!el || !ui.services) return;
  const trakt = ui.services.trakt;
  // Rien à montrer à un profil quand le serveur n'a pas Trakt (sauf au propriétaire, pour qu'il sache quoi poser).
  if (!trakt.configured && !canAdmin()) { el.innerHTML = ''; return; }
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes dynamiques (nom, code, adresse) échappés par esc
  el.innerHTML = card(tr('Trakt'), traktHTML(trakt), { attrs: 'id="sync-card"', desc: tr('Synchro de l’historique, de « Ma liste » et de la lecture en cours.') }) ;
  const qr = el.querySelector('[data-sync-qr]');
  if (qr && ui.device) qr.appendChild(qrSvg(ui.device.verificationUrl, tr('QR code vers la page Trakt')));
}

function say(text, bad = false) {
  ui.msg = text;
  ui.msgBad = bad;
  const m = slot()?.querySelector('.sync-msg');
  if (m) { m.textContent = text; m.classList.toggle('is-bad', bad); } else paint();
}

/** Monte la carte dans son emplacement (appelée après chaque rendu de la page des réglages). */
export async function mountSyncCard() {
  if (!isServerMode() || !slot()) return;
  if (ui.device && ui.device.profileId !== profileId()) stopDevice();
  try {
    ui.services = (await getSyncState(profileId())).services;
  } catch {
    return; // serveur ancien sans /sync : pas de carte
  }
  paint();
}

function stopDevice() {
  clearTimeout(ui.timer);
  ui.timer = 0;
  ui.device = null;
}

async function connect() {
  ui.busy = true;
  paint();
  try {
    ui.device = { ...(await startDevice(profileId(), 'trakt')), profileId: profileId() };
    ui.busy = false;
    paint();
    schedulePoll(ui.device.interval);
  } catch {
    ui.busy = false;
    ui.device = null;
    say(tr('Impossible de joindre Trakt pour le moment.'), true);
  }
}

function schedulePoll(intervalSec) {
  clearTimeout(ui.timer);
  ui.timer = setTimeout(() => void poll(), Math.max(2, intervalSec) * 1000);
}

async function poll() {
  const d = ui.device;
  if (!d) return;
  if (!slot() || d.profileId !== profileId()) { stopDevice(); return; } // page quittée ou profil changé
  let res;
  try {
    res = await pollDevice(profileId(), 'trakt', d.pending);
  } catch (err) {
    // Code refusé (scellé pour un autre profil, altéré) : on arrête ; coupure réseau : on réessaie plus lentement.
    if (err && err.status === 400) { stopDevice(); paint(); say(tr('Le code a expiré. Recommence.'), true); return; }
    schedulePoll(d.interval * 2);
    return;
  }
  if (ui.device !== d) return;
  if (res.status === 'pending') { schedulePoll(d.interval); return; }
  if (res.status === 'slow_down') { d.interval += 5; schedulePoll(d.interval); return; }
  stopDevice();
  if (res.status !== 'connected') {
    paint();
    say(res.status === 'denied' ? tr('Connexion refusée sur Trakt.') : tr('Le code a expiré. Recommence.'), true);
    return;
  }
  ui.services.trakt.link = res.link || null;
  ui.msg = tr('Compte relié. Première synchro en cours…');
  ui.msgBad = false;
  paint();
  await syncNow(true);
}

const countsText = (c) => {
  const parts = [];
  if (c.watchedIn) parts.push(tr('{n} vus reçus', { n: c.watchedIn }));
  if (c.watchedOut) parts.push(tr('{n} vus envoyés', { n: c.watchedOut }));
  if (c.listIn + c.listOut) parts.push(tr('{n} titres de liste', { n: c.listIn + c.listOut }));
  if (c.listRemovedIn + c.listRemovedOut) parts.push(tr('{n} retirés', { n: c.listRemovedIn + c.listRemovedOut }));
  if (c.resumeIn) parts.push(tr('{n} reprises', { n: c.resumeIn }));
  return parts.length ? tr('Synchro faite : {v}.', { v: parts.join(', ') }) : tr('Tout était déjà à jour.');
};

async function syncNow(force) {
  ui.busy = true;
  paint();
  try {
    const res = await runSync(profileId(), 'trakt', force);
    ui.services.trakt.link = res.link || ui.services.trakt.link;
    ui.busy = false;
    paint();
    say(res.unchanged ? tr('Tout était déjà à jour.') : countsText(res.counts));
    if (!res.unchanged) void refreshRemote().catch(() => undefined);
  } catch (err) {
    ui.busy = false;
    const code = err && typeof err.code === 'string' ? err.code.replace(/^sync_/, '') : '';
    try { ui.services = (await getSyncState(profileId())).services; } catch { /* état inchangé */ }
    paint();
    say(ERROR_TEXT[code] || ERROR_TEXT.unavailable, true);
  }
}

async function toggle(btn) {
  const link = ui.services?.trakt.link;
  if (!link) return;
  const key = btn.dataset.syncOpt;
  const on = btn.getAttribute('aria-checked') !== 'true';
  btn.setAttribute('aria-checked', String(on));
  try {
    const res = await setSyncOptions(profileId(), 'trakt', { [key]: on });
    if (res.link) ui.services.trakt.link = res.link;
  } catch {
    btn.setAttribute('aria-checked', String(!on));
    toast(tr('Réglage non enregistré.'));
  }
}

async function unlink() {
  const ok = await confirmDialog({
    title: tr('Déconnecter Trakt ?'),
    message: tr('La synchro s’arrête pour ce profil. Rien n’est effacé, ni ici ni sur Trakt.'),
    confirmLabel: tr('Déconnecter'),
    danger: true,
  });
  if (!ok) return;
  try {
    await unlinkSync(profileId(), 'trakt');
    ui.services.trakt.link = null;
    ui.msg = '';
    paint();
  } catch {
    say(tr('Déconnexion impossible pour le moment.'), true);
  }
}

detailEl.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  const el = slot();
  if (!t || !el || !el.contains(t)) return;
  if (t.closest('[data-sync-connect]')) { e.preventDefault(); void connect(); } else if (t.closest('[data-sync-cancel]')) { stopDevice(); paint(); } else if (t.closest('[data-sync-run]')) { e.preventDefault(); void syncNow(true); } else if (t.closest('[data-sync-unlink]')) { e.preventDefault(); void unlink(); } else {
    const opt = t.closest('[data-sync-opt]');
    if (opt && !opt.disabled) { e.preventDefault(); void toggle(opt); }
  }
});

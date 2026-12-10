/* Cartes « Trakt » et « Simkl » des réglages (LAST-1684), par profil. Connexion par code : l'app affiche un code court (et
 * un QR code, pratique depuis la TV) à saisir sur le site du service depuis un téléphone ; le serveur garde les jetons.
 * Ensuite : options (vus, À regarder plus tard, en cours de lecture, reprises), synchro à la demande, déliaison. Chaque service a sa
 * carte, visible dès que le propriétaire du serveur a posé ses identifiants. */
import { auth, canAdmin, isServerMode, refreshRemote } from '../data/auth';
import { getSyncState, pollDevice, runSync, setSyncOptions, startDevice, unlinkSync } from '../data/syncApi';
import { confirmDialog } from './admin-dialog';
import { detailEl, toast } from './dom.js';
import { qrSvg } from './qrcode';
import { card } from './settings-ui';
import { esc } from './util';
import { t as tr, intlLocale } from '../i18n';
import '../styles/sync.css';
import type { DeviceCode, SyncCounts, SyncOptions, SyncService, SyncServiceState } from '../data/syncApi';
import { unlockFeature } from '../data/features';

type Services = Record<SyncService, SyncServiceState>;
type Device = DeviceCode & { service: SyncService; profileId: string };
const root = detailEl as HTMLElement;

const SERVICES: SyncService[] = ['trakt', 'simkl'];
const NAMES: Record<SyncService, string> = { trakt: 'Trakt', simkl: 'Simkl' };

/** État des cartes : services lus sur le serveur, connexion en cours (un service à la fois), messages par service. */
const ui: {
  services: Services | null;
  device: Device | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  busy: Partial<Record<SyncService, boolean>>;
  msg: Partial<Record<SyncService, { text: string; bad: boolean } | null>>;
} = { services: null, device: null, timer: undefined, busy: {}, msg: {} };
const svc = () => ui.services as Services;

const profileId = () => (auth.profile ? auth.profile.id : '');
const slot = () => root.querySelector('[data-sync-slot]');
const cardOf = (service: SyncService) => slot()?.querySelector('[data-sync-service="' + service + '"]') || null;

function errorText(code: string, s: SyncService) {
  const name = NAMES[s];
  if (code === 'reconnect') return tr('{s} a refusé l’accès : reconnecte le compte.', { s: name });
  if (code === 'busy') return tr('Une synchro est déjà en cours.');
  return tr('{s} ne répond pas pour le moment. Nouvel essai plus tard.', { s: name });
}

function options(s: SyncService): Array<[keyof SyncOptions, string, string]> {
  const name = NAMES[s];
  return [
    ['history', tr('Films et épisodes vus'), tr('Dans les deux sens. Rien n’est jamais retiré de l’historique par la synchro.')],
    s === 'simkl'
      ? ['watchlist', tr('« À regarder plus tard » ↔ « Plan to Watch »'), tr('Un ajout ou un retrait d’un côté est repris de l’autre. Les titres en cours ou terminés sur Simkl gardent leur statut.')]
      : ['watchlist', tr('« À regarder plus tard » ↔ watchlist'), tr('Un ajout ou un retrait d’un côté est repris de l’autre.')],
    ['scrobble', tr('En cours de lecture'), tr('{s} affiche ce que tu regardes, et le marque vu à la fin.', { s: name })],
    ['playback', tr('Reprendre la lecture'), tr('Un film mis en pause dans une autre app reprend au bon endroit ici.')],
  ];
}

function ago(iso: string | null) {
  if (!iso) return tr('jamais');
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return tr('à l’instant');
  if (min < 60) return tr('il y a {n} min', { n: min });
  return new Date(iso).toLocaleString(intlLocale(), { dateStyle: 'medium', timeStyle: 'short' });
}

function sw(s: SyncService, key: string, label: string, on: boolean) {
  return '<button type="button" class="set-switch" role="switch" data-sync-opt="' + key + '" aria-checked="' + (on ? 'true' : 'false') + '"' +
    (ui.busy[s] ? ' disabled' : '') + ' aria-label="' + esc(label) + '"><span class="set-switch-k"></span></button>';
}

function row(label: string, desc: string, control: string) {
  return '<div class="set-row" data-nav><div class="set-row-t"><span class="set-row-l">' + esc(label) + '</span>' +
    (desc ? '<span class="set-row-d">' + esc(desc) + '</span>' : '') + '</div><div class="set-row-c">' + control + '</div></div>';
}

function msgHTML(s: SyncService) {
  const m = ui.msg[s];
  return m && m.text ? '<p class="set-hint sync-msg' + (m.bad ? ' is-bad' : '') + '" role="status">' + esc(m.text) + '</p>' : '<p class="set-hint sync-msg" role="status"></p>';
}

function deviceHTML(d: Device) {
  const url = d.verificationUrl;
  return '<div class="sync-device">' +
    '<div class="sync-device-t"><p class="set-hint">' + tr('Sur ton téléphone ou ton ordinateur, ouvre') + ' <a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(url.replace(/^https?:\/\//, '')) + '</a> ' + tr('et saisis ce code :') + '</p>' +
    '<p class="sync-code" aria-label="' + esc(tr('Code à saisir')) + '">' + esc(d.userCode) + '</p>' +
    '<p class="set-hint">' + esc(tr('En attente de ta validation sur {s}…', { s: NAMES[d.service] })) + '</p>' +
    '<div class="set-actions"><button type="button" class="btn btn-ghost btn-sm" data-sync-cancel>' + tr('Annuler') + '</button></div></div>' +
    '<div class="sync-qr" data-sync-qr aria-hidden="true"></div></div>';
}

function bodyHTML(s: SyncService, st: SyncServiceState) {
  const name = NAMES[s];
  if (!st.configured) {
    return '<p class="set-hint">' + esc(canAdmin()
      ? (s === 'simkl'
        ? tr('Pour activer Simkl, pose le Client ID de ton application Simkl (et son Client Secret s’il en a un) dans Administration › Plateforme › Clés des services.')
        : tr('Pour activer Trakt, pose le Client ID et le Client Secret de ton application Trakt dans Administration › Plateforme › Clés des services.'))
      : tr('{s} n’est pas encore activé sur ce serveur.', { s: name })) + '</p>';
  }
  if (ui.device && ui.device.service === s) return deviceHTML(ui.device);
  const link = st.link;
  const busy = ui.busy[s] ? ' disabled' : '';
  if (!link) {
    return '<p class="set-hint">' + esc(tr('Relie ce profil à ton compte {s} : tes films et séries vus, ta liste et ce que tu regardes restent les mêmes partout. Chaque profil a son propre compte.', { s: name })) + '</p>' +
      msgHTML(s) + '<div class="set-actions"><button type="button" class="btn btn-primary" data-sync-connect' + (busy || (ui.device ? ' disabled' : '')) + '>' + esc(tr('Connecter {s}', { s: name })) + '</button></div>';
  }
  const err = link.lastError ? errorText(link.lastError, s) : '';
  return row(tr('Compte {s}', { s: name }), err, '<span class="set-val">' + esc(link.username || tr('connecté')) + '</span>') +
    row(tr('Dernière synchro'), '', '<span class="set-val">' + esc(ago(link.lastSyncAt)) + '</span>') +
    options(s).map(([k, l, d]) => row(l, d, sw(s, k, l, link.options[k]))).join('') + msgHTML(s) +
    '<div class="set-actions">' +
    (link.lastError === 'reconnect' ? '<button type="button" class="btn btn-primary btn-sm" data-sync-connect>' + tr('Reconnecter') + '</button>' : '') +
    '<button type="button" class="btn btn-ghost btn-sm" data-sync-run' + busy + '>' + tr('Synchroniser maintenant') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm sub-danger" data-sync-unlink' + busy + '>' + tr('Déconnecter') + '</button></div>';
}

function cardHTML(s: SyncService, st: SyncServiceState) {
  // Simkl demande d'être cité là où ses données apparaissent.
  const credit = s === 'simkl' ? '<p class="set-hint sync-credit">' + tr('Synchro assurée par') + ' <a href="https://simkl.com" target="_blank" rel="noopener noreferrer">Simkl</a></p>' : '';
  return card(NAMES[s], bodyHTML(s, st) + credit, {
    attrs: 'id="sync-card-' + s + '" data-sync-service="' + s + '"',
    desc: tr('Synchro de l’historique, de « À regarder plus tard » et de la lecture en cours.'),
  });
}

function paint() {
  const el = slot();
  if (!el || !ui.services) return;
  // Rien à montrer à un profil pour un service que le serveur n'a pas (sauf au propriétaire, pour qu'il sache quoi poser).
  const services = ui.services;
  const html = SERVICES.filter((s) => services[s] && (services[s].configured || canAdmin())).map((s) => cardHTML(s, services[s])).join('');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes dynamiques (nom, code, adresse) échappés par esc
  el.innerHTML = html;
  const qr = el.querySelector('[data-sync-qr]');
  if (qr && ui.device) qr.appendChild(qrSvg(ui.device.verificationUrlComplete || ui.device.verificationUrl, tr('QR code vers la page {s}', { s: NAMES[ui.device.service] })));
}

function say(s: SyncService, text: string, bad = false) {
  ui.msg[s] = { text, bad };
  const m = cardOf(s)?.querySelector('.sync-msg');
  if (m) { m.textContent = text; m.classList.toggle('is-bad', bad); } else paint();
}

/** Monte les cartes dans leur emplacement (appelée après chaque rendu de la page des réglages). */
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
  ui.timer = undefined;
  ui.device = null;
}

async function connect(s: SyncService) {
  ui.busy[s] = true;
  paint();
  try {
    ui.device = { ...(await startDevice(profileId(), s)), service: s, profileId: profileId() };
    ui.busy[s] = false;
    paint();
    schedulePoll(ui.device!.interval);
  } catch {
    ui.busy[s] = false;
    ui.device = null;
    say(s, tr('Impossible de joindre {s} pour le moment.', { s: NAMES[s] }), true);
  }
}

function schedulePoll(intervalSec: number) {
  clearTimeout(ui.timer);
  ui.timer = setTimeout(() => void poll(), Math.max(2, intervalSec) * 1000);
}

async function poll() {
  const d = ui.device;
  if (!d) return;
  if (!slot() || d.profileId !== profileId()) { stopDevice(); return; } // page quittée ou profil changé
  const s = d.service;
  let res: Awaited<ReturnType<typeof pollDevice>>;
  try {
    res = await pollDevice(profileId(), s, d.pending);
  } catch (err) {
    // Code refusé (scellé pour un autre profil, altéré) : on arrête ; coupure réseau : on réessaie plus lentement.
    if (err && (err as { status?: number }).status === 400) { stopDevice(); paint(); say(s, tr('Le code a expiré. Recommence.'), true); return; }
    schedulePoll(d.interval * 2);
    return;
  }
  if (ui.device !== d) return;
  if (res.status === 'pending') { schedulePoll(d.interval); return; }
  if (res.status === 'slow_down') { d.interval += 5; schedulePoll(d.interval); return; }
  stopDevice();
  if (res.status !== 'connected') {
    paint();
    say(s, res.status === 'denied' ? tr('Connexion refusée sur {s}.', { s: NAMES[s] }) : tr('Le code a expiré. Recommence.'), true);
    return;
  }
  svc()[s].link = res.link || null;
  unlockFeature('trakt');
  ui.msg[s] = { text: tr('Compte relié. Première synchro en cours…'), bad: false };
  paint();
  await syncNow(s, true);
}

const countsText = (c: SyncCounts) => {
  const parts: string[] = [];
  if (c.watchedIn) parts.push(tr('{n} vus reçus', { n: c.watchedIn }));
  if (c.watchedOut) parts.push(tr('{n} vus envoyés', { n: c.watchedOut }));
  if (c.listIn + c.listOut) parts.push(tr('{n} titres de liste', { n: c.listIn + c.listOut }));
  if (c.listRemovedIn + c.listRemovedOut) parts.push(tr('{n} retirés', { n: c.listRemovedIn + c.listRemovedOut }));
  if (c.resumeIn) parts.push(tr('{n} reprises', { n: c.resumeIn }));
  return parts.length ? tr('Synchro faite : {v}.', { v: parts.join(', ') }) : tr('Tout était déjà à jour.');
};

async function syncNow(s: SyncService, force: boolean) {
  ui.busy[s] = true;
  paint();
  try {
    const res = await runSync(profileId(), s, force);
    svc()[s].link = res.link || svc()[s].link;
    ui.busy[s] = false;
    paint();
    say(s, res.unchanged ? tr('Tout était déjà à jour.') : countsText(res.counts));
    if (!res.unchanged) void refreshRemote().catch(() => undefined);
  } catch (err) {
    ui.busy[s] = false;
    const e = err as { code?: unknown } | null;
    const code = e && typeof e.code === 'string' ? e.code.replace(/^sync_/, '') : '';
    try { ui.services = (await getSyncState(profileId())).services; } catch { /* état inchangé */ }
    paint();
    say(s, errorText(code, s), true);
  }
}

async function toggle(s: SyncService, btn: HTMLElement) {
  const link = ui.services?.[s]?.link;
  if (!link) return;
  const key = btn.dataset.syncOpt as keyof SyncOptions;
  const on = btn.getAttribute('aria-checked') !== 'true';
  btn.setAttribute('aria-checked', String(on));
  try {
    const res = await setSyncOptions(profileId(), s, { [key]: on });
    if (res.link) svc()[s].link = res.link;
  } catch {
    btn.setAttribute('aria-checked', String(!on));
    toast(tr('Réglage non enregistré.'));
  }
}

async function unlink(s: SyncService) {
  const name = NAMES[s];
  const ok = await confirmDialog({
    title: tr('Déconnecter {s} ?', { s: name }),
    message: tr('La synchro s’arrête pour ce profil. Rien n’est effacé, ni ici ni sur {s}.', { s: name }),
    confirmLabel: tr('Déconnecter'),
    danger: true,
  });
  if (!ok) return;
  try {
    await unlinkSync(profileId(), s);
    svc()[s].link = null;
    ui.msg[s] = null;
    paint();
  } catch {
    say(s, tr('Déconnexion impossible pour le moment.'), true);
  }
}

root.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  const el = slot();
  if (!t || !el || !el.contains(t)) return;
  const s = t.closest('[data-sync-service]')?.getAttribute('data-sync-service') as SyncService | undefined;
  if (!s || !NAMES[s]) return;
  if (t.closest('[data-sync-connect]')) { e.preventDefault(); void connect(s); } else if (t.closest('[data-sync-cancel]')) { stopDevice(); paint(); } else if (t.closest('[data-sync-run]')) { e.preventDefault(); void syncNow(s, true); } else if (t.closest('[data-sync-unlink]')) { e.preventDefault(); void unlink(s); } else {
    const opt = t.closest<HTMLButtonElement>('[data-sync-opt]');
    if (opt && !opt.disabled) { e.preventDefault(); void toggle(s, opt); }
  }
});

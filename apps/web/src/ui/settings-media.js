/* Réglages > Sources > « Mes serveurs de médias » (LAST-1667) : Plex, Jellyfin, Emby et dossiers de l'ordinateur ou du NAS.
 * Autant de serveurs que voulu, dans l'ordre choisi : leurs fichiers passent en tête des sources de chaque fiche. Tout reste
 * sur cet appareil (adresses, jetons, index), rien n'est envoyé au compte ni à lastAddon. Les adresses ne sont pas affichées
 * en entier (seul l'hôte), les jetons jamais. */
import { checkPlexPin, createPlexPin, listPlexServers, PlexError } from '../data/migration/plex';
import { folderSupported, forgetFolder, pickFolder, tmdbRefOf } from '../mediaServers/folder';
import { mixedContentBlocked, normalizeServerUrl } from '../mediaServers/http';
import { loginJellyfin } from '../mediaServers/jellyfin';
import { addServer, cachedIndex, getIndex, getServers, MEDIA_SERVERS_CHANGED, moveServer, newServerId, removeServer, updateServer } from '../mediaServers/store';
import { clearEpisodeCache } from '../mediaServers/streams';
import { isSyncing, syncServer } from '../mediaServers/sync';
import { KIND_LABEL, MediaServerError } from '../mediaServers/types';
import { clearSourceCache } from '../sources/load';
import { card, fieldRow } from './settings-ui.js';
import { detailEl } from './dom.js';
import { esc } from './util.js';
import { intlLocale, t as tr } from '../i18n';

const PLEX_POLL_MS = 2000;
const PLEX_WAIT_MS = 5 * 60_000;

/** État de l'écran : formulaire ouvert, progression des lectures, message. */
const ui = { adding: '', plex: null, progress: {}, msg: '', openUnmatched: '' };

const hostOf = (url) => { try { return new URL(url).host; } catch (_) { return ''; } };

function countLabel(index) {
  if (!index) return tr('pas encore lu');
  const movies = index.titles.filter((x) => x.type === 'movie').length;
  const shows = index.titles.length - movies;
  const when = new Date(index.at).toLocaleString(intlLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return tr('{movies} film(s), {shows} série(s) · lu le {when}', { movies, shows, when });
}

function serverRow(sv, i, count) {
  const index = cachedIndex(sv.id);
  const prog = ui.progress[sv.id];
  const where = sv.kind === 'folder' ? (sv.path || '') : hostOf(sv.url);
  const state = !sv.enabled ? tr('désactivé')
    : prog ? (prog.phase === 'match' && prog.total ? tr('association des fichiers… {done}/{total}', prog) : tr('lecture… {done} titre(s)', prog))
      : prog === null ? tr('lecture…') : countLabel(index);
  const unmatched = index && index.unmatched && index.unmatched.length ? index.unmatched : [];
  const open = ui.openUnmatched === sv.id;
  return '<div class="set-row is-stack" data-nav data-ms-row="' + esc(sv.id) + '"><div class="set-row-t">' +
    '<input class="set-input ms-name" type="text" value="' + esc(sv.name) + '" maxlength="60" aria-label="' + esc(tr('Nom du serveur')) + '" data-ms-rename="' + esc(sv.id) + '">' +
    '<span class="set-row-d">' + esc(sv.kind === 'folder' ? tr('Dossier') : KIND_LABEL[sv.kind]) + (where ? ' · ' + esc(where) : '') + ' · ' + esc(state) + '</span>' +
    (unmatched.length ? '<button type="button" class="ms-link" data-ms-unmatched="' + esc(sv.id) + '" aria-expanded="' + open + '">' + esc(tr('{n} fichier(s) sans fiche', { n: unmatched.length })) + '</button>' : '') +
    '</div><div class="set-actions">' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-toggle="' + esc(sv.id) + '">' + (sv.enabled ? tr('Désactiver') : tr('Activer')) + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-sync="' + esc(sv.id) + '"' + (isSyncing(sv.id) ? ' disabled' : '') + '>' + tr('Actualiser') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-up="' + esc(sv.id) + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="' + esc(tr('Monter')) + '">↑</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-down="' + esc(sv.id) + '"' + (i === count - 1 ? ' disabled' : '') + ' aria-label="' + esc(tr('Descendre')) + '">↓</button>' +
    '<button type="button" class="btn btn-ghost btn-sm sub-danger" data-ms-remove="' + esc(sv.id) + '">' + tr('Retirer') + '</button></div>' +
    (open ? unmatchedHTML(sv, unmatched) : '') + '</div>';
}

function unmatchedHTML(sv, list) {
  return '<div class="ms-unmatched"><p class="set-hint">' + esc(tr('Colle le lien de la fiche TMDB (themoviedb.org/movie/… ou /tv/…) pour associer un fichier. Une série s’associe par l’un de ses épisodes.')) + '</p>' +
    list.slice(0, 100).map((f) => '<div class="ms-um-row"><span class="set-row-l">' + esc(f.name) + '</span><span class="set-row-d">' + esc(f.guess || '') + '</span>' +
      '<input class="set-input" type="url" placeholder="https://www.themoviedb.org/movie/…" data-ms-assign="' + esc(sv.id) + '" data-ms-file="' + esc(f.ref) + '" autocomplete="off" spellcheck="false"></div>').join('') +
    (list.length > 100 ? '<p class="set-hint">' + esc(tr('… et {n} autre(s).', { n: list.length - 100 })) + '</p>' : '') + '</div>';
}

function listHTML() {
  const list = getServers();
  return list.length ? list.map((sv, i) => serverRow(sv, i, list.length)).join('') : '<p class="set-msg">' + tr('Aucun serveur ajouté.') + '</p>';
}

function addFormHTML() {
  if (ui.adding === 'jellyfin' || ui.adding === 'emby') {
    const label = KIND_LABEL[ui.adding];
    return '<div class="ms-form" data-ms-form="' + ui.adding + '">' +
      fieldRow(tr('Adresse du serveur {kind}', { kind: label }), tr('Par exemple http://192.168.1.20:8096 chez toi, ou l’adresse https de ton serveur.'), (id) =>
        '<input class="set-input" id="' + id + '" type="url" placeholder="http://192.168.1.20:8096" data-ms-url autocomplete="off" spellcheck="false">', { stack: true }) +
      fieldRow(tr('Nom d’utilisateur'), '', (id) => '<input class="set-input" id="' + id + '" type="text" data-ms-user autocomplete="username">', { stack: true }) +
      fieldRow(tr('Mot de passe'), tr('Envoyé seulement à ton serveur ; Laststream ne le garde pas.'), (id) => '<input class="set-input" id="' + id + '" type="password" data-ms-pass autocomplete="current-password">', { stack: true }) +
      '<div class="set-actions"><button type="button" class="btn btn-primary btn-sm" data-ms-login>' + tr('Se connecter') + '</button><button type="button" class="btn btn-ghost btn-sm" data-ms-cancel>' + tr('Annuler') + '</button></div></div>';
  }
  if (ui.adding === 'plex') {
    const p = ui.plex || {};
    if (p.servers) {
      return '<div class="ms-form"><p class="set-hint">' + tr('Choisis le serveur Plex à ajouter :') + '</p><div class="set-actions">' +
        p.servers.map((sv, i) => '<button type="button" class="btn btn-ghost btn-sm" data-ms-plex-pick="' + i + '">' + esc(sv.name) + (sv.owned ? '' : ' ' + esc(tr('(partagé)'))) + '</button>').join('') +
        '<button type="button" class="btn btn-ghost btn-sm" data-ms-cancel>' + tr('Annuler') + '</button></div></div>';
    }
    return '<div class="ms-form"><p class="set-hint" role="status">' + tr('La page Plex s’est ouverte : connecte-toi et autorise Laststream. Ton mot de passe Plex n’est jamais saisi ici.') +
      (p.authUrl ? ' <a href="' + esc(p.authUrl) + '" target="_blank" rel="noopener">' + tr('Rouvrir la page') + '</a>' : '') + '</p>' +
      '<div class="set-actions"><button type="button" class="btn btn-ghost btn-sm" data-ms-cancel>' + tr('Annuler') + '</button></div></div>';
  }
  const folder = folderSupported();
  return '<div class="set-actions">' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-add="plex">' + tr('Ajouter Plex') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-add="jellyfin">' + tr('Ajouter Jellyfin') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-add="emby">' + tr('Ajouter Emby') + '</button>' +
    (folder ? '<button type="button" class="btn btn-ghost btn-sm" data-ms-add="folder">' + tr('Ajouter un dossier') + '</button>' : '') + '</div>' +
    (folder ? '' : '<p class="set-hint">' + tr('Les dossiers de ton ordinateur ou de ton NAS s’ajoutent depuis l’app ordinateur (Windows, macOS, Linux).') + '</p>');
}

function bodyHTML() {
  return listHTML() + addFormHTML() + '<p class="set-msg" id="ms-msg" role="status">' + esc(ui.msg) + '</p>';
}

/** Carte des réglages (dans le panneau Sources). */
function mediaServersCardHTML() {
  return card(tr('Mes serveurs de médias'), '<div id="ms-dyn">' + bodyHTML() + '</div>', {
    desc: tr('Plex, Jellyfin, Emby ou un dossier de ton ordinateur ou de ton NAS. Leurs films et épisodes apparaissent en tête des sources de la fiche, dans l’ordre de cette liste. Lus par cet appareil seulement.'),
  });
}

function paint() {
  const el = detailEl.querySelector('#ms-dyn');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : noms, chemins et messages échappés par esc
  if (el) el.innerHTML = bodyHTML();
}

const say = (text) => { ui.msg = text || ''; const el = detailEl.querySelector('#ms-msg'); if (el) el.textContent = ui.msg; };
const errText = (err, fallback) => (err instanceof MediaServerError || err instanceof PlexError ? err.message : fallback);

function afterIndexChange() {
  clearSourceCache();
  clearEpisodeCache();
}

async function runSync(sv) {
  ui.progress[sv.id] = null;
  paint();
  try {
    const index = await syncServer(sv, (p) => { ui.progress[sv.id] = p; paint(); });
    delete ui.progress[sv.id];
    afterIndexChange();
    const um = index.unmatched ? index.unmatched.length : 0;
    say(tr('« {name} » : {count}.', { name: sv.name, count: countLabel(index) }) + (um ? ' ' + tr('{n} fichier(s) sans fiche : associe-les à la main.', { n: um }) : ''));
  } catch (err) {
    delete ui.progress[sv.id];
    say(tr('« {name} » : {err}', { name: sv.name, err: errText(err, tr('lecture impossible.')) }));
  }
  paint();
}

async function addPlex() {
  ui.adding = 'plex';
  ui.plex = {};
  paint();
  try {
    const pin = await createPlexPin();
    ui.plex = { pin, authUrl: pin.authUrl };
    window.open(pin.authUrl, '_blank', 'noopener');
    paint();
    const until = Date.now() + PLEX_WAIT_MS;
    let token = null;
    while (!token && Date.now() < until && ui.adding === 'plex' && ui.plex && ui.plex.pin === pin) {
      await new Promise((r) => setTimeout(r, PLEX_POLL_MS));
      token = await checkPlexPin(pin.id).catch((e) => { if (e instanceof PlexError && e.kind === 'expired') throw e; return null; });
    }
    if (ui.adding !== 'plex' || !ui.plex || ui.plex.pin !== pin) return;
    if (!token) throw new PlexError('expired', tr('Autorisation non reçue. Réessaie quand la page Plex est ouverte.'));
    const servers = await listPlexServers(token);
    if (!servers.length) throw new PlexError('other', tr('Aucun serveur Plex trouvé sur ce compte.'));
    if (servers.length === 1) { await choosePlex(servers[0]); return; }
    ui.plex = { servers };
    paint();
  } catch (err) {
    ui.adding = '';
    ui.plex = null;
    paint();
    say(errText(err, tr('Autorisation Plex impossible.')));
  }
}

async function choosePlex(px) {
  const sv = { id: newServerId(), kind: 'plex', name: px.name, url: px.uris[0], uris: px.uris, token: px.token, enabled: true, addedAt: Date.now() };
  ui.adding = '';
  ui.plex = null;
  addServer(sv);
  await runSync(sv);
}

async function login(kind) {
  const form = detailEl.querySelector('[data-ms-form]');
  const url = normalizeServerUrl(form?.querySelector('[data-ms-url]')?.value || '');
  const user = (form?.querySelector('[data-ms-user]')?.value || '').trim();
  const pass = form?.querySelector('[data-ms-pass]')?.value || '';
  if (!url) { say(tr('Adresse du serveur invalide.')); return; }
  if (mixedContentBlocked(url)) { say(tr('Un navigateur ne peut pas joindre une adresse http : utilise l’adresse https du serveur, ou l’app ordinateur ou Android.')); return; }
  if (!user) { say(tr('Indique ton nom d’utilisateur.')); return; }
  say(tr('Connexion…'));
  try {
    const session = await loginJellyfin(kind, url, user, pass);
    const sv = { id: newServerId(), kind, name: session.serverName || KIND_LABEL[kind], url: session.url, token: session.token, userId: session.userId, enabled: true, addedAt: Date.now() };
    ui.adding = '';
    addServer(sv);
    await runSync(sv);
  } catch (err) {
    say(errText(err, tr('Connexion impossible.')));
  }
}

async function addFolder() {
  try {
    const picked = await pickFolder();
    if (!picked) return;
    const existing = getServers().find((x) => x.kind === 'folder' && x.userId === picked.id);
    if (existing) { say(tr('Ce dossier est déjà dans la liste.')); return; }
    const sv = { id: newServerId(), kind: 'folder', name: picked.name, url: '', token: '', userId: picked.id, path: picked.path, enabled: true, addedAt: Date.now() };
    addServer(sv);
    await runSync(sv);
  } catch (err) {
    say(errText(err, tr('Lecture du dossier impossible.')));
  }
}

async function assign(input) {
  const sv = getServers().find((x) => x.id === input.dataset.msAssign);
  if (!sv) return;
  const file = input.dataset.msFile;
  const index = await getIndex(sv.id);
  const um = index && index.unmatched ? index.unmatched.find((f) => f.ref === file) : null;
  const ref = tmdbRefOf(input.value, um && /S\d+E\d+/.test(um.guess || '') ? 'tv' : 'movie');
  if (!ref) { say(tr('Lien TMDB illisible.')); return; }
  updateServer(sv.id, { overrides: { ...sv.overrides, [file]: ref } });
  const fresh = getServers().find((x) => x.id === sv.id);
  if (fresh) await runSync(fresh);
}

function onServersChanged() {
  if (detailEl.querySelector('#ms-dyn')) paint();
}

if (typeof window !== 'undefined') window.addEventListener(MEDIA_SERVERS_CHANGED, onServersChanged);

/** Pose la carte dans le panneau Sources (`#ms-card`), puis lit les index d'IndexedDB pour les nombres de titres. */
export function mountMediaServers() {
  const slot = detailEl.querySelector('#ms-card');
  if (!slot) return;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : noms, chemins et messages échappés par esc
  slot.innerHTML = mediaServersCardHTML();
  Promise.all(getServers().map((sv) => getIndex(sv.id))).then(() => paint()).catch(() => undefined);
}

detailEl.addEventListener('click', (e) => {
  const t = e.target;
  if (!(t instanceof Element) || !t.closest('#ms-dyn')) return;
  const by = (attr) => t.closest('[' + attr + ']');
  let el;
  if ((el = by('data-ms-add'))) {
    e.preventDefault();
    const kind = el.getAttribute('data-ms-add');
    say('');
    if (kind === 'plex') addPlex();
    else if (kind === 'folder') addFolder();
    else { ui.adding = kind; paint(); detailEl.querySelector('[data-ms-url]')?.focus(); }
    return;
  }
  if (by('data-ms-cancel')) { e.preventDefault(); ui.adding = ''; ui.plex = null; paint(); return; }
  if (by('data-ms-login')) { e.preventDefault(); login(detailEl.querySelector('[data-ms-form]')?.getAttribute('data-ms-form') === 'emby' ? 'emby' : 'jellyfin'); return; }
  if ((el = by('data-ms-plex-pick'))) { e.preventDefault(); const px = ui.plex && ui.plex.servers ? ui.plex.servers[Number(el.getAttribute('data-ms-plex-pick'))] : null; if (px) choosePlex(px); return; }
  const id = (attr) => { el = by(attr); return el ? el.getAttribute(attr) : ''; };
  const sv = (x) => getServers().find((s) => s.id === x);
  let v;
  if ((v = id('data-ms-toggle'))) { e.preventDefault(); const s = sv(v); if (s) { updateServer(v, { enabled: !s.enabled }); afterIndexChange(); } return; }
  if ((v = id('data-ms-sync'))) { e.preventDefault(); const s = sv(v); if (s) runSync(s); return; }
  if ((v = id('data-ms-up'))) { e.preventDefault(); moveServer(v, -1); afterIndexChange(); return; }
  if ((v = id('data-ms-down'))) { e.preventDefault(); moveServer(v, 1); afterIndexChange(); return; }
  if ((v = id('data-ms-unmatched'))) { e.preventDefault(); ui.openUnmatched = ui.openUnmatched === v ? '' : v; paint(); return; }
  if ((v = id('data-ms-remove'))) {
    e.preventDefault();
    const s = sv(v);
    if (!s) return;
    if (s.kind === 'folder' && s.userId) void forgetFolder(s.userId);
    removeServer(v);
    afterIndexChange();
    say(tr('« {name} » retiré de cet appareil.', { name: s.name }));
  }
});

detailEl.addEventListener('change', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || !t.closest('#ms-dyn')) return;
  if (t.dataset.msRename) { const name = t.value.trim().slice(0, 60); if (name) updateServer(t.dataset.msRename, { name }); afterIndexChange(); return; }
  if (t.dataset.msAssign) assign(t);
});

// Entrée dans un champ de cette carte : pas d'envoi du formulaire des réglages du serveur qui l'entoure.
detailEl.addEventListener('keydown', (e) => {
  const t = e.target;
  if (e.key !== 'Enter' || !(t instanceof HTMLInputElement) || !t.closest('#ms-dyn')) return;
  e.preventDefault();
  if (t.closest('[data-ms-form]')) login(t.closest('[data-ms-form]').getAttribute('data-ms-form') === 'emby' ? 'emby' : 'jellyfin');
  else if (t.dataset.msAssign) assign(t);
  else t.blur();
});

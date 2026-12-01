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

/**
 * État de l'écran. `adding` : '' (liste), 'choose' (choix du type de source), 'plex', 'jellyfin' ou 'emby' (connexion guidée).
 * `menu` : serveur dont le menu « … » est ouvert ; `renaming` : serveur en cours de renommage ; `confirm` : retrait à confirmer ;
 * `errors` : dernière erreur de lecture par serveur (affichée sur sa ligne).
 */
const ui = { adding: '', plex: null, progress: {}, msg: '', openUnmatched: '', menu: '', renaming: '', confirm: '', errors: {} };

const hostOf = (url) => { try { return new URL(url).host; } catch (_) { return ''; } };

const svg = (d) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';

/** Pictogrammes génériques par type de source (pas de logos de marque). */
const KIND_ICON = {
  folder: svg('<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'),
  plex: svg('<path d="M9 4.5l7 7.5-7 7.5"/>'),
  jellyfin: svg('<path d="M12 4l8.5 15h-17z"/><path d="M12 10.5l3.2 5.700H8.800z"/>'),
  emby: svg('<path d="M12 3l9 9-9 9-9-9z"/><path d="M10.500 9.500v5l4-2.500z"/>'),
};
const PLUS = svg('<path d="M12 5v14M5 12h14"/>');

const kindName = (kind) => (kind === 'folder' ? tr('Dossier') : KIND_LABEL[kind]);

function counts(index) {
  const movies = index.titles.filter((x) => x.type === 'movie').length;
  return { movies, shows: index.titles.length - movies };
}

function whenLabel(at) {
  return new Date(at).toLocaleString(intlLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** État affiché sous le nom : { dot, text } (dot : ok, ko, load, unk, off). */
function stateOf(sv) {
  const prog = ui.progress[sv.id];
  if (prog !== undefined) {
    const text = prog && prog.phase === 'match' && prog.total ? tr('Reconnaissance des films et séries… {done}/{total}', prog)
      : prog ? tr('Lecture en cours… {done} titre(s) trouvé(s)', prog) : tr('Lecture en cours…');
    return { dot: 'load', text };
  }
  if (!sv.enabled) return { dot: 'off', text: tr('En pause : ses films et séries ne sont pas proposés.') };
  if (ui.errors[sv.id]) return { dot: 'ko', text: ui.errors[sv.id] };
  const index = cachedIndex(sv.id);
  if (!index) return { dot: 'unk', text: tr('Pas encore lu.') };
  const { movies, shows } = counts(index);
  if (!movies && !shows) return { dot: 'warn', text: tr('Aucun film ni série trouvé · lu le {when}', { when: whenLabel(index.at) }) };
  return { dot: 'ok', text: tr('{movies} film(s) · {shows} série(s) · à jour du {when}', { movies, shows, when: whenLabel(index.at) }) };
}

const DOT_LABEL = () => ({ ok: tr('Prêt'), ko: tr('Problème'), load: tr('Lecture en cours'), unk: tr('Pas encore lu'), warn: tr('Vide'), off: tr('En pause') });

function serverRow(sv, i, count) {
  const index = cachedIndex(sv.id);
  const st = stateOf(sv);
  const where = sv.kind === 'folder' ? (sv.path || '') : hostOf(sv.url);
  const unmatched = index && index.unmatched && index.unmatched.length ? index.unmatched : [];
  const open = ui.openUnmatched === sv.id;
  const menuOpen = ui.menu === sv.id;
  const syncing = isSyncing(sv.id) || ui.progress[sv.id] !== undefined;
  const id = esc(sv.id);
  const name = ui.renaming === sv.id
    ? '<input class="set-input ms-name" type="text" value="' + esc(sv.name) + '" maxlength="60" aria-label="' + esc(tr('Nouveau nom')) + '" data-ms-rename="' + id + '">'
    : '<strong class="src-name">' + esc(sv.name) + '</strong>';
  return '<div class="ms-item' + (sv.enabled ? '' : ' is-off') + '" role="listitem" data-nav data-ms-row="' + id + '" data-kind="' + esc(sv.kind) + '">' +
    '<div class="ms-head">' +
    '<span class="ms-ic" data-kind="' + esc(sv.kind) + '">' + KIND_ICON[sv.kind] + '</span>' +
    '<span class="src-meta">' + name +
    '<span class="src-sub">' + esc(kindName(sv.kind)) + (where ? ' · ' + esc(where) : '') + '</span>' +
    '<span class="ms-state is-' + st.dot + '"><span class="src-dot is-' + st.dot + '" aria-hidden="true"></span>' +
    '<span><span class="sr-only">' + esc(DOT_LABEL()[st.dot]) + ' : </span>' + esc(st.text) + '</span></span></span>' +
    '<span class="ms-ctrl">' +
    (sv.enabled && !syncing && (st.dot === 'unk' || st.dot === 'ko' || st.dot === 'warn')
      ? '<button type="button" class="btn btn-ghost btn-sm" data-ms-sync="' + id + '">' + (st.dot === 'ko' ? tr('Réessayer') : st.dot === 'unk' ? tr('Lire maintenant') : tr('Actualiser')) + '</button>' : '') +
    '<button type="button" class="set-switch" role="switch" data-ms-toggle="' + id + '" aria-checked="' + (sv.enabled ? 'true' : 'false') + '" aria-label="' + esc(tr('Utiliser {name}', { name: sv.name })) + '" title="' + esc(sv.enabled ? tr('Activée') : tr('En pause')) + '"><span class="set-switch-k"></span></button>' +
    (count > 1 ? '<span class="src-move"><button type="button" data-ms-up="' + id + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="' + esc(tr('Monter {name}', { name: sv.name })) + '">↑</button>' +
      '<button type="button" data-ms-down="' + id + '"' + (i === count - 1 ? ' disabled' : '') + ' aria-label="' + esc(tr('Descendre {name}', { name: sv.name })) + '">↓</button></span>' : '') +
    '<span class="ep-menu-wrap" data-ms-menu-wrap><button type="button" class="src-more" data-ms-menu="' + id + '" aria-haspopup="menu" aria-expanded="' + menuOpen + '" aria-label="' + esc(tr('Plus d’actions pour {name}', { name: sv.name })) + '">…</button>' +
    '<span class="ep-menu glass" role="menu"' + (menuOpen ? '' : ' hidden') + '>' +
    '<button type="button" role="menuitem" data-ms-sync="' + id + '"' + (syncing ? ' disabled' : '') + '>' + tr('Actualiser') + '</button>' +
    '<button type="button" role="menuitem" data-ms-rename-start="' + id + '">' + tr('Renommer') + '</button>' +
    '<button type="button" role="menuitem" data-ms-ask-remove="' + id + '">' + tr('Retirer') + '</button></span></span></span>' +
    '</div>' +
    (ui.confirm === sv.id ? confirmHTML(sv) : '') +
    (unmatched.length ? '<p class="ms-note">' + esc(tr('{n} fichier(s) non reconnu(s) : ils ne s’affichent sur aucune fiche.', { n: unmatched.length })) +
      ' <button type="button" class="ms-link" data-ms-unmatched="' + id + '" aria-expanded="' + open + '">' + (open ? tr('Masquer') : tr('Les associer à la main')) + '</button></p>' : '') +
    (open ? unmatchedHTML(sv, unmatched) : '') + '</div>';
}

function confirmHTML(sv) {
  return '<div class="ms-confirm" role="alertdialog" aria-label="' + esc(tr('Retirer {name}', { name: sv.name })) + '"><p>' +
    esc(sv.kind === 'folder'
      ? tr('Retirer « {name} » ? Ses films et séries ne seront plus proposés. Tes fichiers restent où ils sont, rien n’est effacé.', { name: sv.name })
      : tr('Retirer « {name} » ? Ses films et séries ne seront plus proposés sur cet appareil. Ton serveur n’est pas modifié.', { name: sv.name })) + '</p>' +
    '<div class="set-actions"><button type="button" class="btn btn-ghost btn-sm sub-danger" data-ms-remove="' + esc(sv.id) + '">' + tr('Oui, retirer') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-keep>' + tr('Annuler') + '</button></div></div>';
}

function unmatchedHTML(sv, list) {
  return '<div class="ms-unmatched"><p class="set-hint">' + esc(tr('Pour chaque fichier, colle le lien de sa fiche sur themoviedb.org (par exemple https://www.themoviedb.org/movie/603). Pour une série, un seul épisode suffit.')) + '</p>' +
    list.slice(0, 100).map((f) => '<div class="ms-um-row"><span class="set-row-l">' + esc(f.name) + '</span>' + (f.guess ? '<span class="set-row-d">' + esc(tr('Compris : {guess}', { guess: f.guess })) + '</span>' : '') +
      '<input class="set-input" type="url" placeholder="https://www.themoviedb.org/movie/…" aria-label="' + esc(tr('Lien TMDB pour {name}', { name: f.name })) + '" data-ms-assign="' + esc(sv.id) + '" data-ms-file="' + esc(f.ref) + '" autocomplete="off" spellcheck="false"></div>').join('') +
    (list.length > 100 ? '<p class="set-hint">' + esc(tr('… et {n} autre(s).', { n: list.length - 100 })) + '</p>' : '') + '</div>';
}

/** Tuiles « que veux-tu ajouter ? ». */
function chooserHTML(hasList) {
  const folder = folderSupported();
  const tiles = [
    ['folder', tr('Un dossier ou un NAS'), folder ? tr('Les vidéos de cet ordinateur, d’un disque externe ou d’un NAS.') : tr('Disponible dans l’app ordinateur (Windows, macOS, Linux).'), !folder],
    ['plex', 'Plex', tr('Connexion avec ton compte Plex, sans saisir ton mot de passe ici.'), false],
    ['jellyfin', 'Jellyfin', tr('L’adresse de ton serveur, ton nom d’utilisateur et ton mot de passe.'), false],
    ['emby', 'Emby', tr('L’adresse de ton serveur, ton nom d’utilisateur et ton mot de passe.'), false],
  ];
  return '<div class="ms-choose">' +
    (hasList
      ? '<div class="ms-choose-h"><p class="ms-lead">' + tr('Que veux-tu ajouter ?') + '</p><button type="button" class="btn btn-ghost btn-sm" data-ms-cancel>' + tr('Annuler') + '</button></div>'
      : '<p class="ms-lead">' + tr('Tu as déjà des films ou des séries ? Ajoute-les ici : ils apparaissent sur leurs fiches et se lancent en premier.') + '</p>') +
    '<div class="ms-tiles">' + tiles.map(([kind, title, desc, off]) =>
      '<button type="button" class="ms-tile" data-ms-add="' + kind + '"' + (off ? ' disabled' : '') + '>' +
      '<span class="ms-ic" data-kind="' + kind + '">' + KIND_ICON[kind] + '</span>' +
      '<span class="ms-tile-t"><strong>' + esc(title) + '</strong><span>' + esc(desc) + '</span></span></button>').join('') + '</div></div>';
}

function flowHead(kind, title, desc) {
  return '<div class="ms-flow-h"><span class="ms-ic" data-kind="' + kind + '">' + KIND_ICON[kind] + '</span><div><h4>' + esc(title) + '</h4>' + (desc ? '<p>' + esc(desc) + '</p>' : '') + '</div></div>';
}

/** Connexion guidée à un serveur (Plex, Jellyfin, Emby). */
function flowHTML() {
  if (ui.adding === 'jellyfin' || ui.adding === 'emby') {
    const label = KIND_LABEL[ui.adding];
    return '<div class="ms-flow" data-ms-form="' + ui.adding + '">' +
      flowHead(ui.adding, tr('Connecter {kind}', { kind: label }), tr('Les mêmes informations que pour ouvrir {kind} dans ton navigateur.', { kind: label })) +
      fieldRow(tr('Adresse du serveur'), tr('Celle de la barre d’adresse quand tu ouvres {kind}, par exemple http://192.168.1.20:8096.', { kind: label }), (id) =>
        '<input class="set-input" id="' + id + '" type="url" placeholder="http://192.168.1.20:8096" data-ms-url autocomplete="off" spellcheck="false">', { stack: true }) +
      fieldRow(tr('Nom d’utilisateur'), '', (id) => '<input class="set-input" id="' + id + '" type="text" data-ms-user autocomplete="username">', { stack: true }) +
      fieldRow(tr('Mot de passe'), tr('Envoyé seulement à ton serveur ; Laststream ne le garde pas.'), (id) => '<input class="set-input" id="' + id + '" type="password" data-ms-pass autocomplete="current-password">', { stack: true }) +
      '<div class="set-actions"><button type="button" class="btn btn-primary btn-sm" data-ms-login>' + tr('Se connecter') + '</button><button type="button" class="btn btn-ghost btn-sm" data-ms-back>' + tr('Retour') + '</button></div></div>';
  }
  const p = ui.plex || {};
  if (p.servers) {
    return '<div class="ms-flow">' + flowHead('plex', tr('Choisis ton serveur Plex'), tr('Ton compte Plex donne accès à plusieurs serveurs. Tu pourras ajouter les autres ensuite.')) +
      '<div class="ms-tiles">' + p.servers.map((sv, i) => '<button type="button" class="ms-tile" data-ms-plex-pick="' + i + '"><span class="ms-ic" data-kind="plex">' + KIND_ICON.plex + '</span>' +
        '<span class="ms-tile-t"><strong>' + esc(sv.name) + '</strong><span>' + esc(sv.owned ? tr('Ton serveur') : tr('Partagé avec toi')) + '</span></span></button>').join('') + '</div>' +
      '<div class="set-actions"><button type="button" class="btn btn-ghost btn-sm" data-ms-cancel>' + tr('Annuler') + '</button></div></div>';
  }
  return '<div class="ms-flow">' + flowHead('plex', tr('Connecter Plex'), '') +
    '<ol class="ms-steps"><li>' + tr('Une page Plex s’ouvre dans ton navigateur.') + '</li><li>' + tr('Connecte-toi à ton compte Plex.') + '</li><li>' + tr('Clique sur « Autoriser ». Cette page se met à jour toute seule.') + '</li></ol>' +
    '<p class="ms-state is-load" role="status"><span class="src-dot is-load" aria-hidden="true"></span><span>' + (p.authUrl ? tr('En attente de ton autorisation sur Plex…') : tr('Préparation de la connexion…')) + '</span></p>' +
    '<div class="set-actions">' + (p.authUrl ? '<a class="btn btn-ghost btn-sm" href="' + esc(p.authUrl) + '" target="_blank" rel="noopener">' + tr('Rouvrir la page Plex') + '</a>' : '') +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-cancel>' + tr('Annuler') + '</button></div></div>';
}

function bodyHTML() {
  const msg = '<p class="set-msg" id="ms-msg" role="status">' + esc(ui.msg) + '</p>';
  if (ui.adding && ui.adding !== 'choose') return flowHTML() + msg;
  const list = getServers();
  let html = '';
  if (list.length) {
    html += '<div class="ms-list" role="list" aria-label="' + esc(tr('Ma médiathèque, par ordre de priorité')) + '">' + list.map((sv, i) => serverRow(sv, i, list.length)).join('') + '</div>';
    if (list.length > 1) html += '<p class="set-hint">' + tr('Quand un film est à plusieurs endroits, la source du haut passe en premier.') + '</p>';
  }
  html += !list.length || ui.adding === 'choose' ? chooserHTML(list.length > 0)
    : '<div class="set-actions"><button type="button" class="btn btn-ghost btn-sm ms-add" data-ms-choose>' + PLUS + tr('Ajouter une source') + '</button></div>';
  return html + msg;
}

/** Carte des réglages (dans le panneau Sources). Exportée : settings.js la pose dès le rendu une fois ce module chargé. */
export function mediaServersCardHTML() {
  return card(tr('Ma médiathèque'), '<div id="ms-dyn">' + bodyHTML() + '</div>', {
    desc: tr('Tes propres films et séries : Plex, Jellyfin, Emby, ou un dossier de ton ordinateur, d’un disque ou d’un NAS. Ils passent avant les extensions. Tout reste sur cet appareil.'),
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
  delete ui.errors[sv.id];
  paint();
  try {
    const index = await syncServer(sv, (p) => { ui.progress[sv.id] = p; paint(); });
    delete ui.progress[sv.id];
    afterIndexChange();
    const { movies, shows } = counts(index);
    say(movies || shows ? tr('« {name} » est prêt : {movies} film(s) et {shows} série(s).', { name: sv.name, movies, shows })
      : tr('« {name} » : aucun film ni série trouvé.', { name: sv.name }));
  } catch (err) {
    delete ui.progress[sv.id];
    ui.errors[sv.id] = errText(err, tr('Lecture impossible.'));
    say('');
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

function closeMenu() {
  if (!ui.menu) return false;
  ui.menu = '';
  paint();
  return true;
}

function startRename(id) {
  ui.renaming = id;
  ui.menu = '';
  paint();
  const inp = detailEl.querySelector('[data-ms-rename]');
  if (inp) { inp.focus(); inp.select(); }
}

function finishRename(input) {
  const name = input.value.trim().slice(0, 60);
  const id = input.dataset.msRename;
  ui.renaming = '';
  if (name) { updateServer(id, { name }); afterIndexChange(); } else paint();
}

function openFlow(kind) {
  say('');
  ui.menu = '';
  if (kind === 'plex') { addPlex(); return; }
  if (kind === 'folder') { ui.adding = ''; paint(); addFolder(); return; }
  ui.adding = kind;
  paint();
  detailEl.querySelector('[data-ms-url]')?.focus();
}

detailEl.addEventListener('click', (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (ui.menu && !t.closest('[data-ms-menu-wrap]')) closeMenu();
  if (!t.closest('#ms-dyn')) return;
  const by = (attr) => t.closest('[' + attr + ']');
  let el;
  if ((el = by('data-ms-add'))) { e.preventDefault(); openFlow(el.getAttribute('data-ms-add')); return; }
  if (by('data-ms-choose')) { e.preventDefault(); say(''); ui.adding = 'choose'; paint(); detailEl.querySelector('.ms-tile:not([disabled])')?.focus(); return; }
  if (by('data-ms-cancel')) { e.preventDefault(); ui.adding = ''; ui.plex = null; say(''); paint(); return; }
  if (by('data-ms-back')) { e.preventDefault(); ui.adding = getServers().length ? 'choose' : ''; say(''); paint(); return; }
  if (by('data-ms-login')) { e.preventDefault(); login(detailEl.querySelector('[data-ms-form]')?.getAttribute('data-ms-form') === 'emby' ? 'emby' : 'jellyfin'); return; }
  if ((el = by('data-ms-plex-pick'))) { e.preventDefault(); const px = ui.plex && ui.plex.servers ? ui.plex.servers[Number(el.getAttribute('data-ms-plex-pick'))] : null; if (px) choosePlex(px); return; }
  if (by('data-ms-keep')) { e.preventDefault(); ui.confirm = ''; paint(); return; }
  const id = (attr) => { el = by(attr); return el ? el.getAttribute(attr) : ''; };
  const sv = (x) => getServers().find((s) => s.id === x);
  let v;
  if ((v = id('data-ms-menu'))) {
    e.preventDefault();
    ui.menu = ui.menu === v ? '' : v;
    paint();
    if (ui.menu) detailEl.querySelector('[data-ms-row="' + CSS.escape(v) + '"] .ep-menu button:not([disabled])')?.focus();
    return;
  }
  if ((v = id('data-ms-toggle'))) { e.preventDefault(); const s = sv(v); if (s) { updateServer(v, { enabled: !s.enabled }); afterIndexChange(); } return; }
  if ((v = id('data-ms-sync'))) { e.preventDefault(); ui.menu = ''; const s = sv(v); if (s) runSync(s); else paint(); return; }
  if ((v = id('data-ms-rename-start'))) { e.preventDefault(); startRename(v); return; }
  if ((v = id('data-ms-ask-remove'))) { e.preventDefault(); ui.menu = ''; ui.confirm = v; paint(); detailEl.querySelector('[data-ms-keep]')?.focus(); return; }
  if ((v = id('data-ms-up'))) { e.preventDefault(); moveServer(v, -1); afterIndexChange(); return; }
  if ((v = id('data-ms-down'))) { e.preventDefault(); moveServer(v, 1); afterIndexChange(); return; }
  if ((v = id('data-ms-unmatched'))) { e.preventDefault(); ui.openUnmatched = ui.openUnmatched === v ? '' : v; paint(); return; }
  if ((v = id('data-ms-remove'))) {
    e.preventDefault();
    ui.confirm = '';
    const s = sv(v);
    if (!s) { paint(); return; }
    if (s.kind === 'folder' && s.userId) void forgetFolder(s.userId);
    delete ui.errors[v];
    removeServer(v);
    afterIndexChange();
    say(tr('« {name} » retiré de cet appareil.', { name: s.name }));
  }
});

detailEl.addEventListener('change', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || !t.closest('#ms-dyn')) return;
  if (t.dataset.msAssign) assign(t);
});

detailEl.addEventListener('focusout', (e) => {
  const t = e.target;
  if (t instanceof HTMLInputElement && t.dataset.msRename && ui.renaming) finishRename(t);
});

// Entrée dans un champ de cette carte : pas d'envoi du formulaire des réglages du serveur qui l'entoure. Échap : ferme menu, renommage, confirmation.
detailEl.addEventListener('keydown', (e) => {
  const t = e.target;
  if (!(t instanceof Element) || !t.closest('#ms-dyn')) return;
  if (e.key === 'Escape' && (ui.menu || ui.renaming || ui.confirm)) {
    e.stopPropagation();
    const back = ui.menu || ui.renaming || ui.confirm;
    ui.menu = ''; ui.renaming = ''; ui.confirm = '';
    paint();
    detailEl.querySelector('[data-ms-menu="' + CSS.escape(back) + '"]')?.focus();
    return;
  }
  if (e.key !== 'Enter' || !(t instanceof HTMLInputElement)) return;
  e.preventDefault();
  if (t.closest('[data-ms-form]')) login(t.closest('[data-ms-form]').getAttribute('data-ms-form') === 'emby' ? 'emby' : 'jellyfin');
  else if (t.dataset.msAssign) assign(t);
  else if (t.dataset.msRename) finishRename(t);
  else t.blur();
});

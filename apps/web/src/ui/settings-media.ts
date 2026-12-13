/* Réglages > Sources > « Mes serveurs de médias » (LAST-1667) : Plex, Jellyfin, Emby et dossiers de l'ordinateur ou du NAS.
 * Autant de serveurs que voulu, dans l'ordre choisi : leurs fichiers passent en tête des sources de chaque fiche. Tout reste
 * sur cet appareil (adresses, jetons, index), rien n'est envoyé au compte ni à lastAddon. Les adresses ne sont pas affichées
 * en entier (seul l'hôte), les jetons jamais. */
import { rowAttrs } from './sourcesTv';
import '../styles/media-library.css';
import { checkPlexPin, createPlexPin, listPlexServers, PlexError } from '../data/migration/plex';
import { forgetFolder, pickFolder, tmdbRefOf } from '../mediaServers/folder';
import { mixedContentBlocked, normalizeServerUrl } from '../mediaServers/http';
import { loginJellyfin } from '../mediaServers/jellyfin';
import { checkDav, davBase } from '../mediaServers/webdav';
import { checkDebridKey, DEBRID_LIBS, debridLabel } from '../mediaServers/debridLibrary';
import { checkKodi } from '../mediaServers/kodi';
import { ftpTarget, ftpUrl, scanFtp } from '../mediaServers/ftp';
import { directStream, linkDebrids, linkKey, parseDirectLink } from '../mediaServers/directLink';
import { addServer, cachedIndex, getIndex, getServers, MEDIA_SERVERS_CHANGED, newServerId, removeServer, updateServer } from '../mediaServers/store';
import { clearEpisodeCache } from '../mediaServers/streams';
import { isSyncing, syncServer } from '../mediaServers/sync';
import { KIND_LABEL, MediaServerError, type MediaServer } from '../mediaServers/types';
import type { DebridLib } from '../mediaServers/debridLibrary';
import type { Json } from '../data/lt';
import { clearSourceCache } from '../sources/load';
import { fieldRow } from './settings-ui';
import { detailEl } from './dom';
import { esc } from './util';
import { logoOf, soonDetail, sourceCatalog } from './sourceCatalog';
import { addSource, renderSources, setMediaRowRenderer } from './settings-sources';
import { intlLocale, t as tr } from '../i18n';

const PLEX_POLL_MS = 2000;
const PLEX_WAIT_MS = 5 * 60_000;

/** Connexion Plex en cours : code à valider, puis serveurs du compte. */
interface PlexFlow { pin?: Json; authUrl?: string; servers?: Json[] }
interface MediaUi {
  adding: string; peek: string; find: string; plex: PlexFlow | null; progress: Record<string, Json>; msg: string;
  openUnmatched: string; menu: string; renaming: string; confirm: string; errors: Record<string, string>;
}

/**
 * État de l'écran. `adding` : '' (liste), 'choose' (choix du type de source), 'plex', 'jellyfin' ou 'emby' (connexion guidée).
 * `menu` : serveur dont le menu « … » est ouvert ; `renaming` : serveur en cours de renommage ; `confirm` : retrait à confirmer ;
 * `errors` : dernière erreur de lecture par serveur (affichée sur sa ligne).
 */
const ui: MediaUi = { adding: '', peek: '', find: '', plex: null, progress: {}, msg: '', openUnmatched: '', menu: '', renaming: '', confirm: '', errors: {} };

const hostOf = (url: string) => { try { return new URL(url).host; } catch (_) { return ''; } };


/** Pastille du logo d'une source (vrai logo de la marque, ou pictogramme générique). Couleur : `data-kind` (settings.css). */
const icon = (kind: string) => '<span class="ms-ic" data-kind="' + esc(kind) + '">' + logoOf(kind) + '</span>';

/** Variantes WebDAV : logo et nom affichés (partage d'un NAS, Nextcloud, pCloud). */
const DAV_FLAVORS: string[] = ['webdav', 'nextcloud', 'pcloud'];
const DAV_NAME: Record<string, string> = { webdav: 'WebDAV', nextcloud: 'Nextcloud', pcloud: 'pCloud' };
const iconKind = (sv: MediaServer) => (sv.kind === 'debrid' ? sv.debrid || 'realdebrid' : sv.kind === 'ftp' ? 'share' : sv.kind === 'webdav' ? (sv.dav === 'nextcloud' || sv.dav === 'pcloud' ? sv.dav : 'share') : sv.kind);
const kindName = (sv: MediaServer) => (sv.kind === 'folder' ? tr('Dossier') : sv.kind === 'webdav' ? DAV_NAME[sv.dav || 'webdav'] : sv.kind === 'debrid' ? debridLabel(sv.debrid) : KIND_LABEL[sv.kind]);

function counts(index: Json) {
  const movies = index.titles.filter((x: Json) => x.type === 'movie').length;
  return { movies, shows: index.titles.length - movies };
}

function whenLabel(at: number) {
  return new Date(at).toLocaleString(intlLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** État affiché sous le nom : { dot, text } (dot : ok, ko, load, unk, off). */
function stateOf(sv: MediaServer) {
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

const DOT_LABEL = (): Record<string, string> => ({ ok: tr('Prêt'), ko: tr('Problème'), load: tr('Lecture en cours'), unk: tr('Pas encore lu'), warn: tr('Vide'), off: tr('En pause') });

function serverRow(sv: MediaServer) {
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
  return '<div class="ms-item' + (sv.enabled ? '' : ' is-off') + '" data-nav data-ms-row="' + id + '" data-kind="' + esc(sv.kind) + '">' +
    '<div class="ms-head"' + rowAttrs(sv.name, sv.enabled) + '>' +
    icon(iconKind(sv)) +
    '<span class="src-meta">' + name +
    '<span class="src-sub">' + esc(kindName(sv)) + (where ? ' · ' + esc(where) : '') + '</span>' +
    '<span class="ms-state is-' + st.dot + '"><span class="src-dot is-' + st.dot + '" aria-hidden="true"></span>' +
    '<span><span class="sr-only">' + esc(DOT_LABEL()[st.dot]) + ' : </span>' + esc(st.text) + '</span></span></span>' +
    '<span class="ms-ctrl">' +
    (sv.enabled && !syncing && (st.dot === 'unk' || st.dot === 'ko' || st.dot === 'warn')
      ? '<button type="button" class="btn btn-ghost btn-sm" data-ms-sync="' + id + '">' + (st.dot === 'ko' ? tr('Réessayer') : st.dot === 'unk' ? tr('Lire maintenant') : tr('Actualiser')) + '</button>' : '') +
    '<button type="button" class="set-switch" role="switch" data-ms-toggle="' + id + '" aria-checked="' + (sv.enabled ? 'true' : 'false') + '" aria-label="' + esc(tr('Utiliser {name}', { name: sv.name })) + '" title="' + esc(sv.enabled ? tr('Activée') : tr('En pause')) + '"><span class="set-switch-k"></span></button>' +
    '<span class="ep-menu-wrap" data-ms-menu-wrap><button type="button" class="src-more" data-ms-menu="' + id + '" aria-haspopup="menu" aria-expanded="' + menuOpen + '" aria-label="' + esc(tr('Plus d’actions pour {name}', { name: sv.name })) + '">…</button>' +
    '<span class="ep-menu glass" role="menu"' + (menuOpen ? '' : ' hidden') + '>' +
    '<button type="button" role="menuitem" data-ms-sync="' + id + '"' + (syncing ? ' disabled' : '') + '>' + tr('Actualiser') + '</button>' +
    '<button type="button" role="menuitem" data-ms-rename-start="' + id + '">' + tr('Renommer') + '</button>' +
    '<button type="button" role="menuitem" data-src-up>' + tr('Monter') + '</button><button type="button" role="menuitem" data-src-down>' + tr('Descendre') + '</button>' +
    '<button type="button" role="menuitem" data-ms-ask-remove="' + id + '">' + tr('Retirer') + '</button></span></span></span>' +
    '</div>' +
    (ui.confirm === sv.id ? confirmHTML(sv) : '') +
    (unmatched.length ? '<p class="ms-note">' + esc(tr('{n} fichier(s) non reconnu(s) : ils ne s’affichent sur aucune fiche.', { n: unmatched.length })) +
      ' <button type="button" class="ms-link" data-ms-unmatched="' + id + '" aria-expanded="' + open + '">' + (open ? tr('Masquer') : tr('Les associer à la main')) + '</button></p>' : '') +
    (open ? unmatchedHTML(sv, unmatched) : '') + '</div>';
}

function confirmHTML(sv: MediaServer) {
  return '<div class="ms-confirm" role="alertdialog" aria-label="' + esc(tr('Retirer {name}', { name: sv.name })) + '"><p>' +
    esc(sv.kind === 'folder'
      ? tr('Retirer « {name} » ? Ses films et séries ne seront plus proposés. Tes fichiers restent où ils sont, rien n’est effacé.', { name: sv.name })
      : sv.kind === 'debrid'
        ? tr('Retirer « {name} » ? Ses films et séries ne seront plus proposés sur cet appareil et la clé est effacée. Ton compte n’est pas modifié.', { name: sv.name })
        : tr('Retirer « {name} » ? Ses films et séries ne seront plus proposés sur cet appareil. Ton serveur n’est pas modifié.', { name: sv.name })) + '</p>' +
    '<div class="set-actions"><button type="button" class="btn btn-ghost btn-sm sub-danger" data-ms-remove="' + esc(sv.id) + '">' + tr('Oui, retirer') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-keep>' + tr('Annuler') + '</button></div></div>';
}

function unmatchedHTML(sv: MediaServer, list: Json[]) {
  return '<div class="ms-unmatched"><p class="set-hint">' + esc(tr('Pour chaque fichier, colle le lien de sa fiche sur themoviedb.org (par exemple https://www.themoviedb.org/movie/603). Pour une série, un seul épisode suffit.')) + '</p>' +
    list.slice(0, 100).map((f: Json) => '<div class="ms-um-row"><span class="set-row-l">' + esc(f.name) + '</span>' + (f.guess ? '<span class="set-row-d">' + esc(tr('Compris : {guess}', { guess: f.guess })) + '</span>' : '') +
      '<input class="set-input" type="url" placeholder="https://www.themoviedb.org/movie/…" aria-label="' + esc(tr('Lien TMDB pour {name}', { name: f.name })) + '" data-ms-assign="' + esc(sv.id) + '" data-ms-file="' + esc(f.ref) + '" autocomplete="off" spellcheck="false"></div>').join('') +
    (list.length > 100 ? '<p class="set-hint">' + esc(tr('… et {n} autre(s).', { n: list.length - 100 })) + '</p>' : '') + '</div>';
}

/** Badge d'état d'une tuile : « Bientôt » ou la plateforme qui manque. */
const BADGE = (): Record<string, string> => ({ soon: tr('Bientôt'), off: tr('Indisponible ici') });

function tileHTML(it: Json) {
  const peek = ui.peek === it.id;
  const desc = it.state === 'off' ? it.note : it.desc;
  return '<button type="button" class="ms-tile is-' + it.state + '" data-kind="' + esc(it.id) + '" data-ms-add="' + esc(it.id) + '" data-ms-q="' + esc((it.name + ' ' + it.desc + ' ' + (it.kw || '')).toLowerCase()) + '"' +
    (it.state === 'ready' ? '' : ' aria-describedby="ms-tile-' + esc(it.id) + '"') + (it.state === 'soon' ? ' aria-expanded="' + peek + '"' : '') + (it.state === 'off' ? ' aria-disabled="true"' : '') + '>' +
    icon(it.id) + '<span class="ms-tile-t"><strong>' + esc(it.name) +
    (it.state === 'ready' ? '' : ' <em class="ms-badge is-' + it.state + '" id="ms-tile-' + esc(it.id) + '">' + esc(BADGE()[it.state]) + '</em>') + '</strong>' +
    '<span>' + esc(desc) + '</span>' + (it.state !== 'off' && it.note ? '<span class="ms-tile-note">' + esc(it.note) + '</span>' : '') + '</span></button>';
}

/** Ce que fera une source « bientôt », sous sa catégorie. */
function peekHTML(it: Json) {
  return '<div class="ms-peek" role="note" data-kind="' + esc(it.id) + '">' + icon(it.id) + '<div><p><strong>' + esc(tr('{name} arrive bientôt.', { name: it.name })) + '</strong> ' + esc(soonDetail(it.id)) + '</p>' +
    (it.note ? '<p class="ms-tile-note">' + esc(it.note) + '</p>' : '') + '</div>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ms-peek-close>' + tr('Fermer') + '</button></div>';
}

/** « Que veux-tu ajouter ? » : toutes les sources, rangées par catégories, avec un champ de recherche. */
function chooserHTML(hasList: boolean) {
  const cats = sourceCatalog();
  return '<div class="ms-choose">' +
    (hasList
      ? '<div class="ms-choose-h"><p class="ms-lead">' + tr('Que veux-tu ajouter ?') + '</p><button type="button" class="btn btn-ghost btn-sm" data-ms-cancel>' + tr('Annuler') + '</button></div>'
      : '<p class="ms-lead">' + tr('Tu as déjà des films ou des séries ? Ajoute-les ici : ils apparaissent sur leurs fiches et se lancent en premier.') + '</p>') +
    '<input class="set-input ms-find" type="search" placeholder="' + esc(tr('Chercher : Plex, NAS, Drive, débrideur…')) + '" aria-label="' + esc(tr('Chercher une source')) + '" data-ms-find value="' + esc(ui.find) + '" autocomplete="off" spellcheck="false">' +
    cats.map((cat) => {
      const peek = cat.items.find((it) => it.id === ui.peek && it.state === 'soon');
      return '<section class="ms-cat" data-ms-cat="' + cat.id + '" aria-labelledby="ms-cat-' + cat.id + '"><h4 class="ms-cat-h" id="ms-cat-' + cat.id + '">' + esc(cat.title) + '</h4>' +
        '<div class="ms-tiles">' + cat.items.map(tileHTML).join('') + '</div>' + (peek ? peekHTML(peek) : '') + '</section>';
    }).join('') +
    '<p class="set-hint ms-none" hidden>' + tr('Aucune source ne correspond.') + '</p></div>';
}

/** Filtre les tuiles sans redessiner (le champ garde le focus). */
function filterTiles(q: string) {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let any = false;
  detailEl.querySelectorAll<HTMLElement>('#ms-dyn .ms-cat').forEach((cat) => {
    let shown = 0;
    cat.querySelectorAll<HTMLElement>('.ms-tile').forEach((tile) => {
      const hay = (tile.getAttribute('data-ms-q') || '') + ' ' + (cat.querySelector('.ms-cat-h')?.textContent || '').toLowerCase();
      const ok = words.every((w: string) => hay.includes(w));
      tile.hidden = !ok;
      if (ok) shown++;
    });
    cat.hidden = !shown;
    if (shown) any = true;
  });
  const none = detailEl.querySelector<HTMLElement>('#ms-dyn .ms-none');
  if (none) none.hidden = any;
}

/** Une extension Stremio s'ajoute dans la même liste : nouvelle ligne, champ d'adresse ouvert. */
function goStremio() {
  ui.adding = '';
  paint();
  addSource();
}

/** Les chaînes TV sont dans la même page, sous la liste (section « TV et chaînes ») : on y va et on place le curseur. */
function goM3u() {
  ui.adding = '';
  paint();
  const panel = detailEl.querySelector('#tv-sources');
  const field = detailEl.querySelector('[data-box-url]');
  if (!panel) return;
  if (typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (field instanceof HTMLElement) setTimeout(() => field.focus({ preventScroll: true }), 400);
}

function flowHead(kind: string, title: string, desc: string) {
  return '<div class="ms-flow-h">' + icon(kind) + '<div><h4>' + esc(title) + '</h4>' + (desc ? '<p>' + esc(desc) + '</p>' : '') + '</div></div>';
}

/** Connexion guidée à un serveur (Plex, Jellyfin, Emby). */
function davFormHTML(flavor: string) {
  const pass = (hint: string) => fieldRow(tr('Mot de passe'), hint, (id) => '<input class="set-input" id="' + id + '" type="password" data-ms-pass autocomplete="current-password">', { stack: true });
  const user = (label: string, hint: string) => fieldRow(label, hint, (id) => '<input class="set-input" id="' + id + '" type="text" data-ms-user autocomplete="username" spellcheck="false">', { stack: true });
  const url = (hint: string, ph: string) => fieldRow(tr('Adresse'), hint, (id) => '<input class="set-input" id="' + id + '" type="url" placeholder="' + esc(ph) + '" data-ms-url autocomplete="off" spellcheck="false">', { stack: true });
  let fields = '';
  if (flavor === 'nextcloud') {
    fields = url(tr('Celle de ton Nextcloud dans le navigateur, par exemple https://cloud.exemple.fr.'), 'https://cloud.exemple.fr') +
      user(tr('Nom d’utilisateur'), '') +
      pass(tr('Un mot de passe d’application est plus sûr : Nextcloud › Paramètres › Sécurité › Appareils et sessions.'));
  } else if (flavor === 'pcloud') {
    fields = fieldRow(tr('Région du compte'), tr('Celle choisie à la création du compte pCloud.'), (id) => '<select class="set-input" id="' + id + '" data-ms-region><option value="eu">' + tr('Europe') + '</option><option value="us">' + tr('États-Unis') + '</option></select>', { stack: true }) +
      user(tr('Adresse e-mail du compte'), '') +
      pass(tr('Celui de ton compte pCloud. La double authentification doit être désactivée pour WebDAV.'));
  } else {
    fields = url(tr('L’adresse WebDAV du dossier, par exemple https://nas.local:5006/video (Synology : paquet « WebDAV Server »).'), 'https://nas.local:5006/video') +
      user(tr('Nom d’utilisateur'), tr('Facultatif si le partage est public.')) +
      pass('');
  }
  const title = flavor === 'webdav' ? tr('Ajouter un partage réseau') : tr('Connecter {kind}', { kind: DAV_NAME[flavor] });
  return '<div class="ms-flow" data-ms-form="' + flavor + '">' +
    flowHead(flavor === 'webdav' ? 'share' : flavor, title, tr('Le mot de passe reste sur cet appareil. Les vidéos sont lues directement sur le partage.')) +
    (flavor === 'webdav' ? protoTabs() : '') + fields + formActions(tr('Se connecter')) + '</div>';
}

const formActions = (label: string) => '<div class="set-actions"><button type="button" class="btn btn-primary btn-sm" data-ms-login>' + label + '</button><button type="button" class="btn btn-ghost btn-sm" data-ms-back>' + tr('Retour') + '</button></div>';

/** Partage réseau : WebDAV, FTP ou SMB (un onglet chacun). */
function protoTabs() {
  return '<div class="ms-proto" role="tablist" aria-label="' + esc(tr('Protocole du partage')) + '">' +
    [['webdav', 'WebDAV'], ['ftp', 'FTP'], ['smb', 'SMB']].map(([k, label]) =>
      '<button type="button" role="tab" aria-selected="' + (ui.adding === k) + '" data-ms-proto="' + k + '">' + label + '</button>').join('') + '</div>';
}

/** FTP : adresse, identifiant, mot de passe. Non chiffré : réseau local. */
function ftpFormHTML() {
  return '<div class="ms-flow" data-ms-form="ftp">' +
    flowHead('share', tr('Ajouter un partage réseau'), tr('Le mot de passe reste sur cet appareil. Les vidéos sont lues directement sur le partage.')) + protoTabs() +
    fieldRow(tr('Adresse'), tr('Le nom ou l’adresse du NAS, avec le port et le dossier si besoin, par exemple 192.168.1.10:21/video.'), (id) =>
      '<input class="set-input" id="' + id + '" type="text" placeholder="192.168.1.10/video" data-ms-url autocomplete="off" spellcheck="false">', { stack: true }) +
    fieldRow(tr('Nom d’utilisateur'), tr('Facultatif : sans identifiant, la connexion est anonyme.'), (id) => '<input class="set-input" id="' + id + '" type="text" data-ms-user autocomplete="username" spellcheck="false">', { stack: true }) +
    fieldRow(tr('Mot de passe'), tr('FTP n’est pas chiffré : réserve-le à ton réseau local.'), (id) => '<input class="set-input" id="' + id + '" type="password" data-ms-pass autocomplete="current-password">', { stack: true }) +
    formActions(tr('Se connecter')) + '</div>';
}

/** SMB : lu comme un dossier par le système (Windows, macOS, Linux), donc ajouté avec le sélecteur de dossier. */
function smbHTML() {
  return '<div class="ms-flow" data-ms-form="smb">' +
    flowHead('share', tr('Ajouter un partage réseau'), tr('Un partage SMB (Windows, Synology, Freebox…) se lit comme un dossier de ton ordinateur.')) + protoTabs() +
    '<ul class="ms-steps"><li>' + esc(tr('Windows : dans le sélecteur, ouvre « Réseau » puis ton NAS, ou tape \\\\NAS\\partage dans la barre d’adresse.')) + '</li>' +
    '<li>' + esc(tr('macOS : connecte d’abord le partage dans le Finder (Aller › Se connecter au serveur, smb://NAS).')) + '</li>' +
    '<li>' + esc(tr('Linux : monte le partage dans ton gestionnaire de fichiers.')) + '</li></ul>' +
    formActions(tr('Choisir le dossier partagé')) + '</div>';
}

async function loginFtp() {
  const form = detailEl.querySelector('[data-ms-form]');
  const target = ftpTarget(form?.querySelector<HTMLInputElement>('[data-ms-url]')?.value || '');
  if (!target) { say(tr('Adresse invalide.')); return; }
  const user = (form?.querySelector<HTMLInputElement>('[data-ms-user]')?.value || '').trim();
  const pass = form?.querySelector<HTMLInputElement>('[data-ms-pass]')?.value || '';
  say(tr('Connexion…'));
  const sv: MediaServer = { id: newServerId(), kind: 'ftp', name: target.host, url: ftpUrl(target), token: pass, userId: user, enabled: true, addedAt: Date.now() };
  try {
    // La lecture complète vérifie l'accès : le partage n'est ajouté que si elle réussit.
    const { files } = await scanFtp(sv);
    if (!files.length) { say(tr('Aucune vidéo trouvée dans ce dossier.')); return; }
    ui.adding = '';
    addServer(sv);
    await runSync(sv);
  } catch (err) {
    say(errText(err, tr('Connexion impossible.')));
  }
}

/** Lien direct : une adresse de vidéo ou un magnet, lu tout de suite (rien n'est ajouté à la médiathèque). */
function linkFormHTML() {
  const debrids = linkDebrids().map((s) => debridLabel(s.debrid));
  return '<div class="ms-flow" data-ms-form="link">' +
    flowHead('link', tr('Lire un lien'), tr('La vidéo se lance tout de suite, sans être ajoutée à ta médiathèque.')) +
    fieldRow(tr('Adresse de la vidéo ou lien magnet'), debrids.length
      ? tr('Un magnet passe par {kind} : il se lit s’il y est déjà en cache.', { kind: debrids.join(', ') })
      : tr('Pour un lien magnet, ajoute d’abord Real-Debrid, AllDebrid ou TorBox à ta médiathèque.'), (id) =>
      '<input class="set-input" id="' + id + '" type="url" placeholder="https://… ou magnet:?xt=…" data-ms-url autocomplete="off" spellcheck="false">', { stack: true }) +
    '<div class="set-actions"><button type="button" class="btn btn-primary btn-sm" data-ms-login>' + tr('Lire') + '</button><button type="button" class="btn btn-ghost btn-sm" data-ms-back>' + tr('Retour') + '</button></div></div>';
}

async function playLink() {
  const btn = detailEl.querySelector<HTMLButtonElement>('[data-ms-form="link"] [data-ms-login]');
  const link = parseDirectLink(detailEl.querySelector<HTMLInputElement>('[data-ms-form="link"] [data-ms-url]')?.value || '');
  if (!link) { say(tr('Colle l’adresse d’une vidéo (http ou https) ou un lien magnet.')); return; }
  say(link.kind === 'magnet' ? tr('Préparation par ton débrideur…') : tr('Ouverture…'));
  if (btn) btn.disabled = true;
  try {
    const { stream, name } = await directStream(link);
    const { playLinkStream } = await import('./playLink');
    say('');
    await playLinkStream(stream, { id: linkKey(link), name }, btn);
  } catch (err) {
    say(err instanceof Error && err.message ? err.message : tr('Lecture impossible.'));
  } finally {
    if (btn) btn.disabled = false;
  }
}

/** Kodi : l'adresse de son contrôle à distance par HTTP, son identifiant et son mot de passe. */
function kodiFormHTML() {
  return '<div class="ms-flow" data-ms-form="kodi">' +
    flowHead('kodi', tr('Connecter Kodi'), tr('Dans Kodi : Paramètres › Services › Contrôle, active « Autoriser le contrôle à distance par HTTP ». Kodi doit rester allumé pendant la lecture.')) +
    fieldRow(tr('Adresse'), tr('L’adresse de l’appareil où tourne Kodi et le port indiqué dans ce réglage, par exemple http://192.168.1.30:8080.'), (id) =>
      '<input class="set-input" id="' + id + '" type="url" placeholder="http://192.168.1.30:8080" data-ms-url autocomplete="off" spellcheck="false">', { stack: true }) +
    fieldRow(tr('Nom d’utilisateur'), tr('« kodi » si tu ne l’as pas changé.'), (id) => '<input class="set-input" id="' + id + '" type="text" value="kodi" data-ms-user autocomplete="username" spellcheck="false">', { stack: true }) +
    fieldRow(tr('Mot de passe'), tr('Celui de ce même réglage. Il reste sur cet appareil.'), (id) => '<input class="set-input" id="' + id + '" type="password" data-ms-pass autocomplete="current-password">', { stack: true }) +
    '<div class="set-actions"><button type="button" class="btn btn-primary btn-sm" data-ms-login>' + tr('Se connecter') + '</button><button type="button" class="btn btn-ghost btn-sm" data-ms-back>' + tr('Retour') + '</button></div></div>';
}

/** Page du compte où copier la clé d'API de chaque débrideur. */
const DEBRID_KEY_PAGE: Record<string, string> = { realdebrid: 'https://real-debrid.com/apitoken', alldebrid: 'https://alldebrid.com/apikeys/', torbox: 'https://torbox.app/settings' };

/** Bibliothèque d'un débrideur : la clé d'API du compte, rien d'autre. */
function debridFormHTML(p: DebridLib) {
  const name = debridLabel(p);
  return '<div class="ms-flow" data-ms-form="' + p + '">' +
    flowHead(p, tr('Connecter {kind}', { kind: name }), tr('Les films et séries déjà dans ton compte {kind} apparaissent sur leurs fiches, en tête des sources.', { kind: name })) +
    fieldRow(tr('Clé d’API'), tr('Elle reste sur cet appareil et sert seulement à lire ta bibliothèque : rien n’est ajouté ni supprimé de ton compte.'), (id) =>
      '<input class="set-input" id="' + id + '" type="password" data-ms-pass autocomplete="off" spellcheck="false">', { stack: true }) +
    '<p class="set-hint"><a href="' + esc(DEBRID_KEY_PAGE[p]) + '" target="_blank" rel="noopener noreferrer">' + esc(tr('Trouver ma clé sur {kind}', { kind: name })) + '</a></p>' +
    '<div class="set-actions"><button type="button" class="btn btn-primary btn-sm" data-ms-login>' + tr('Se connecter') + '</button><button type="button" class="btn btn-ghost btn-sm" data-ms-back>' + tr('Retour') + '</button></div></div>';
}

function flowHTML() {
  if (DAV_FLAVORS.includes(ui.adding)) return davFormHTML(ui.adding);
  if (ui.adding === 'ftp') return ftpFormHTML();
  if (ui.adding === 'smb') return smbHTML();
  if ((DEBRID_LIBS as readonly string[]).includes(ui.adding)) return debridFormHTML(ui.adding as DebridLib);
  if (ui.adding === 'kodi') return kodiFormHTML();
  if (ui.adding === 'link') return linkFormHTML();
  if (ui.adding === 'jellyfin' || ui.adding === 'emby') {
    const label = KIND_LABEL[ui.adding as MediaServer['kind']];
    return '<div class="ms-flow" data-ms-form="' + ui.adding + '">' +
      flowHead(ui.adding, tr('Connecter {kind}', { kind: label }), tr('Les mêmes informations que pour ouvrir {kind} dans ton navigateur.', { kind: label })) +
      fieldRow(tr('Adresse du serveur'), tr('Celle de la barre d’adresse quand tu ouvres {kind}, par exemple http://192.168.1.20:8096.', { kind: label }), (id) =>
        '<input class="set-input" id="' + id + '" type="url" placeholder="http://192.168.1.20:8096" data-ms-url autocomplete="off" spellcheck="false">', { stack: true }) +
      fieldRow(tr('Nom d’utilisateur'), '', (id) => '<input class="set-input" id="' + id + '" type="text" data-ms-user autocomplete="username">', { stack: true }) +
      fieldRow(tr('Mot de passe'), tr('Envoyé seulement à ton serveur ; Laststream ne le garde pas.'), (id) => '<input class="set-input" id="' + id + '" type="password" data-ms-pass autocomplete="current-password">', { stack: true }) +
      '<div class="set-actions"><button type="button" class="btn btn-primary btn-sm" data-ms-login>' + tr('Se connecter') + '</button><button type="button" class="btn btn-ghost btn-sm" data-ms-back>' + tr('Retour') + '</button></div></div>';
  }
  const p: PlexFlow = ui.plex || {};
  if (p.servers) {
    return '<div class="ms-flow">' + flowHead('plex', tr('Choisis ton serveur Plex'), tr('Ton compte Plex donne accès à plusieurs serveurs. Tu pourras ajouter les autres ensuite.')) +
      '<div class="ms-tiles">' + p.servers.map((sv: Json, i: number) => '<button type="button" class="ms-tile" data-ms-plex-pick="' + i + '">' + icon('plex') +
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
  // Rien encore dans la liste : la grille d'ajout est ouverte d'emblée.
  const empty = !getServers().length && !detailEl.querySelector('#set-sources .src-card');
  return (empty || ui.adding === 'choose' ? chooserHTML(!empty) : '') + msg;
}

/** Zone d'ajout sous la liste des sources (grille « Que veux-tu ajouter ? » et connexions guidées). Les serveurs eux-mêmes
 * sont des lignes de la liste unique (settings-sources.js), dessinées par `mediaRowHTML`. */
export function mediaServersCardHTML() {
  return '<div id="ms-dyn">' + bodyHTML() + '</div>';
}

/** Contenu d'une ligne de serveur dans la liste unique. */
export function mediaRowHTML(id: string) {
  const sv = getServers().find((x) => x.id === id);
  return sv ? serverRow(sv) : '';
}

function paint() {
  const el = detailEl.querySelector('#ms-dyn');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : noms, chemins et messages échappés par esc
  if (el) el.innerHTML = bodyHTML();
  // Lignes des serveurs : mises à jour en place (la liste des extensions et ses champs ouverts ne bougent pas).
  const ids = getServers().map((x) => x.id);
  const rows = Array.from(detailEl.querySelectorAll('#set-sources [data-ms-row]'));
  if (rows.length !== ids.length || rows.some((r) => !ids.includes(r.getAttribute('data-ms-row') || ''))) renderSources();
  else {
    rows.forEach((r) => {
      // eslint-disable-next-line laststream/no-html-sink -- gabarit local : noms, chemins et messages échappés par esc
      r.outerHTML = mediaRowHTML(r.getAttribute('data-ms-row') as string);
    });
  }
  detailEl.querySelectorAll('#set-sources .src-card-media').forEach((c) => {
    const sv = getServers().find((x) => 'm:' + x.id === c.getAttribute('data-srckey'));
    if (sv) c.classList.toggle('is-off', !sv.enabled);
  });
  if (ui.find) filterTiles(ui.find);
}

/** « Ajouter une source » en tête de la liste : ouvre la grille sous la liste. */
function openChooser() {
  say('');
  ui.adding = 'choose';
  paint();
  const field = detailEl.querySelector('[data-ms-find]');
  if (field instanceof HTMLElement) {
    field.focus({ preventScroll: true });
    if (typeof field.scrollIntoView === 'function') field.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

const say = (text: string) => { ui.msg = text || ''; const el = detailEl.querySelector('#ms-msg'); if (el) el.textContent = ui.msg; };
const errText = (err: unknown, fallback: string) => (err instanceof MediaServerError || err instanceof PlexError ? err.message : fallback);

function afterIndexChange() {
  clearSourceCache();
  clearEpisodeCache();
}

async function runSync(sv: MediaServer) {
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

async function choosePlex(px: Json) {
  const sv: MediaServer = { id: newServerId(), kind: 'plex', name: px.name, url: px.uris[0], uris: px.uris, token: px.token, enabled: true, addedAt: Date.now() };
  ui.adding = '';
  ui.plex = null;
  addServer(sv);
  await runSync(sv);
}

async function loginDav(flavor: string) {
  const form = detailEl.querySelector('[data-ms-form]');
  const user = (form?.querySelector<HTMLInputElement>('[data-ms-user]')?.value || '').trim();
  const pass = form?.querySelector<HTMLInputElement>('[data-ms-pass]')?.value || '';
  const region = form?.querySelector<HTMLInputElement>('[data-ms-region]')?.value === 'us' ? 'us' : 'eu';
  const url = davBase(flavor as Parameters<typeof davBase>[0], { url: form?.querySelector<HTMLInputElement>('[data-ms-url]')?.value || '', user, region });
  if (!url) { say(flavor === 'nextcloud' && !user ? tr('Indique ton nom d’utilisateur.') : tr('Adresse invalide.')); return; }
  if (flavor !== 'webdav' && (!user || !pass)) { say(tr('Indique ton identifiant et ton mot de passe.')); return; }
  say(tr('Connexion…'));
  const host = (() => { try { return new URL(url).host; } catch (_) { return ''; } })();
  const sv: MediaServer = { id: newServerId(), kind: 'webdav', dav: flavor as MediaServer['dav'], name: flavor === 'webdav' ? host || 'WebDAV' : DAV_NAME[flavor], url, token: pass, userId: user, enabled: true, addedAt: Date.now() };
  try {
    await checkDav(sv);
    ui.adding = '';
    addServer(sv);
    await runSync(sv);
  } catch (err) {
    say(errText(err, tr('Connexion impossible.')));
  }
}

async function loginDebrid(p: DebridLib) {
  const key = (detailEl.querySelector<HTMLInputElement>('[data-ms-form] [data-ms-pass]')?.value || '').trim();
  if (!key) { say(tr('Colle ta clé d’API.')); return; }
  if (getServers().some((x) => x.kind === 'debrid' && x.debrid === p && x.token === key)) { say(tr('Ce compte est déjà dans la liste.')); return; }
  say(tr('Connexion…'));
  const sv: MediaServer = { id: newServerId(), kind: 'debrid', debrid: p, name: debridLabel(p), url: '', token: key, enabled: true, addedAt: Date.now() };
  try {
    await checkDebridKey(p, key);
    ui.adding = '';
    addServer(sv);
    await runSync(sv);
  } catch (err) {
    say(errText(err, tr('Connexion impossible.')));
  }
}

async function loginKodi() {
  const form = detailEl.querySelector('[data-ms-form]');
  const url = normalizeServerUrl(form?.querySelector<HTMLInputElement>('[data-ms-url]')?.value || '');
  const user = (form?.querySelector<HTMLInputElement>('[data-ms-user]')?.value || '').trim();
  const pass = form?.querySelector<HTMLInputElement>('[data-ms-pass]')?.value || '';
  if (!url) { say(tr('Adresse du serveur invalide.')); return; }
  say(tr('Connexion…'));
  const sv: MediaServer = { id: newServerId(), kind: 'kodi', name: hostOf(url) ? tr('Kodi ({host})', { host: hostOf(url) }) : 'Kodi', url, token: pass, userId: user, enabled: true, addedAt: Date.now() };
  try {
    await checkKodi(sv);
    ui.adding = '';
    addServer(sv);
    await runSync(sv);
  } catch (err) {
    say(errText(err, tr('Connexion impossible.')));
  }
}

/** Envoi du formulaire de connexion affiché (Jellyfin, Emby, WebDAV ou débrideur). */
function submitForm() {
  const kind = detailEl.querySelector('[data-ms-form]')?.getAttribute('data-ms-form') || '';
  if (DAV_FLAVORS.includes(kind)) loginDav(kind);
  else if ((DEBRID_LIBS as readonly string[]).includes(kind)) loginDebrid(kind as DebridLib);
  else if (kind === 'kodi') loginKodi();
  else if (kind === 'link') playLink();
  else if (kind === 'ftp') loginFtp();
  else if (kind === 'smb') { ui.adding = ''; paint(); addFolder(); }
  else login(kind === 'emby' ? 'emby' : 'jellyfin');
}

async function login(kind: 'jellyfin' | 'emby') {
  const form = detailEl.querySelector('[data-ms-form]');
  const url = normalizeServerUrl(form?.querySelector<HTMLInputElement>('[data-ms-url]')?.value || '');
  const user = (form?.querySelector<HTMLInputElement>('[data-ms-user]')?.value || '').trim();
  const pass = form?.querySelector<HTMLInputElement>('[data-ms-pass]')?.value || '';
  if (!url) { say(tr('Adresse du serveur invalide.')); return; }
  if (mixedContentBlocked(url)) { say(tr('Un navigateur ne peut pas joindre une adresse http : utilise l’adresse https du serveur, ou l’app ordinateur ou Android.')); return; }
  if (!user) { say(tr('Indique ton nom d’utilisateur.')); return; }
  say(tr('Connexion…'));
  try {
    const session = await loginJellyfin(kind, url, user, pass);
    const sv: MediaServer = { id: newServerId(), kind, name: session.serverName || KIND_LABEL[kind], url: session.url, token: session.token, userId: session.userId, enabled: true, addedAt: Date.now() };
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
    const sv: MediaServer = { id: newServerId(), kind: 'folder', name: picked.name, url: '', token: '', userId: picked.id, path: picked.path, enabled: true, addedAt: Date.now() };
    addServer(sv);
    await runSync(sv);
  } catch (err) {
    say(errText(err, tr('Lecture du dossier impossible.')));
  }
}

async function assign(input: HTMLInputElement) {
  const sv = getServers().find((x) => x.id === input.dataset.msAssign);
  if (!sv) return;
  const file = input.dataset.msFile as string;
  const index = await getIndex(sv.id);
  const um = index && index.unmatched ? index.unmatched.find((f) => f.ref === file) : null;
  const ref = tmdbRefOf(input.value, um && /S\d+E\d+/.test(um.guess || '') ? 'tv' : 'movie');
  if (!ref) { say(tr('Lien TMDB illisible.')); return; }
  updateServer(sv.id, { overrides: { ...sv.overrides, [file]: ref } });
  const fresh = getServers().find((x) => x.id === sv.id);
  if (fresh) await runSync(fresh);
}

function onServersChanged() {
  if (detailEl.querySelector('#ms-dyn') || detailEl.querySelector('#set-sources')) paint();
}

if (typeof window !== 'undefined') window.addEventListener(MEDIA_SERVERS_CHANGED, onServersChanged);

/** Pose la carte dans le panneau Sources (`#ms-card`), puis lit les index d'IndexedDB pour les nombres de titres. */
export function mountMediaServers() {
  const slot = detailEl.querySelector('#ms-card');
  if (!slot) return;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : noms, chemins et messages échappés par esc
  slot.innerHTML = mediaServersCardHTML();
  setMediaRowRenderer(mediaRowHTML);
  Promise.all(getServers().map((sv) => getIndex(sv.id))).then(() => paint()).catch(() => undefined);
}

function closeMenu() {
  if (!ui.menu) return false;
  ui.menu = '';
  paint();
  return true;
}

function startRename(id: string) {
  ui.renaming = id;
  ui.menu = '';
  paint();
  const inp = detailEl.querySelector<HTMLInputElement>('[data-ms-rename]');
  if (inp) { inp.focus(); inp.select(); }
}

function finishRename(input: HTMLInputElement) {
  const name = input.value.trim().slice(0, 60);
  const id = input.dataset.msRename as string;
  ui.renaming = '';
  if (name) { updateServer(id, { name }); afterIndexChange(); } else paint();
}

function openFlow(kind: string) {
  say('');
  ui.menu = '';
  const it = sourceCatalog().flatMap((c) => c.items).find((x) => x.id === kind);
  if (!it || it.state === 'off') { paint(); return; }
  if (it.state === 'soon') { ui.peek = ui.peek === kind ? '' : kind; paint(); detailEl.querySelector<HTMLElement>('[data-ms-add="' + CSS.escape(kind) + '"]')?.focus(); return; }
  ui.peek = '';
  ui.find = '';
  if (kind === 'stremio') { goStremio(); return; }
  if (kind === 'm3u') { goM3u(); return; }
  if (kind === 'youtube' || kind === 'twitch') { ui.adding = ''; location.hash = kind === 'twitch' ? '#/chaines/tw' : '#/chaines/yt'; return; }
  if (kind === 'share') kind = 'webdav';
  if (kind === 'plex') { addPlex(); return; }
  if (kind === 'folder') { ui.adding = ''; paint(); addFolder(); return; }
  ui.adding = kind;
  paint();
  detailEl.querySelector<HTMLElement>('[data-ms-form] input, [data-ms-form] select')?.focus();
}

detailEl.addEventListener('click', (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (ui.menu && !t.closest('[data-ms-menu-wrap]')) closeMenu();
  if (t.closest('[data-src-add]')) { e.preventDefault(); openChooser(); return; }
  if (!t.closest('#ms-dyn, [data-ms-row]')) return;
  const by = (attr: string) => t.closest('[' + attr + ']');
  let el;
  if ((el = by('data-ms-add'))) { e.preventDefault(); openFlow(el.getAttribute('data-ms-add') as string); return; }
  if (by('data-ms-peek-close')) { e.preventDefault(); const back = ui.peek; ui.peek = ''; paint(); detailEl.querySelector<HTMLElement>('[data-ms-add="' + CSS.escape(back) + '"]')?.focus(); return; }
  if (by('data-ms-cancel')) { e.preventDefault(); ui.peek = ''; ui.find = ''; ui.adding = ''; ui.plex = null; say(''); paint(); return; }
  if (by('data-ms-back')) { e.preventDefault(); ui.adding = 'choose'; say(''); paint(); return; }
  if (by('data-ms-login')) { e.preventDefault(); submitForm(); return; }
  if ((el = by('data-ms-proto'))) { e.preventDefault(); ui.adding = el.getAttribute('data-ms-proto') || 'webdav'; say(''); paint(); detailEl.querySelector<HTMLElement>('[data-ms-proto][aria-selected="true"]')?.focus(); return; }
  if ((el = by('data-ms-plex-pick'))) { e.preventDefault(); const px = ui.plex && ui.plex.servers ? ui.plex.servers[Number(el.getAttribute('data-ms-plex-pick'))] : null; if (px) choosePlex(px); return; }
  if (by('data-ms-keep')) { e.preventDefault(); ui.confirm = ''; paint(); return; }
  const id = (attr: string) => { el = by(attr); return el ? el.getAttribute(attr) : ''; };
  const sv = (x: string | null) => getServers().find((s) => s.id === x);
  let v;
  if ((v = id('data-ms-menu'))) {
    e.preventDefault();
    ui.menu = ui.menu === v ? '' : v;
    paint();
    if (ui.menu) detailEl.querySelector<HTMLElement>('[data-ms-row="' + CSS.escape(v) + '"] .ep-menu button:not([disabled])')?.focus();
    return;
  }
  if ((v = id('data-ms-toggle'))) { e.preventDefault(); const s = sv(v); if (s) { updateServer(v, { enabled: !s.enabled }); afterIndexChange(); } return; }
  if ((v = id('data-ms-sync'))) { e.preventDefault(); ui.menu = ''; const s = sv(v); if (s) runSync(s); else paint(); return; }
  if ((v = id('data-ms-rename-start'))) { e.preventDefault(); startRename(v); return; }
  if ((v = id('data-ms-ask-remove'))) { e.preventDefault(); ui.menu = ''; ui.confirm = v; paint(); detailEl.querySelector<HTMLElement>('[data-ms-keep]')?.focus(); return; }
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

detailEl.addEventListener('input', (e) => {
  const t = e.target;
  if (t instanceof HTMLInputElement && t.dataset.msFind !== undefined && t.closest('#ms-dyn')) { ui.find = t.value; filterTiles(t.value); }
});

detailEl.addEventListener('change', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || !t.closest('#ms-dyn, [data-ms-row]')) return;
  if (t.dataset.msAssign) assign(t);
});

detailEl.addEventListener('focusout', (e) => {
  const t = e.target;
  if (t instanceof HTMLInputElement && t.dataset.msRename && ui.renaming) finishRename(t);
});

// Entrée dans un champ de cette carte : pas d'envoi du formulaire des réglages du serveur qui l'entoure. Échap : ferme menu, renommage, confirmation.
detailEl.addEventListener('keydown', (e) => {
  const t = e.target;
  if (!(t instanceof Element) || !t.closest('#ms-dyn, [data-ms-row]')) return;
  if (e.key === 'Escape' && (ui.menu || ui.renaming || ui.confirm)) {
    e.stopPropagation();
    const back = ui.menu || ui.renaming || ui.confirm;
    ui.menu = ''; ui.renaming = ''; ui.confirm = '';
    paint();
    detailEl.querySelector<HTMLElement>('[data-ms-menu="' + CSS.escape(back) + '"]')?.focus();
    return;
  }
  if (e.key !== 'Enter' || !(t instanceof HTMLInputElement)) return;
  e.preventDefault();
  if (t.closest('[data-ms-form]')) submitForm();
  else if (t.dataset.msAssign) assign(t);
  else if (t.dataset.msRename) finishRename(t);
  else t.blur();
});

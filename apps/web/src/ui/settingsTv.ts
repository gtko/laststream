/* Réglages > Sources > « TV et chaînes » : box et tuners trouvés tout seuls sur le réseau (Freebox, HDHomeRun, Fritz!Box),
 * chaînes gratuites incluses (Pluto TV, Samsung TV Plus, listes GitHub Free-TV et iptv-org), et un seul champ pour un abonnement IPTV (lien M3U ou compte
 * Xtream, guide des programmes retrouvé tout seul). Les playlists sont lues par l'appareil ; leur définition (nom, adresse,
 * guide) est synchronisée avec le compte, chiffrée côté serveur, et écrite par le seul profil principal. Les adresses ne
 * sont jamais affichées en clair (identifiants fréquents). La recherche sur le réseau, elle, reste propre à l'appareil. */
import {
  BOX_MESSAGES, BoxError, type BoxList, channelsFromText, fetchBoxChannels, getBoxQuality, getBoxReach, maskUrl, newListId, QUALITY_KEYS,
  QUALITY_LABELS, type QualityKey, setBoxQuality, setBoxReach,
} from '../data/tvBox';
import { BOX_CANDIDATES, type BoxCandidate, type BoxFound, type BoxModel, detectBoxes, readIptv, readIptvInput } from '../data/tvDetect';
import { FAST_SOURCES, type FastSource, hiddenTvSources, setTvSourceShown } from '../data/tvHiddenSources';
import { addList, BOX_CHANGED, getLists, refreshAll, removeList, updateList } from '../data/tvSources';
import { isMainProfile, isServerMode } from '../data/auth';
import { detailEl as detailNode } from './dom';
import { esc } from './util';
import { syncSteps } from './settingsTvStep';
import { t as tr } from '../i18n';

const detailEl = detailNode as HTMLElement;

/** Écriture permise : hors compte serveur, ou profil principal (le serveur refuse les autres : `main_profile_required`). */
const canEdit = (): boolean => !isServerMode() || isMainProfile();

/** App Windows ou Android : seules à pouvoir joindre le réseau local. */
function inApp(): boolean {
  const w = globalThis as { chrome?: { webview?: unknown }; Capacitor?: { isNativePlatform?: () => boolean } };
  return !!w.chrome?.webview || !!w.Capacitor?.isNativePlatform?.();
}

const plural = (n: number): string => tr('{n} chaîne(s)', { n });

const BOX_NAME: Record<BoxModel, string> = {
  freebox: tr('Freebox'),
  hdhomerun: tr('Tuner TNT réseau (HDHomeRun)'),
  fritzbox: tr('Fritz!Box (câble)'),
};
const BOX_DESC: Record<BoxModel, string> = {
  freebox: tr('Les chaînes de ta box Free, lues sur ton réseau.'),
  hdhomerun: tr('La TNT de ton antenne, sans abonnement.'),
  fritzbox: tr('Les chaînes du câble de ta Fritz!Box.'),
};
const FAST_NAME: Record<FastSource, string> = { pluto: 'Pluto TV', samsung: 'Samsung TV Plus', freetv: 'Free-TV (GitHub)', iptvorg: 'iptv-org (GitHub)' };
/** Listes publiques tenues sur GitHub : on dit d'où viennent les chaînes. */
const fastDesc = (id: FastSource): string =>
  id === 'freetv' ? tr('Chaînes publiques en clair, liste communautaire tenue sur GitHub.')
    : id === 'iptvorg' ? tr('Chaînes publiques du monde entier, liste communautaire tenue sur GitHub.')
      : tr('Chaînes gratuites, déjà incluses dans l’onglet TV.');

/** Dernière recherche sur le réseau (mémoire de session). */
const scan: { running: boolean; at: number; found: BoxFound[] } = { running: false, at: 0, found: [] };
const RESCAN_MS = 60_000;

/** Lecture d'une box : la Freebox a ses propres règles d'analyse (qualités, numéros). */
const readBox = (c: BoxCandidate) => fetchBoxChannels(c.url, { list: c.listId, freebox: c.id === 'freebox' });

/** Lance la recherche (une à la fois, au plus une par minute sauf demande explicite). */
export async function scanNetwork(force = false, read = readBox): Promise<void> {
  if (scan.running || (!force && Date.now() - scan.at < RESCAN_MS)) return;
  scan.running = true;
  paint();
  try {
    scan.found = await detectBoxes(read);
  } finally {
    scan.running = false;
    scan.at = Date.now();
    paint();
  }
}

function boxRow(c: BoxCandidate): string {
  const added = getLists().find((l) => l.id === c.listId);
  const found = scan.found.find((f) => f.id === c.id);
  const ready = !added && found && found.channels.length;
  const state = added ? tr('Ajoutée · {n}', { n: plural(added.channels.length) }) + (getBoxReach(added.id) === false ? ' · ' + tr('injoignable pour l’instant') : '')
    : ready ? tr('Trouvée sur ton réseau · {n}', { n: plural(found.channels.length) })
      : scan.running ? tr('Recherche…') : scan.at ? tr('Rien trouvé') : BOX_DESC[c.id];
  const action = ready && canEdit() ? '<button type="button" class="btn btn-primary btn-sm" data-box-pick="' + c.id + '">' + tr('Ajouter') + '</button>' : '';
  return '<div class="set-row tv-box' + (ready ? ' is-found' : '') + '" data-nav data-box-model="' + c.id + '"><div class="set-row-t"><span class="set-row-l">' + esc(BOX_NAME[c.id]) + '</span>' +
    '<span class="set-row-d">' + esc(state) + '</span></div><div class="set-row-c">' + action + '</div></div>';
}

function networkHTML(): string {
  if (!inApp()) {
    return '<p class="set-hint">' + esc(tr('Un navigateur ne peut pas joindre ta box : la recherche se fait dans les apps Windows et Android.')) + '</p>';
  }
  const q = getBoxQuality();
  const hasBox = getLists().some((l) => l.kind === 'freebox');
  return BOX_CANDIDATES.map(boxRow).join('') +
    '<div class="set-row" data-nav><div class="set-row-t"><span class="set-row-l">' + esc(tr('Livebox, Bbox, box SFR')) + '</span>' +
    '<span class="set-row-d">' + esc(tr('Leur TV ne sort pas sur le réseau sous forme lisible : utilise l’app de ton opérateur, ou un tuner TNT réseau.')) + '</span></div></div>' +
    (hasBox ? '<div class="set-row" data-nav><label class="set-row-t" for="tv-box-q"><span class="set-row-l">' + esc(tr('Qualité préférée')) + '</span>' +
      '<span class="set-row-d">' + esc(tr('Les chaînes de la box existent en plusieurs qualités ; HD par défaut, sinon la meilleure disponible.')) + '</span></label>' +
      '<div class="set-row-c"><select class="set-input" id="tv-box-q" data-box-quality>' +
      QUALITY_KEYS.map((k) => '<option value="' + k + '"' + (k === q ? ' selected' : '') + '>' + esc(QUALITY_LABELS[k]) + '</option>').join('') + '</select></div></div>' : '') +
    '<div class="set-actions"><button type="button" class="btn btn-ghost btn-sm" data-box-scan' + (scan.running ? ' disabled' : '') + '>' + esc(tr('Chercher à nouveau')) + '</button></div>';
}

function fastHTML(): string {
  const hidden = hiddenTvSources();
  return FAST_SOURCES.map((id) => {
    const on = !hidden.has(id);
    return '<div class="set-row" data-nav><div class="set-row-t"><span class="set-row-l">' + esc(FAST_NAME[id]) + '</span>' +
      '<span class="set-row-d">' + esc(fastDesc(id)) + '</span></div><div class="set-row-c">' +
      '<button type="button" class="set-switch" role="switch" data-tv-fast="' + id + '" aria-checked="' + on + '" aria-label="' + esc(tr('Montrer {name}', { name: FAST_NAME[id] })) + '"><span class="set-switch-k"></span></button></div></div>';
  }).join('');
}

function listRow(l: BoxList, edit: boolean): string {
  const reach = getBoxReach(l.id);
  const state = !l.enabled ? tr('désactivée') : reach === false ? tr('injoignable pour l’instant') : plural(l.channels.length);
  const src = l.kind === 'file' ? tr('Fichier importé sur cet appareil') : l.kind === 'freebox' ? tr('Freebox détectée sur cet appareil') : maskUrl(l.url);
  const guide = l.guideUrl ? ' · ' + tr('guide des programmes') : '';
  const sync = l.synced ? ' · ' + tr('synchronisée avec le compte') : '';
  return '<div class="set-row is-stack" data-nav data-box-list="' + esc(l.id) + '"><div class="set-row-t">' +
    (edit ? '<input class="set-input" type="text" value="' + esc(l.name) + '" maxlength="60" aria-label="' + esc(tr('Nom de la playlist')) + '" data-box-rename="' + esc(l.id) + '">'
      : '<span class="set-row-l">' + esc(l.name) + '</span>') +
    '<span class="set-row-d">' + esc(src + guide + ' · ' + state + sync) + '</span></div>' +
    (edit ? '<div class="set-actions"><button type="button" class="btn btn-ghost btn-sm" data-box-toggle="' + esc(l.id) + '">' + esc(l.enabled ? tr('Désactiver') : tr('Activer')) + '</button>' +
      (l.kind === 'file' ? '' : '<button type="button" class="btn btn-ghost btn-sm" data-box-refresh="' + esc(l.id) + '">' + esc(tr('Actualiser')) + '</button>') +
      '<button type="button" class="btn btn-ghost btn-sm" data-box-remove="' + esc(l.id) + '">' + esc(tr('Retirer')) + '</button></div>' : '') + '</div>';
}

const card = (title: string, desc: string, body: string): string =>
  '<div class="set-card"><div class="set-card-h"><div class="set-card-t"><h3>' + esc(title) + '</h3>' + (desc ? '<p>' + esc(desc) + '</p>' : '') + '</div></div>' +
  '<div class="set-card-b">' + body + '</div></div>';

/** Ce qui change avec la recherche et les playlists : redessiné à chaque changement. */
function dynamicHTML(): string {
  const lists = getLists();
  const edit = canEdit();
  return card(tr('Sur ton réseau'), tr('Les box et tuners qui partagent leurs chaînes, trouvés tout seuls. Rien à taper.'), networkHTML()) +
    card(tr('Déjà inclus, gratuit'), '', fastHTML()) +
    (lists.length || !edit ? card(tr('Mes chaînes et playlists'), tr('Lues par cet appareil, jamais par le serveur.'),
      lists.map((l) => listRow(l, edit)).join('') + (edit ? '' : '<p class="set-msg">' + esc(tr('Les playlists du compte sont gérées par le profil principal.')) + '</p>')) : '') +
    '<p class="set-msg" id="tv-box-msg" role="status"></p>';
}

/** Champ IPTV unique : statique, il garde ce que l'on tape pendant les actualisations. */
function iptvHTML(): string {
  if (!canEdit()) return '';
  return card(tr('Ton abonnement IPTV'), tr('Colle ce que ton fournisseur t’a donné : un lien de playlist M3U ou ton compte Xtream (adresse avec username et password). Enregistré chiffré sur ton compte, jamais affiché.'),
    '<div class="set-row is-stack" data-nav><label class="set-row-t" for="tv-iptv-url"><span class="set-row-l">' + esc(tr('Lien ou compte')) + '</span></label>' +
    '<div class="set-row-c"><input class="set-input" id="tv-iptv-url" type="url" placeholder="http://…/get.php?username=…&amp;password=…" data-box-url autocomplete="off" spellcheck="false">' +
    '<p class="set-hint" id="tv-iptv-kind" aria-live="polite"></p></div></div>' +
    '<details class="tv-iptv-more"><summary>' + esc(tr('Nom et guide des programmes (facultatif)')) + '</summary>' +
    '<div class="set-row is-stack"><label class="set-row-t" for="tv-iptv-name"><span class="set-row-l">' + esc(tr('Nom')) + '</span></label><div class="set-row-c"><input class="set-input" id="tv-iptv-name" type="text" maxlength="60" data-box-name autocomplete="off"></div></div>' +
    '<div class="set-row is-stack"><label class="set-row-t" for="tv-iptv-guide"><span class="set-row-l">' + esc(tr('Guide des programmes (XMLTV)')) + '</span>' +
    '<span class="set-row-d">' + esc(tr('Seulement si ton fournisseur ne l’annonce pas : on le cherche d’abord tout seul.')) + '</span></label>' +
    '<div class="set-row-c"><input class="set-input" id="tv-iptv-guide" type="url" placeholder="http://…/xmltv.xml.gz" data-box-guide autocomplete="off" spellcheck="false"></div></div></details>' +
    '<div class="set-actions"><button type="button" class="btn btn-primary btn-sm" data-box-add>' + esc(tr('Ajouter les chaînes')) + '</button>' +
    '<label class="btn btn-ghost btn-sm">' + esc(tr('Importer un fichier .m3u')) + '<input type="file" accept=".m3u,.m3u8,text/plain,audio/x-mpegurl" hidden data-box-file></label></div>');
}

export function tvPanelHTML(): string {
  if (inApp()) setTimeout(() => { void scanNetwork(); }, 0);
  return '<div id="tv-box-dyn">' + dynamicHTML() + '</div>' + iptvHTML();
}

const say = (text: string): void => { const el = detailEl.querySelector('#tv-box-msg'); if (el) el.textContent = text; };
const errText = (err: unknown): string => (err instanceof BoxError ? BOX_MESSAGES[err.code] : tr('Playlist illisible.'));
const field = (sel: string): HTMLInputElement | null => detailEl.querySelector<HTMLInputElement>(sel);

function paint(): void {
  const el = detailEl.querySelector('#tv-box-dyn');
  if (!el) return;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : noms et adresses masquées échappés par esc
  el.innerHTML = dynamicHTML();
  // TV : la liste « Qualité préférée », apparue avec la box, reçoit son bouton « ◀ valeur ▶ » comme les autres.
  if (document.documentElement.dataset.device === 'tv') syncSteps(el);
}

window.addEventListener(BOX_CHANGED, paint);

/** Ajoute une box trouvée : ses chaînes sont déjà lues, rien à retaper. */
function pick(id: string): void {
  const c = BOX_CANDIDATES.find((x) => x.id === id);
  const found = scan.found.find((f) => f.id === id);
  if (!c || !found || !found.channels.length) return;
  setBoxReach(c.listId, true);
  addList({ id: c.listId, name: id === 'freebox' ? tr('Ma Freebox') : BOX_NAME[c.id], kind: id === 'freebox' ? 'freebox' : 'url', url: c.url, guideUrl: '', enabled: true, channels: found.channels, synced: false });
  say(tr('{n} ajoutée(s) : elles sont dans l’onglet TV.', { n: plural(found.channels.length) }));
}

/** Dit, pendant la saisie, ce que l'on a compris du lien collé. */
function describeInput(raw: string): void {
  const out = detailEl.querySelector('#tv-iptv-kind');
  if (!out) return;
  const k = readIptvInput(raw).kind;
  out.textContent = !raw.trim() ? '' : k === 'xtream' ? tr('Compte Xtream reconnu : toutes les chaînes et le guide des programmes seront ajoutés.')
    : k === 'm3u' ? tr('Lien de playlist : le guide des programmes sera cherché dans la playlist.') : BOX_MESSAGES.invalid_url;
}

async function add(): Promise<void> {
  const input = readIptvInput(field('[data-box-url]')?.value ?? '');
  const guide = (field('[data-box-guide]')?.value ?? '').trim();
  if (input.kind === 'invalid' || (guide && readIptvInput(guide).kind === 'invalid')) { say(BOX_MESSAGES.invalid_url); return; }
  let name = (field('[data-box-name]')?.value ?? '').trim();
  if (!name) name = new URL(input.url).hostname;
  say(tr('Lecture de la playlist…'));
  const id = newListId();
  try {
    const read = await readIptv(input, id);
    const guideUrl = guide || read.guideUrl;
    addList({ id, name, kind: 'url', url: input.url, guideUrl, enabled: true, channels: read.channels, synced: isServerMode() });
    ['[data-box-url]', '[data-box-guide]', '[data-box-name]'].forEach((s) => { const el = field(s); if (el) el.value = ''; });
    describeInput('');
    say(tr('{n} ajoutée(s).', { n: plural(read.channels.length) }) + (guideUrl ? ' ' + tr('Lecture du guide des programmes…') : ''));
    if (guideUrl) void refreshAll(true).then(() => say(tr('{n} ajoutée(s), guide à jour.', { n: plural(read.channels.length) })));
  } catch (err) {
    say(errText(err));
  }
}

async function importFile(file: File | undefined): Promise<void> {
  if (!file) return;
  try {
    const id = newListId();
    const channels = channelsFromText(await file.text(), { list: id });
    addList({ id, name: file.name.replace(/\.[^.]+$/, '').slice(0, 60) || tr('Playlist'), kind: 'file', url: '', guideUrl: '', enabled: true, channels, synced: false });
    say(tr('{n} importée(s) (gardées sur cet appareil).', { n: plural(channels.length) }));
  } catch (err) {
    say(errText(err));
  }
}

function onClick(e: Event): void {
  const t = e.target;
  if (!(t instanceof Element) || !t.closest('#tv-sources')) return;
  const by = (attr: string): HTMLElement | null => t.closest<HTMLElement>('[' + attr + ']');
  let el: HTMLElement | null;
  if (by('data-box-scan')) { e.preventDefault(); void scanNetwork(true); return; }
  if ((el = by('data-box-pick'))) { e.preventDefault(); pick(el.getAttribute('data-box-pick') ?? ''); return; }
  if (by('data-box-add')) { e.preventDefault(); void add(); return; }
  if ((el = by('data-tv-fast'))) {
    e.preventDefault();
    const id = el.getAttribute('data-tv-fast') as FastSource;
    const on = el.getAttribute('aria-checked') !== 'true';
    setTvSourceShown(id, on);
    el.setAttribute('aria-checked', String(on));
    return;
  }
  if ((el = by('data-box-toggle'))) { e.preventDefault(); const id = el.getAttribute('data-box-toggle'); const l = getLists().find((x) => x.id === id); if (l) updateList(l.id, { enabled: !l.enabled }); return; }
  if (by('data-box-refresh')) { e.preventDefault(); say(tr('Actualisation…')); void refreshAll(true).then(() => say(tr('Playlists actualisées.'))); return; }
  if ((el = by('data-box-remove'))) { e.preventDefault(); removeList(el.getAttribute('data-box-remove') ?? ''); say(tr('Playlist retirée.')); }
}

function onChange(e: Event): void {
  const t = e.target;
  if (!(t instanceof HTMLElement) || !t.closest('#tv-sources')) return;
  if (t instanceof HTMLInputElement && t.dataset['boxFile'] !== undefined) { void importFile(t.files?.[0]); t.value = ''; return; }
  if (t instanceof HTMLInputElement && t.dataset['boxRename']) { const n = t.value.trim().slice(0, 60); if (n) updateList(t.dataset['boxRename'], { name: n }); return; }
  if (t instanceof HTMLSelectElement && t.dataset['boxQuality'] !== undefined) { setBoxQuality(t.value as QualityKey); window.dispatchEvent(new Event(BOX_CHANGED)); }
}

function onInput(e: Event): void {
  const t = e.target;
  if (t instanceof HTMLInputElement && t.dataset['boxUrl'] !== undefined && t.closest('#tv-sources')) describeInput(t.value);
}

detailEl.addEventListener('click', onClick);
detailEl.addEventListener('change', onChange);
detailEl.addEventListener('input', onInput);

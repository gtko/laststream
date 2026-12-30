import './offlineHome.css';
import { listDownloads, platformAvailability, subscribeDownloads } from '../downloads/service';
import { offlineTitles } from '../mediaServers/local';
import type { IndexedTitle } from '../mediaServers/types';
import { downloadEntries, libraryEntries, toPlayCard, type OfflineEntry } from './offlineEntries';
import { userStore, type ProgressEntry } from '../data/userStore';
import { isKidProfile } from '../data/auth';
import { playBest } from '../player/sessionLoader';
import { IMG } from './constants';
import { app } from './dom';
import { brand, row } from './fragments';
import { state } from './state';
import { posterCard } from './tiles';
import { t } from '../i18n';

function posterOf(key: string): string {
  const known = state.byKey.get(key) as { poster?: string } | undefined;
  if (known?.poster) return known.poster;
  const entry = [...userStore.getLibrary(), ...userStore.getLater()].find((x) => x.type + ':' + x.id === key);
  if (entry?.poster) return IMG('w342', entry.poster);
  const p = userStore.getProgress(key);
  return p?.poster ? IMG('w342', p.poster) : '';
}

function card(e: OfflineEntry, i: number): string {
  const known = state.byKey.get(e.key) as { name?: string } | undefined;
  const it = { key: e.key, id: e.id, type: e.type, name: known?.name || e.name, poster: posterOf(e.key), backdrop: '', year: '', genre: '' };
  const rank = state.topBadge.get(e.key);
  return toPlayCard(posterCard(it, { caption: e.caption, alwaysMeta: true }), i, rank ? t('Top 10 cette semaine, numéro {rank}', { rank }) : '');
}

function section(id: string, title: string, entries: OfflineEntry[], start: number): string {
  if (!entries.length) return '';
  return '<section class="row-section" id="' + id + '" aria-labelledby="h-' + id + '"><h2 class="row-title" id="h-' + id + '">' + title + '</h2>' +
    row(entries.map((e, i) => card(e, start + i)).join('')) + '</section>';
}

const ICON_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 12.5a10 10 0 0 1 4-2.3M19 12.5a10 10 0 0 0-3.3-2M2 8.8a15 15 0 0 1 4.7-2.9M22 8.8A15 15 0 0 0 10.6 5M12 20h.01"/></svg>';

let shown: OfflineEntry[] = [];
let unsub: (() => void) | null = null;
let token = 0;

export function offlineHomeHTML(dl: OfflineEntry[], lib: OfflineEntry[], header = '<header class="topbar">' + brand() + '</header>', noNetwork = true): string {
  const none = !dl.length && !lib.length;
  const banner = '<div class="off-banner" role="status">' + ICON_OFF + '<div class="off-text"><strong>' + (noNetwork ? t('Pas de connexion internet') : t('Le catalogue ne répond pas')) + '</strong><span>' +
    (none ? t('Rien n’est disponible hors connexion pour l’instant. Télécharge des films ou ajoute un dossier, un NAS ou un serveur de la maison dans Sources.')
      : t('Seul ce qui se lit sans internet est affiché : tes téléchargements et ta médiathèque de la maison.')) +
    '</span></div><div class="off-acts"><button type="button" class="btn btn-ghost" data-retry>' + t('Réessayer') + '</button>' +
    '<button type="button" class="btn btn-ghost" data-settings>' + t('Réglages') + '</button></div></div>';
  return '<main id="main" class="page-a page-offline">' + header + banner + '<div class="rows">' +
    section('off-dl', t('Téléchargés'), dl, 0) + section('off-lib', t('Sur ta médiathèque'), lib, dl.length) +
    (none ? '<p class="off-empty"><a class="btn btn-primary" href="#/downloads" data-go>' + t('Voir les téléchargements') + '</a></p>' : '') +
    '</div></main>';
}

function paint(dl: OfflineEntry[], lib: OfflineEntry[], header: string, noNetwork: boolean): void {
  shown = [...dl, ...lib];
  app.innerHTML = offlineHomeHTML(dl, lib, header, noNetwork); // eslint-disable-line laststream/no-html-sink
}

function resumeOf(key: string): ProgressEntry | null {
  return userStore.continueWatching().find((p) => p.key === key) ?? null;
}

export async function renderOfflineHome(header: string, noNetwork: boolean, after: () => void = () => undefined): Promise<void> {
  const my = ++token;
  const allowDl = !isKidProfile() && platformAvailability().ok;
  const dlNow = () => (allowDl ? downloadEntries(listDownloads()) : []);
  let titles: IndexedTitle[] = [];
  let sig = '';
  const draw = () => {
    if (my !== token) return;
    const dl = dlNow();
    const next = dl.map((e) => e.key + e.season + ':' + e.episode).join('|') + '#' + titles.length + (document.querySelector('.page-offline') ? '' : '!');
    if (next === sig) return;
    sig = next;
    paint(dl, libraryEntries(titles, new Set(dl.map((e) => e.key)), resumeOf), header, noNetwork);
    after();
  };
  draw();
  unsub?.();
  unsub = allowDl ? subscribeDownloads(() => draw()) : null;
  titles = await offlineTitles().catch(() => []);
  draw();
}

export function stopOfflineHome(): void {
  token++;
  unsub?.();
  unsub = null;
}

function onActivate(ev: Event): void {
  const el = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-offline-play]') : null;
  if (!el || !document.querySelector('.page-offline')) return;
  if (ev instanceof KeyboardEvent && ev.key !== 'Enter' && ev.key !== ' ') return;
  const e = shown[Number(el.dataset.offlinePlay)];
  if (!e) return;
  ev.preventDefault();
  ev.stopPropagation();
  void Promise.resolve(playBest({ type: e.type, id: e.id, name: e.name, key: e.key, season: e.season ?? null, episode: e.episode ?? null } as never, el)).catch(() => undefined);
}
document.addEventListener('click', onActivate, true);
document.addEventListener('keydown', onActivate, true);

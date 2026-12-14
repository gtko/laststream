/*
 * « Prévenir quand la VF sort » : entrée du menu « … » (carte « Reprendre la lecture » d'une série, ligne d'un épisode),
 * bandeau « VF attendue » et sorties VF du Calendrier, vérifications périodiques quand l'app est ouverte, annonce quand
 * une VF est trouvée. La recherche elle-même (data/vfWatch.ts) est chargée à la demande.
 */
import { addWatch, DUB_LANGS, removeWatch, vfCalendarEvents, vfFound, vfPredictedEvents, vfWatches, watchOf, type VfFound, type VfPrediction, type VfWatch } from '../data/vfWatchStore';
import { userStore } from '../data/userStore';
import { getLangPrefs } from '../data/langPrefs';
import { episodeLabel } from '../data/calendar';
import { toast } from './dom';
import { ICON } from './icons';
import { registerCtxItems } from './state';
import { esc } from './util';
import { intlLocale, t as tr } from '../i18n';
import { unlockFeature } from '../data/features';

type VfModule = typeof import('../data/vfWatch');
interface EpisodeMeta { key: string; title: string; poster?: string; season: number; episode: number; lang: string }
interface CtxItem { id: string; label: string; icon: string; run: () => void }
interface CtxTarget { kind: string; key?: string; inContinue?: boolean; season?: number; episode?: number; model?: { type?: string; key: string; name: string; posterPath?: string } | null }

const profileId = (): string => userStore.currentProfile()?.id || 'default';

/** Langue de doublage à attendre : la langue audio principale du profil, si les noms de copies permettent de la reconnaître. */
export function wantedDubLang(): string | null {
  const audio = getLangPrefs().audio;
  return DUB_LANGS.includes(audio) ? audio : null;
}

/** « VF », « version anglaise »… : nom du doublage dans les messages. */
export function dubName(lang = 'fr'): string {
  if (lang === 'en') return tr('version anglaise');
  if (lang === 'es') return tr('version espagnole');
  if (lang === 'de') return tr('version allemande');
  if (lang === 'it') return tr('version italienne');
  return tr('VF');
}
/** Premier passage après le lancement, puis toutes les 3 h tant que l'app est ouverte (chaque épisode : 12 h au plus souvent). */
const FIRST_RUN_MS = 30_000;
const RUN_EVERY_MS = 3 * 3_600_000;
/** Événement envoyé quand la liste change (ajout, retrait, VF trouvée) : le Calendrier ouvert se met à jour. */
export const VF_CHANGED = 'ls:vfwatch';
const changed = (): void => { document.dispatchEvent(new CustomEvent(VF_CHANGED)); };

let configured: Promise<VfModule> | null = null;
function checker(): Promise<VfModule> {
  if (!configured) {
    const p = import('../data/vfWatch').then((m) => {
      m.configureVfChecks({ profile: profileId, onFound: announce });
      return m;
    });
    p.catch(() => { configured = null; });
    configured = p;
  }
  return configured;
}

function openEpisode(f: VfFound): void {
  void import('./sources-ui').then((s) => s.openSources({ type: 'tv', id: f.key.slice(3), name: f.title, season: f.season, episode: f.episode, key: f.key }, null));
}

/** Une VF trouvée : message dans l'app avec « Regarder », et notification système si l'app est en arrière-plan. */
export function announce(f: VfFound): void {
  const ep = episodeLabel(f.season, f.episode);
  const msg = tr('{title} {ep} est sorti en {v} ({tag})', { title: f.title, ep, v: dubName(f.lang), tag: f.tag });
  changed();
  toast(msg, { ms: 10000, action: { label: tr('Regarder'), run: () => openEpisode(f) } });
  const N = globalThis.Notification;
  if (typeof N !== 'function' || N.permission !== 'granted' || !document.hidden) return;
  try {
    const n = new N(tr('Doublage disponible'), { body: msg, icon: '/icons/icon-192.png', tag: 'laststream-vf-' + f.key + '-' + f.season + '-' + f.episode });
    n.onclick = () => {
      try { globalThis.focus(); } catch { /* fenêtre déjà au premier plan */ }
      location.hash = '#/calendar';
      n.close();
    };
  } catch {
    // Android (WebView) : pas de notification construite depuis la page ; le message et le calendrier prennent le relais.
  }
}

/** Lance un passage de vérification (sans effet s'il n'y a rien à attendre). `force` : la série vient d'être ajoutée. */
function runChecks(force?: string): Promise<number> {
  if (!vfWatches(profileId()).length) return Promise.resolve(0);
  return checker().then((m) => m.runVfChecks(undefined, force)).catch(() => 0);
}

function askNotify(): void {
  const N = globalThis.Notification;
  if (typeof N === 'function' && N.permission === 'default') N.requestPermission().catch(() => undefined);
}

/** Active l'attente de la VF à partir de cet épisode, puis les suivants ; vérifie tout de suite. */
export function startWatch(meta: EpisodeMeta): boolean {
  const ok = addWatch(profileId(), { key: meta.key, title: meta.title, poster: meta.poster || '', season: meta.season, episode: meta.episode, series: true, lang: meta.lang }, Date.now());
  if (!ok) { toast(tr('Trop d’épisodes en attente de doublage : retires-en un depuis le Calendrier')); return false; }
  askNotify();
  unlockFeature('vf');
  const ep = episodeLabel(meta.season, meta.episode);
  toast(tr('On te prévient quand {ep} sort en {v}, puis les suivants. Tu le verras aussi dans le Calendrier.', { ep, v: dubName(meta.lang) }), {
    ms: 8000,
    action: { label: tr('Seulement cet épisode'), run: () => onlyThisEpisode(meta.key, ep) },
  });
  changed();
  void runChecks(meta.key);
  return true;
}

function onlyThisEpisode(key: string, ep: string): void {
  const w = watchOf(profileId(), key);
  if (w) addWatch(profileId(), { ...w, series: false }, w.addedAt);
  changed();
  toast(tr('On te prévient seulement pour {ep}', { ep }));
}

function stopWatch(key: string): void {
  removeWatch(profileId(), key);
  toast(tr('Tu ne seras plus prévenu du doublage de ce titre'));
  changed();
}

/**
 * Entrée du menu pour un épisode d'une série : attendre son doublage dans la langue audio du profil, ou ne plus attendre si
 * la série est déjà attendue. Rien quand la langue principale est la VO ou une langue que les noms de copies ne disent pas.
 */
function itemFor(meta: Omit<EpisodeMeta, 'lang'>): CtxItem[] {
  const w = watchOf(profileId(), meta.key);
  if (w) return [{ id: 'vfwatch', label: tr('Ne plus attendre la {v} ({ep})', { v: dubName(w.lang), ep: episodeLabel(w.season, w.episode) }), icon: ICON.bellOn, run: () => stopWatch(meta.key) }];
  const lang = wantedDubLang();
  if (!lang) return [];
  return [{ id: 'vfwatch', label: tr('Prévenir quand la {v} sort', { v: dubName(lang) }), icon: ICON.bell, run: () => { startWatch({ ...meta, lang }); } }];
}

/** Entrées du menu contextuel : épisode d'une fiche de série, carte « Reprendre la lecture » d'une série. */
export function vfCtxItems(t: CtxTarget): CtxItem[] {
  const m = t.model;
  if (t.kind === 'episode' && m && m.type === 'tv' && t.season != null && t.episode != null) {
    return itemFor({ key: m.key, title: m.name, poster: m.posterPath, season: t.season, episode: t.episode });
  }
  if (t.kind === 'title' && t.inContinue && t.key && /^tv:\d+$/.test(t.key)) {
    const p = userStore.continueWatching().find((x) => x.key === t.key);
    if (!p || p.season == null || p.episode == null) return [];
    return itemFor({ key: t.key, title: p.title, poster: p.poster, season: p.season, episode: p.episode });
  }
  return [];
}

// ---------- Calendrier ----------

/** Doublages trouvés dans le mois, pour le Calendrier. */
export const vfMonthEvents = (from: string, to: string): ReturnType<typeof vfCalendarEvents> => vfCalendarEvents(vfFound(profileId()), from, to);

/** « S2 É8 · VF prévue » (date annoncée) ou « S2 É8 · VF estimée » (déduite du rythme de sortie). */
const predictedLabel = (w: VfWatch, p: VfPrediction['episodes'][number]): string =>
  episodeLabel(p.season, p.episode) + ' · ' + (p.sure ? tr('{v} prévue', { v: dubName(w.lang) }) : tr('{v} estimée', { v: dubName(w.lang) }));

/** Sorties du mois, avec les doublages trouvés et les dates prévues ajoutés (même forme que les sorties des suivis). */
export function withVfEvents<T>(events: T[], from: string | undefined, to: string | undefined): T[] {
  if (!from || !to) return events;
  const predicted = vfPredictedEvents(vfWatches(profileId()), from, to, predictedLabel);
  return [...events, ...(vfMonthEvents(from, to) as unknown as T[]), ...(predicted as unknown as T[])];
}

/** Date prévue de l'épisode attendu, avec la plateforme et la source (bandeau du Calendrier). */
function predictionHTML(w: VfWatch): string {
  const p = w.predicted?.episodes.find((e) => e.season === w.season && e.episode === w.episode);
  if (!p || !w.predicted) return '';
  const date = new Date(p.date + 'T00:00:00').toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long' });
  const what = p.sure ? tr('prévue le {date}', { date }) : tr('estimée au {date}', { date });
  return '<span class="cal-vf-p">' + esc(what + (w.predicted.platform ? ' · ' + w.predicted.platform : '')) +
    ' · <a href="' + esc(w.predicted.source) + '" target="_blank" rel="noopener noreferrer">' + tr('source') + '</a></span>';
}

/** Doublage trouvé pour cet épisode de cette série (carte « Reprendre la lecture »), le plus récent s'il y en a plusieurs. */
export function vfFoundFor(key: string, season: number, episode: number): VfFound | null {
  const list = vfFound(profileId()).filter((f) => f.key === key && f.season === season && f.episode === episode);
  return list[list.length - 1] ?? null;
}

/** Rien de suivi ni d'attendu en VF : le Calendrier affiche son message d'accueil. */
export const vfNothing = (): boolean => !vfWatches(profileId()).length && !vfFound(profileId()).length;

/** Épisodes attendus en VF : la date de sortie s'inscrit dans le calendrier le jour où une copie apparaît. */
export function vfWaitingHTML(): string {
  const list = vfWatches(profileId());
  if (!list.length) return '';
  return '<section class="cal-vf" aria-labelledby="cal-vf-h" data-nav><h2 id="cal-vf-h">' + tr('Doublages attendus') + '</h2>' +
    '<p class="cal-vf-sub">' + tr('Les dates prévues viennent d’une recherche web (une estimation). L’app vérifie aussi tes sources toutes les 12 h et inscrit le jour où le doublage apparaît vraiment.') + '</p>' +
    '<ul>' + list.map((w) => '<li><span class="cal-vf-t"><b>' + esc(w.title) + '</b> ' + esc(episodeLabel(w.season, w.episode)) + (w.series ? ' ' + tr('et les suivants') : '') + ' · ' + esc(dubName(w.lang)) + '</span>' + predictionHTML(w) +
      '<button type="button" class="cal-vf-x" data-vfstop="' + esc(w.key) + '" aria-label="' + esc(tr('Ne plus attendre le doublage :') + ' ' + w.title) + '">' + ICON.close + '</button></li>').join('') + '</ul></section>';
}

/** Clic sur la croix d'un épisode attendu (bandeau du Calendrier). */
function vfClick(e: Event): void {
  const t = e.target instanceof Element ? e.target : null;
  const stop = t?.closest<HTMLElement>('[data-vfstop]');
  if (stop?.dataset.vfstop) stopWatch(stop.dataset.vfstop);
}

registerCtxItems(vfCtxItems);
if (typeof document !== 'undefined') document.addEventListener('click', vfClick);

/** Vérifications : un peu après le lancement, puis régulièrement, et au retour sur l'app. */
export function scheduleVfChecks(): void {
  setTimeout(() => { void runChecks(); setInterval(() => { void runChecks(); }, RUN_EVERY_MS); }, FIRST_RUN_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void runChecks(); });
}
if (typeof document !== 'undefined' && !import.meta.env?.VITEST) scheduleVfChecks();

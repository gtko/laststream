/* Lecteur natif Android : choix de piste ou de source faits dans son panneau, listes et options poussées vers lui. */
import { wantedSubLang } from '../data/langPrefs';
import { whoOffered } from './sessionWho';
import { userStore } from '../data/userStore';
import { POLL_EVERY_MS, pollSources, recommendFor, sourceLangFor } from '../sources/load';
import { originSummary } from '../sources/info';
import { badSources, getMemory, remember, sourceKey } from './memory';
import { toNativeEpisodes, toNativeSegments, toNativeSources } from './native';
import { getBufferLevel, vlcNetworkCachingMs } from './bufferLevel';
import { playView } from './sessionPlay';
import { langLabel, langUpgradeOf } from './langUpgrade';
import { S, activeLangPrefs, audioPreference, badKey, headingFor, langPrefsOf, nextRef, originalLangOf, sourceLine } from './sessionState';
import { t } from '../i18n';
import { effectiveSubMode } from './sessionTracks';
import type { NativeEngine } from './engines';
import type { PlayerSession, PlayerUI } from './sessionTypes';

/** Évènement du panneau natif : piste choisie (`kind`, `lang`) ou source choisie (`id`, `position`). */
interface NativePick { kind?: string; lang?: string; id?: unknown; position?: unknown }

/** Session ouverte : ces fonctions ne sont appelées qu'avec un lecteur natif en cours. */
const openSession = (): PlayerSession => S.P as PlayerSession;


/** Choix de piste fait dans le panneau du lecteur natif : mémorisé par titre, comme dans le lecteur web. */
export function onNativeTrack(d: NativePick | null): void {
  if (!S.P || !d) return;
  // Les pistes que nous venons d'appliquer (ou celles que le lecteur choisit seul au départ) ne sont pas un choix de l'utilisateur.
  if (!S.P.applier.done || Date.now() - S.P.autoAppliedAt < 2500) return;
  S.P.applier.markManual();
  if (d.kind === 'audio' && d.lang) remember(S.P.req.key, { audio: d.lang });
  if (d.kind === 'sub') remember(S.P.req.key, { sub: d.lang && d.lang !== 'off' ? d.lang : 'off' });
}

/** Source choisie dans le panneau natif : même bascule que le sélecteur web, à la position courante. */
export function onNativeSource(d: NativePick | null): void {
  const p = S.P;
  if (!p || !d) return;
  const v = p.views.find((x) => String(x.index) === String(d.id));
  if (!v) return;
  if (p.view && v.index === p.view.index) return;
  p.attempts = 0;
  p.tried = new Set();
  playView(v, Number(d.position) > 5 ? Number(d.position) : 0);
}

/** Listes des panneaux « Sources » et « Épisodes » du lecteur natif, tirées de la session. */
function nativeLists() {
  const p = openSession();
  const sources = toNativeSources(p.views, p.view ? p.view.index : null, (v) => sourceLine(v) + (v.status === 'cached' ? ' ⚡' : ''), (v) => originSummary(v.origins, 2));
  const episodes = p.req.type === 'tv' && p.cur.season != null
    ? toNativeEpisodes(p.seasons, p.episodes, p.cur, (sn, ep) => {
      const pr = userStore.getProgress(p.req.key, sn, ep);
      return { watched: userStore.isWatched(p.req.key, sn, ep), progress: pr && pr.duration ? pr.position / pr.duration : 0 };
    })
    : null;
  return { sources, episodes };
}

/**
 * Lecture partie dans une autre langue que celle du profil (repli de langue) : dès qu'une source dans la langue du profil arrive
 * d'un addon plus lent, on propose d'y passer à la même position (une fois par lecture). Appelé à chaque liste complétée.
 */
export function offerLangUpgrade(p: PlayerSession): void {
  if (S.P !== p || !p.engine || !p.langFallback || p.langUpgradeOffered) return;
  const lp = langPrefsOf(p);
  const orig = originalLangOf(p) || undefined;
  const bad = badSources(badKey(p));
  const ok = p.views.filter((v) => !bad.has(sourceKey(v)));
  const target = langUpgradeOf({ fallbackKey: p.langFallback, offered: p.langUpgradeOffered, current: p.view }, recommendFor(ok, null, orig, undefined, lp), sourceKey);
  if (!target) return;
  p.langUpgradeOffered = true;
  const lang = langLabel(sourceLangFor(lp, orig));
  const ui = S.ui as PlayerUI;
  ui.toast(t('Une source en {lang} vient d’arriver', { lang }), 15000, {
    label: t('Passer en {lang}', { lang }),
    run: () => {
      if (S.P !== p || !p.engine) return;
      p.attempts = 0;
      p.tried = new Set();
      playView(target, Math.max(0, p.engine.state().time || 0));
    },
  });
}

/** Sources trouvées après le démarrage : le panneau natif se complète. */
export async function pollMoreSources(p: PlayerSession): Promise<void> {
  const token = p.token;
  const seq = (p.pollSeq = (p.pollSeq || 0) + 1); // une seule boucle à la fois (la fusion de la liste mémorisée en relance une)
  let cur = p.loaded;
  for (let i = 0; cur && cur.pending && cur.pending.length && i < 8; i += 1) {
    await new Promise((r) => setTimeout(r, POLL_EVERY_MS));
    if (!S.P || S.P.token !== token || p.pollSeq !== seq) return;
    const prev = cur;
    const next = await pollSources(p.req, prev).catch(() => prev);
    if (!S.P || S.P.token !== token || p.pollSeq !== seq) return;
    if (next !== cur) {
      cur = next;
      p.views = next.views;
      p.pending = next.pending;
      p.ranked = [...next.views];
      syncNative();
      offerLangUpgrade(p);
    }
  }
}

/** Options d'ouverture du lecteur natif : titre, reprise, langues, segments de saut et épisode suivant. */
export function nativeOptions() {
  const p = openSession();
  // « Toujours dans ma langue » : les langues retenues pour la série ne s'appliquent pas.
  const mem = activeLangPrefs().useMemory === false ? {} : getMemory(p.req.key);
  const nx = nextRef();
  const info = nx && (p.episodes.get(nx.season) || []).find((e) => e.episode === nx.episode);
  return {
    title: headingFor(p)[0],
    subtitle: headingFor(p)[1],
    // Durée du fichier (sonde) : le lecteur natif la garde en repli pour sauvegarder la progression.
    durationSec: p.probeTracks.durationSec || 0,
    // Mémoire tampon réseau de libVLC, selon le réglage « Mémoire tampon » de cet appareil.
    networkCachingMs: vlcNetworkCachingMs(getBufferLevel()),
    preferredAudioLang: audioPreference()[0] || '',
    preferredSubLang: mem.sub || wantedSubLang(activeLangPrefs()) || '',
    subMode: mem.sub ? 'always' : effectiveSubMode(),
    skipSegments: toNativeSegments(p.segments),
    ...nativeLists(),
    who: whoOffered(p),
    // `note` : rappel tard le soir (LAST-1703), affiché sur la carte ; un APK ancien l'ignore.
    nextEpisode: nx ? { title: 'S' + nx.season + ':É' + nx.episode + (info && info.name ? ' « ' + info.name + ' »' : ''), still: (info && info.still) || '', note: p.lateNote || '' } : null,
  };
}

/** Pousse au lecteur natif ce qui arrive après l'ouverture (segments, épisode suivant, titre). */
export function syncNative(): void {
  const p = S.P;
  if (!p || !p.engine || p.engine.kind !== 'native') return;
  const o = nativeOptions();
  (p.engine as NativeEngine).update({ skipSegments: o.skipSegments, nextEpisode: o.nextEpisode, title: o.title, subtitle: o.subtitle, sources: o.sources, episodes: o.episodes });
}

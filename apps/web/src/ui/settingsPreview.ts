/* Aperçus en direct des Réglages : en tête de « Lecture » (ce qui est sauté dans un épisode, qualité) et de « Langues »
 * (piste audio et sous-titres), plus les résumés affichés sous chaque catégorie du menu sur téléphone.
 * HTML pur, calculé depuis les préférences du moment ; `refreshPreviews` les redessine après chaque changement. */
import { getAutoplay, getResolutionCap, getSkipPref, type ResolutionCap } from '../data/prefs';
import { getLangPrefs, LANG_CHOICES, LANG_MAIN, LANG_NONE, LANG_VO, type LangPrefs } from '../data/langPrefs';
import { capHeightOf, capLabel, screenShortSide } from '../sources/resolutionCap';
import { esc } from './util';
import { t as tr } from '../i18n';

/** Épisode d'exemple (minutes) : récap, intro, épisode, générique de fin. */
const EPISODE = { recap: 1, intro: 1.5, body: 37.5, credits: 2 };
const TOTAL = EPISODE.recap + EPISODE.intro + EPISODE.body + EPISODE.credits;

interface SkipState { intro: boolean; recap: boolean; next: boolean }

/** Minutes réellement regardées de l'épisode d'exemple selon ce qui est sauté. */
export function watchedMinutes(s: SkipState): number {
  return TOTAL - (s.recap ? EPISODE.recap : 0) - (s.intro ? EPISODE.intro : 0) - (s.next ? EPISODE.credits : 0);
}

const minutes = (m: number) => String(m).replace('.', ',');

/** Préréglage de qualité correspondant au plafond de résolution (null : plafond réglé finement). */
const QUALITY_PRESETS: ReadonlyArray<readonly [string, ResolutionCap]> = [['eco', '720p'], ['balanced', 'auto'], ['best', '2160p']];
export function qualityPresetOf(cap: ResolutionCap): string {
  return QUALITY_PRESETS.find(([, c]) => c === cap)?.[0] ?? '';
}
export function capOfPreset(preset: string): ResolutionCap | null {
  return QUALITY_PRESETS.find(([p]) => p === preset)?.[1] ?? null;
}

/** « Jusqu'en 1080p » : le plafond en vigueur, en clair. */
export function qualityLine(cap: ResolutionCap, screenPx: number | null): string {
  const h = capHeightOf(cap, screenPx);
  if (h === null) return tr('Meilleure qualité disponible');
  return cap === 'auto' ? tr('Jusqu’en {h}, selon ton écran', { h: capLabel(h) }) : tr('Jusqu’en {h}', { h: capLabel(h) });
}

const seg = (flex: number, skipped: boolean) => '<i style="flex:' + flex + '"' + (skipped ? ' class="is-skip"' : '') + '></i>';

/** Aperçu de « Lecture » : frise de l'épisode (parties sautées estompées), durée regardée, qualité. */
export function playbackPreviewHTML(): string {
  const s: SkipState = { intro: getSkipPref('intro'), recap: getSkipPref('recap'), next: getSkipPref('nextEpisode') };
  const parts = [s.recap ? tr('récap passé') : '', s.intro ? tr('intro passée') : '', s.next ? tr('générique de fin coupé') : ''].filter(Boolean);
  return '<div class="set-preview" data-set-preview="playback" role="status">' +
    '<div class="set-pv-bar" aria-hidden="true">' + seg(EPISODE.recap * 4, s.recap) + seg(EPISODE.intro * 4, s.intro) + seg(EPISODE.body * 4, false) + seg(EPISODE.credits * 4, s.next) + '</div>' +
    '<p class="set-pv-t"><span>' + esc(tr('Sur un épisode de {total} min, tu regardes {m} min', { total: minutes(TOTAL), m: minutes(watchedMinutes(s)) })) +
    (parts.length ? ' <span class="set-pv-d">· ' + esc(parts.join(', ')) + '</span>' : '') + '</span>' +
    '<strong>' + esc(qualityLine(getResolutionCap(), screenShortSide())) + '</strong></p></div>';
}

const LANG_NAMES = new Map(LANG_CHOICES);
const langName = (code: string, lp: LangPrefs): string => {
  if (code === LANG_VO) return tr('Version originale');
  if (code === LANG_MAIN) return langName(lp.audio, lp);
  return LANG_NAMES.get(code) ?? code;
};

/** Résumé de l'audio : « Français, sinon Version originale ». */
export function audioSummary(lp: LangPrefs): string {
  const main = langName(lp.audio, lp);
  return lp.audio2 === LANG_NONE || lp.audio2 === lp.audio ? main : tr('{main}, sinon {second}', { main, second: langName(lp.audio2, lp) });
}

/** Aperçu de « Langues » : une image avec la piste audio en haut et le sous-titre tel qu'il sera affiché. */
export function langPreviewHTML(): string {
  const lp = getLangPrefs();
  const sub = lp.subsOn ? tr('Sous-titres : {lang}, quand l’audio est dans une autre langue', { lang: langName(lp.subs, lp) }) : '';
  return '<div class="set-preview set-pv-frame" data-set-preview="audio" role="status">' +
    '<span class="set-pv-badge">' + esc(tr('Audio : {langs}', { langs: audioSummary(lp) })) + '</span>' +
    (sub ? '<span class="set-pv-sub">' + esc(sub) + '</span>' : '<span class="set-pv-nosub">' + esc(tr('Sans sous-titres')) + '</span>') + '</div>';
}

const PREVIEWS: Record<string, () => string> = { playback: playbackPreviewHTML, audio: langPreviewHTML };

/** Redessine les aperçus présents sous `root` (après un changement de réglage). */
export function refreshPreviews(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-set-preview]').forEach((el) => {
    const html = PREVIEWS[el.dataset.setPreview ?? ''];
    // eslint-disable-next-line laststream/no-html-sink -- aperçu construit ici, chaque texte passe par esc()
    if (html) el.outerHTML = html();
  });
}

/** Résumés du menu (téléphone) qui reflètent les valeurs du moment. */
export function navSubs(): Record<string, string> {
  const intro = getSkipPref('intro');
  const next = getSkipPref('nextEpisode');
  const skips = intro && next ? tr('Passe l’intro, enchaîne les épisodes') : intro ? tr('Passe l’intro') : next ? tr('Enchaîne les épisodes') : '';
  const playback = skips || (getAutoplay() ? tr('Démarre avec la meilleure source') : '');
  return { ...(playback ? { playback } : {}), audio: audioSummary(getLangPrefs()) };
}

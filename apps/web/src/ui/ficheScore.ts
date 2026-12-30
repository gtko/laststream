import '../styles/ficheScore.css';
import { getLocale, t } from '../i18n';
import type { ScoreSummary } from '../data/ratingSummary';
import type { vibe as vibeApi } from '../data/lt';

type Esc = (s: unknown) => string;
type Vibe = typeof vibeApi;
type ScoreTitle = { id?: number | string | null; type?: string };
interface ScoreInput { m: ScoreTitle; summary: ScoreSummary; score: string; detail: string; alive: () => boolean; vibe: Vibe; esc: Esc }

const SOURCE_NAMES: Record<string, string> = {
  imdb: 'IMDb', rottentomatoes: 'Rotten Tomatoes', rottentomatoes_audience: t('Rotten Tomatoes, public'), metacritic: 'Metacritic',
  letterboxd: 'Letterboxd', tmdb: 'TMDB', trakt: 'Trakt',
};

function scoreBlock(s: ScoreSummary, score: string, detail: string, esc: Esc) {
  const title = t('Note d’ensemble sur 10, moyenne de : {names}', { names: s.keys.map((k) => SOURCE_NAMES[k] || k).join(', ') });
  return '<div class="score-sum tone-' + s.tone + '" title="' + esc(title) + '">' +
    '<span class="ss-ring" aria-hidden="true" style="--p:' + Math.round(s.score * 10) + '"><strong>' + score + '</strong></span>' +
    '<span class="ss-text"><span class="ss-label">' + esc(s.label) + '<span class="sr-only"> : ' + esc(t('{score} sur 10', { score: score })) + '</span></span>' +
    '<span class="ss-vibe" data-vibe hidden></span>' +
    '<span class="ss-src">' + esc(s.sources > 1 ? t('d’après {n} notes', { n: s.sources }) : t('d’après 1 note')) + '</span></span>' +
    (detail ? '<button type="button" class="link-btn ss-more" data-rates-more aria-expanded="false">' + esc(t('Détail')) + '</button>' : '') +
    '</div>' +
    (detail ? '<ul class="rates ss-detail" aria-label="' + esc(t('Détail des notes')) + '" hidden>' + detail + '</ul>' : '');
}

export function renderScore(host: Element, { m, summary, score, detail, alive, vibe, esc }: ScoreInput) {
  const slot = host as HTMLElement;
  // eslint-disable-next-line laststream/no-html-sink
  slot.innerHTML = scoreBlock(summary, score, detail, esc);
  slot.hidden = false;
  const more = slot.querySelector('[data-rates-more]');
  const list = slot.querySelector<HTMLElement>('.ss-detail');
  if (more && list) {
    more.addEventListener('click', () => {
      list.hidden = !list.hidden;
      more.setAttribute('aria-expanded', String(!list.hidden));
    });
  }
  void fillVibe(slot, m, alive, vibe);
}

const vibeCache = new Map<string, string[]>();

function vibeLanguage() {
  const code = getLocale();
  if (/^[a-z]{2}(-[A-Z]{2})?$/.test(code)) return code;
  return /^[a-z]{2}/.test(code) ? code.slice(0, 2) : 'en';
}

async function fillVibe(slot: HTMLElement, m: ScoreTitle, alive: () => boolean, vibe: Vibe) {
  const box = slot.querySelector<HTMLElement>('[data-vibe]');
  if (!box || !m.id || (m.type !== 'movie' && m.type !== 'tv')) return;
  const lang = vibeLanguage();
  const key = m.type + ':' + m.id + ':' + lang;
  let words = vibeCache.get(key);
  if (!words) {
    try {
      words = (await vibe(m.type, m.id, lang)).words as string[] | undefined;
      if (Array.isArray(words) && words.length) vibeCache.set(key, words);
    } catch (_) { return; }
  }
  if (!alive() || !Array.isArray(words) || !words.length) return;
  box.textContent = words.join(', ');
  box.hidden = false;
}

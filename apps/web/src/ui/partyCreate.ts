/* « Proposer une watch party » (Social v3, ODY-173) : fenêtre de création quand aucun titre n'est en lecture. On cherche un film ou
 * une série (TMDB), on règle saison / épisode d'une série et la visibilité, puis le salon d'attente est créé et l'ami de la
 * conversation (ou les amis cochés dans un partage) est invité. La watch party synchronise des comptes : chacun lit avec sa propre source. */
// Fenêtres de conversation : styles chargés avec elles (hors démarrage).
import '../styles/convwin.css';
import '../styles/convwin.css';
import { isKidProfile } from '../data/auth';
import { tmdb } from '../data/lt';
import { partyVisibilityChoices } from '../party/bridge';
import type { PartyVisibility } from '../data/socialApi';
import { safeTmdbImage } from './safeImg';
import { sortedFriends } from './partyfriends';
import { h } from './socialConvDom';
import { openDialog } from './socialConvDialog';
import { nameOf } from './socialFmt';
import { t as tr } from '../i18n';

const SEARCH_MIN = 2;
const SEARCH_MAX = 8;
const SEARCH_DELAY_MS = 250;

/** Film ou série proposé dans la recherche. */
export interface TitleRow { type: 'movie' | 'tv'; id: number; name: string; year: string; poster: string | null }
type SeasonChoice = { n: number; episodes: number };
type RawTitle = { media_type?: string; id?: unknown; title?: string; name?: string; release_date?: string; first_air_date?: string; poster_path?: string };
type RawSeason = { season_number?: unknown; episode_count?: unknown };
type CreateLobby = (...args: [req: ReturnType<typeof requestOfPick>, poster: string | null, visibility: PartyVisibility, from: HTMLElement | null, invite: string[]]) => unknown;

/** Résultats TMDB (search/multi) -> films et séries affichables : { type: 'movie'|'tv', id, name, year, poster }. */
export function titleRows(results: unknown): TitleRow[] {
  const rows: RawTitle[] = Array.isArray(results) ? results : [];
  return rows
    .filter((r) => r && (r.media_type === 'movie' || r.media_type === 'tv') && Number.isInteger(r.id) && (r.title || r.name))
    .slice(0, SEARCH_MAX)
    .map((r) => ({
      type: r.media_type as TitleRow['type'], id: r.id as number, name: String(r.title || r.name),
      year: String(r.release_date || r.first_air_date || '').slice(0, 4), poster: r.poster_path || null,
    }));
}

/** Saisons réelles d'une série (hors épisodes spéciaux, saison 0) : [{ n, episodes }] ; vide si la fiche n'en donne pas. */
export function seasonChoices(details: { seasons?: unknown } | null | undefined): SeasonChoice[] {
  const list: RawSeason[] = details && Array.isArray(details.seasons) ? details.seasons : [];
  return list
    .filter((s) => s && Number.isInteger(s.season_number) && (s.season_number as number) >= 1)
    .map((s) => ({ n: s.season_number as number, episodes: Number.isInteger(s.episode_count) && (s.episode_count as number) > 0 ? (s.episode_count as number) : 1 }))
    .sort((a, b) => a.n - b.n);
}

/** Cible de lecture attendue par `createLobbyFor` ; une série démarre à la saison et à l'épisode choisis (1 et 1 par défaut). */
export function requestOfPick(pick: Pick<TitleRow, 'type' | 'id' | 'name'>, season = 1, episode = 1) {
  const tv = pick.type === 'tv';
  return { type: pick.type, id: String(pick.id), name: pick.name, season: tv ? season : null, episode: tv ? episode : null, key: pick.type + ':' + pick.id };
}

/** Phrase sous le choix : qui sera invité. */
export function inviteNote(names: readonly string[]): string {
  if (!names.length) return tr('Aucun ami invité : tu pourras partager le lien depuis le salon.');
  if (names.length === 1) return tr('{v} sera invité(e) dans le salon d’attente.', { v: names[0] });
  return tr('{length} amis seront invités dans le salon d’attente.', { length: names.length });
}

let current: { box: HTMLElement; pids: Set<string>; paintNote: () => void } | null = null;

function friendName(pid: string) {
  const f = sortedFriends().find((x) => x.pid === pid);
  return f ? nameOf(f) : tr('Ton ami');
}

function numberOptions(select: HTMLElement, count: number, label: string, value: number) {
  select.textContent = '';
  for (let i = 1; i <= count; i++) {
    const o = h('option', null, label + ' ' + i, { value: i });
    if (i === value) o.selected = true;
    select.append(o);
  }
}

/**
 * Ouvre la fenêtre pour inviter `pid`. Déjà ouverte (partage à plusieurs amis) : l'ami est ajouté à la liste des invités.
 * `create(req, poster, visibility, from, invite)` : `createLobbyFor` du salon d'attente.
 */
export function openPartyCreate(pid: string, create: CreateLobby): void {
  if (current && current.box.isConnected) {
    current.pids.add(pid);
    current.paintNote();
    return;
  }
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const pids = new Set([pid]);
  const st: { pick: TitleRow | null; seasons: SeasonChoice[]; season: number; episode: number; visibility: PartyVisibility; seq: number; timer: ReturnType<typeof setTimeout> | undefined } =
    { pick: null, seasons: [], season: 1, episode: 1, visibility: 'private', seq: 0, timer: undefined };
  let paintNote = () => {};
  const dlg = openDialog({
    title: tr('Proposer une watch party'), confirmLabel: tr('Ouvrir le salon d’attente'), opener,
    build(body, ctl) {
      const intro = h('p', 'cvd-hint', tr('Choisis un film ou une série. Chacun lit avec sa propre source : seuls les amis Laststream sont invités.'));
      const search = h('div', 'wpc-search');
      const input = h('input', 'cvd-input', null, { type: 'search', placeholder: tr('Chercher un film ou une série…'), autocomplete: 'off', 'aria-label': tr('Chercher un film ou une série') });
      const status = h('p', 'cvd-hint wpc-status', '', { role: 'status' });
      const results = h('ul', 'wpc-res', null, { 'aria-label': tr('Résultats') });
      search.append(input, status, results);

      const chosen = h('div', 'wpc-chosen');
      const card = h('div', 'wpc-card');
      const poster = h('span', 'wpc-poster');
      const cardText = h('span', 'wpc-card-t');
      const change = h('button', 'cvm-btn wpc-change', tr('Changer'), { type: 'button' });
      card.append(poster, cardText, change);
      const epRow = h('div', 'wpc-eps');
      const seasonSel = h('select', 'cvd-input', null, { 'aria-label': tr('Saison') });
      const episodeSel = h('select', 'cvd-input', null, { 'aria-label': tr('Épisode') });
      epRow.append(seasonSel, episodeSel);
      const vis = h('div', 'wpc-vis', null, { role: 'radiogroup', 'aria-label': tr('Qui peut rejoindre') });
      const choices = partyVisibilityChoices(isKidProfile());
      for (const [value, label, hint] of [['private', tr('Privé'), tr('Amis invités')], ['public', tr('Public'), tr('Listé dans « Watch parties »')]] as [PartyVisibility, string, string][]) {
        if (!choices.includes(value)) continue;
        const l = h('label', 'wpc-vis-o');
        const r = h('input', null, null, { type: 'radio', name: 'wpc-vis', value });
        if (value === 'private') r.checked = true;
        r.addEventListener('change', () => { st.visibility = value; });
        const t = h('span');
        t.append(h('b', null, label), h('i', null, hint));
        l.append(r, t);
        vis.append(l);
      }
      const note = h('p', 'cvd-hint');
      chosen.append(card, epRow, vis);
      // Un seul des deux blocs est dans le DOM à la fois : le piège de focus d'openDialog ne voit pas un bloc masqué.
      const slot = h('div', 'wpc-slot');
      slot.append(search);
      body.append(intro, slot, note);

      paintNote = () => { note.textContent = inviteNote([...pids].map(friendName)); };
      paintNote();

      const showSearch = () => {
        st.pick = null;
        st.seq++;
        slot.replaceChildren(search);
        ctl.setValid(false);
        input.focus();
      };
      const choose = (row: TitleRow) => {
        clearTimeout(st.timer);
        st.pick = row;
        st.seasons = [];
        st.season = 1;
        st.episode = 1;
        slot.replaceChildren(chosen);
        const src = safeTmdbImage(row.poster, 'w92');
        poster.textContent = '';
        if (src) { const im = h('img', null, null, { alt: '', loading: 'lazy' }); im.src = src; poster.append(im); }
        cardText.textContent = '';
        cardText.append(h('b', null, row.name), h('span', 'cvd-hint', (row.type === 'tv' ? tr('Série') : tr('Film')) + (row.year ? ' · ' + row.year : '')));
        epRow.hidden = row.type !== 'tv';
        ctl.setValid(true);
        if (row.type !== 'tv') { change.focus(); return; }
        numberOptions(seasonSel, 1, tr('Saison'), 1);
        numberOptions(episodeSel, 1, tr('Épisode'), 1);
        const my = ++st.seq;
        tmdb('tv/' + row.id).then((d) => {
          if (my !== st.seq || st.pick !== row) return;
          st.seasons = seasonChoices(d);
          if (!st.seasons.length) return;
          seasonSel.textContent = '';
          for (const s of st.seasons) seasonSel.append(h('option', null, tr('Saison {n}', { n: s.n }), { value: s.n }));
          const first = st.seasons[0] as SeasonChoice;
          st.season = first.n;
          numberOptions(episodeSel, first.episodes, tr('Épisode'), 1);
        }, () => { /* sans détail : saison 1, épisode 1 */ });
        change.focus();
      };
      change.addEventListener('click', showSearch);
      seasonSel.addEventListener('change', () => {
        st.season = Number(seasonSel.value) || 1;
        st.episode = 1;
        const s = st.seasons.find((x) => x.n === st.season);
        numberOptions(episodeSel, s ? s.episodes : 1, tr('Épisode'), 1);
      });
      episodeSel.addEventListener('change', () => { st.episode = Number(episodeSel.value) || 1; });

      async function run() {
        const q = input.value.trim();
        const my = ++st.seq;
        results.textContent = '';
        if (q.length < SEARCH_MIN) { status.textContent = q ? tr('Tape au moins deux lettres.') : ''; return; }
        status.textContent = tr('Recherche…');
        let rows;
        try {
          const out = await tmdb('search/multi', { query: q, include_adult: 'false' });
          rows = titleRows(out && out.results);
        } catch {
          if (my === st.seq) status.textContent = tr('Recherche indisponible pour le moment.');
          return;
        }
        if (my !== st.seq) return;
        status.textContent = rows.length ? '' : tr('Aucun résultat.');
        for (const row of rows) {
          const li = h('li');
          const b = h('button', 'wpc-r', null, { type: 'button' });
          const p = h('span', 'wpc-poster');
          const src = safeTmdbImage(row.poster, 'w92');
          if (src) { const im = h('img', null, null, { alt: '', loading: 'lazy' }); im.src = src; p.append(im); }
          const t = h('span', 'wpc-card-t');
          t.append(h('b', null, row.name), h('span', 'cvd-hint', (row.type === 'tv' ? tr('Série') : tr('Film')) + (row.year ? ' · ' + row.year : '')));
          b.append(p, t);
          b.addEventListener('click', () => choose(row));
          li.append(b);
          results.append(li);
        }
      }
      input.addEventListener('input', () => { clearTimeout(st.timer); st.timer = setTimeout(() => { void run(); }, SEARCH_DELAY_MS); });
      input.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        clearTimeout(st.timer);
        void run().then(() => { const f = results.querySelector('button'); if (f) f.focus(); });
      });
    },
    onConfirm: async () => {
      if (!st.pick) throw new Error(tr('Choisis d’abord un film ou une série.'));
      clearTimeout(st.timer);
      const req = requestOfPick(st.pick, st.season, st.episode);
      const visibility = st.visibility === 'public' && !isKidProfile() ? 'public' : 'private';
      current = null;
      void create(req, st.pick.poster, visibility, opener, [...pids]);
    },
  });
  current = { box: dlg.el, pids, paintNote: () => paintNote() };
}

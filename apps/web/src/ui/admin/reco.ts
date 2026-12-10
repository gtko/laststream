/* Espace Pilotage › Recommandations : suivi de l'algorithme de recommandation (calcul sur le serveur, un goût par profil).
 * Volumes de signaux par jour, entonnoir affichage → fiche → lecture → fin, exploration contre exploitation, endroits et
 * appareils, traits les plus aimés et rejetés, profils (goût et derniers signaux de chacun) et flux des derniers signaux. */
import '../../styles/admin-reco.css';
import * as api from '../../data/adminApi';
import { fmtAgo, fmtInt, fmtPct } from '../../data/adminModel';
import { dailySeries, featureLabel, KIND_LABEL, lastDays, recoRates, sortedCounts } from '../../data/recoAdmin';
import { lineChart } from '../admin-charts';
import { GENRE_FR } from '../constants';
import { esc } from '../util';
import { admCard, badge, empty, kpi, loaded, sectionHead, table } from './common';
import { loadInto } from './view-state';
import { t as tr } from '../../i18n';
import type { RecoEventRow, RecoFeature, RecoOverview, RecoProfileDetail, RecoProfileRow } from '../../data/adminApi';

type Slot<T> = { status: string; error?: unknown; value?: T | null } | undefined;
/** Données de la section. */
interface RecoData { overview: RecoOverview; profiles: RecoProfileRow[]; events: RecoEventRow[] }
/** État de la console lu par cette section. */
interface RecoState { reco?: Slot<RecoData>; recoProfile?: Slot<RecoProfileDetail>; recoSel?: string }
/** Contexte de section de la console. */
interface RecoCtx { S: RecoState; paint(): void; isCurrent(): boolean }

const DAYS = 14;
const label = (key: string) => featureLabel(key, GENRE_FR);
const kindLabel = (kind: string) => KIND_LABEL[kind] || kind;

/** Puces des traits (aimés ou rejetés), poids en infobulle. */
export function featureChips(list: readonly RecoFeature[], tone: 'ok' | 'warn'): string {
  if (!list.length) return empty(tr('Rien pour le moment.'));
  return '<ul class="adm-reco-chips">' + list.map((f) =>
    '<li class="adm-reco-chip is-' + tone + '" title="' + esc(f.key + ' · ' + f.weight.toFixed(2)) + '">' + esc(label(f.key)) + '</li>').join('') + '</ul>';
}

/** Lien vers la fiche d'un titre (`movie:550` → #/movie/550). */
const titleLink = (item: string) => {
  const [type, id] = item.split(':');
  return '<a href="#/' + esc(type) + '/' + esc(id) + '" data-go>' + esc(item) + '</a>';
};

function kpisHTML(o: RecoOverview): string {
  const r = recoRates(o);
  const week = Object.values(o.kinds7d).reduce((s, n) => s + n, 0);
  return '<ul class="adm-kpis adm-kpis-dash" aria-label="' + tr('Indicateurs') + '">' +
    kpi(tr('Signaux sur 7 jours'), fmtInt(week), tr('{n} au total', { n: fmtInt(o.total) })) +
    kpi(tr('Profils avec un goût'), fmtInt(o.profiles.withTaste), tr('{n} actifs sur 7 jours', { n: fmtInt(o.profiles.active7d) })) +
    kpi(tr('Signaux par profil'), fmtInt(o.profiles.avgSignals), tr('confiance pleine à 30')) +
    kpi(tr('Fiche ouverte par affiche'), fmtPct(r.openRate), tr('Lecture par affiche : {p}', { p: fmtPct(r.playRate) })) +
    kpi(tr('Lectures finies'), fmtPct(r.finishRate), tr('Abandons avant 15 % : {p}', { p: fmtPct(r.abandonRate) })) +
    kpi(tr('« Ne plus proposer » par affiche'), fmtPct(r.hideRate, 2)) +
    kpi(tr('Exploration'), fmtPct(r.explorePlay), tr('lecture par affiche ; reste : {p}', { p: fmtPct(r.exploitPlay) })) +
    '</ul>';
}

function chartHTML(o: RecoOverview): string {
  const days = lastDays(new Date().toISOString().slice(0, 10), DAYS);
  const series = [
    { name: tr('Affiches vues'), values: dailySeries(o.byDay, days, ['impression']), cls: 'adm-s1', area: true },
    { name: tr('Fiches ouvertes'), values: dailySeries(o.byDay, days, ['open', 'search']), cls: 'adm-s2' },
    { name: tr('Lectures'), values: dailySeries(o.byDay, days, ['play', 'rewatch']), cls: 'adm-s3' },
    { name: tr('Finis'), values: dailySeries(o.byDay, days, ['finish']), cls: 'adm-s4' },
  ];
  return admCard(tr('Signaux par jour · 14 jours'), lineChart({
    series, labels: days.map((d) => d.slice(5)), yFmt: (v) => fmtInt(v), description: tr('Affiches vues, fiches ouvertes, lectures et titres finis par jour'),
  }));
}

function countsTable(caption: string, head: string, counts: Readonly<Record<string, number>>, name: (k: string) => string): string {
  const rows = sortedCounts(counts).map(([k, n]) => ({ cells: [esc(name(k)), fmtInt(n)] }));
  return rows.length ? table(caption, [head, { label: tr('Signaux'), num: true }], rows) : empty(tr('Aucun signal sur 7 jours.'));
}

function overviewHTML(o: RecoOverview): string {
  return kpisHTML(o) + chartHTML(o) +
    '<div class="adm-grid2">' +
    admCard(tr('Signaux par type · 7 jours'), countsTable(tr('Signaux par type'), tr('Signal'), o.kinds7d, kindLabel)) +
    admCard(tr('Où et sur quel appareil · 7 jours'),
      countsTable(tr('Signaux par endroit'), tr('Endroit'), o.bySurface, (k) => k) + countsTable(tr('Signaux par appareil'), tr('Appareil'), o.byDevice, (k) => k)) +
    '</div>' +
    admCard(tr('Ce que les profils aiment'), featureChips(o.topLiked.slice(0, 24), 'ok') +
      '<h4 class="adm-reco-sub">' + tr('Ce qu’ils rejettent') + '</h4>' + featureChips(o.topDisliked.slice(0, 12), 'warn'),
    { desc: tr('Somme des goûts de tous les profils, chacun compte autant.') });
}

function eventsTable(caption: string, events: readonly RecoEventRow[], withProfile: boolean): string {
  if (!events.length) return empty(tr('Aucun signal pour le moment.'));
  const heads = [tr('Quand'), ...(withProfile ? [tr('Profil')] : []), tr('Signal'), tr('Titre'), tr('Endroit'), tr('Appareil'), tr('Valeur')];
  return table(caption, heads, events.map((e) => ({
    cells: [esc(fmtAgo(e.at)), ...(withProfile ? [esc(e.profile)] : []), esc(kindLabel(e.kind)) + (e.explore ? ' ' + badge(tr('exploration')) : ''),
      titleLink(e.item), esc(e.surface || '—'), esc(e.device || '—'), e.value === null ? '—' : esc(String(Math.round(e.value * 100) / 100))],
  })));
}

function profilesHTML(profiles: readonly RecoProfileRow[], sel: string | undefined): string {
  if (!profiles.length) return empty(tr('Aucun profil n’a encore de goût : il se forme dès les premières lectures.'));
  return table(tr('Profils'), [tr('Profil'), tr('Compte'), { label: tr('Signaux'), num: true }, { label: tr('7 jours'), num: true }, tr('Mis à jour'), ''],
    profiles.map((p) => ({
      attrs: p.profileId === sel ? 'aria-current="true"' : '',
      cells: [esc(p.name) + (p.isKid ? ' ' + badge(tr('Enfant')) : ''), esc(p.account), fmtInt(p.signals), fmtInt(p.events7d), esc(fmtAgo(p.updatedAt)),
        '<button type="button" class="btn btn-ghost btn-sm" data-adm-reco-profile="' + esc(p.profileId) + '">' + tr('Voir son goût') + '</button>'],
    })));
}

function profileDetailHTML(S: RecoState, profiles: readonly RecoProfileRow[]): string {
  if (!S.recoSel) return '';
  const who = profiles.find((p) => p.profileId === S.recoSel);
  return admCard(tr('Goût de {name}', { name: who ? who.name : '' }), loaded(S.recoProfile, (d: RecoProfileDetail) =>
    '<h4 class="adm-reco-sub">' + tr('Aime') + '</h4>' + featureChips(d.liked, 'ok') +
    '<h4 class="adm-reco-sub">' + tr('Rejette') + '</h4>' + featureChips(d.disliked, 'warn') +
    '<h4 class="adm-reco-sub">' + tr('Derniers signaux') + '</h4>' + eventsTable(tr('Derniers signaux du profil'), d.events, false)),
  { desc: tr('{n} signaux', { n: fmtInt(who ? who.signals : 0) }) });
}

export function recoHTML(S: RecoState): string {
  const reload = '<button type="button" class="btn btn-ghost btn-sm" data-adm-reco-reload>' + tr('Actualiser') + '</button>';
  return sectionHead(tr('Recommandations'), tr('Ce que l’algorithme récolte et apprend. Le calcul se fait sur le serveur, avec un goût par profil.'), reload) +
    loaded(S.reco, (d: RecoData) => overviewHTML(d.overview) +
      admCard(tr('Profils'), profilesHTML(d.profiles, S.recoSel)) + profileDetailHTML(S, d.profiles) +
      admCard(tr('Derniers signaux'), eventsTable(tr('Derniers signaux'), d.events, true)));
}

const asLoadCtx = (ctx: RecoCtx) => ctx as unknown as Parameters<typeof loadInto>[0];

/** Charge le tableau de bord, les profils et les derniers signaux. */
export function loadReco(ctx: RecoCtx, quiet: boolean) {
  return loadInto(asLoadCtx(ctx), 'reco', async () => {
    const [overview, profiles, events] = await Promise.all([api.getRecoOverview(), api.listRecoProfiles(), api.listRecoEvents()]);
    return { overview, profiles: profiles.profiles, events: events.events };
  }, quiet);
}

/** Ouvre le goût d'un profil (re-clic : referme). */
function selectProfile(ctx: RecoCtx, profileId: string) {
  if (ctx.S.recoSel === profileId) {
    ctx.S.recoSel = undefined;
    ctx.paint();
    return Promise.resolve();
  }
  ctx.S.recoSel = profileId;
  return loadInto(asLoadCtx(ctx), 'recoProfile', () => api.getRecoProfile(profileId));
}

export function bindReco(root: Element, ctx: RecoCtx) {
  root.querySelector('[data-adm-reco-reload]')?.addEventListener('click', () => { void loadReco(ctx, true); });
  root.querySelectorAll<HTMLElement>('[data-adm-reco-profile]').forEach((b) =>
    b.addEventListener('click', () => { void selectProfile(ctx, b.dataset.admRecoProfile as string); }));
}

export const recoSections = [
  { id: 'reco', group: 'pilotage', label: tr('Recommandations'), icon: 'online', render: recoHTML, bind: bindReco, load: loadReco },
];

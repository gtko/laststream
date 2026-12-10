/* Espace Plateforme : sources et addons (santé et test des fournisseurs amont, addons amont), performance (1 h, 24 h, 7 j),
 * caches et stockage (purge, KV, R2, base du Durable Object), tâches planifiées (cron TV, purges avec progression).
 * Les données passent par `loadInto` (view-state.js) ; l'état des tests de fournisseurs vit dans `ctx.S.providerTests`. */
import * as api from '../../data/adminApi';
import { fmtAgo, fmtDateTime, fmtInt, fmtMs, fmtPct, groupRows, purgeList, purgeView, serviceStatusLabel, STATUS_KEYS, summarize, toMs, upstreamRows } from '../../data/adminModel';
import { UserApiError } from '../../data/userApi';
import '../../styles/admin-platform.css';
import { lineChart, simpleBar, stackedBar } from '../admin-charts';
import { confirmDialog } from '../admin-dialog';
import { esc } from '../util';
import { admCard, adminErr, attempt, badge, empty, kpi, loaded, sectionHead, table } from './common';
import { loadInto } from './view-state';
import { t as tr, intlLocale } from '../../i18n';
import type { CacheRow, Metrics, ProviderStatus, ProviderTestResult, PurgeJob, Range, StorageReport, TasksReport } from '../../data/adminApi';

/** Donnée d'une section : état de chargement, valeur, erreur. */
type Slot<T> = { status: string; value: T | null; error: string };
/** Test d'un fournisseur : file, en cours, ignoré, erreur ou résultat. */
interface TestRow { state: string; error?: string; result?: Partial<ProviderTestResult> }
/** Tests de fournisseurs de la session : une ligne par fournisseur, message de série. */
interface ProviderTests { rows: Record<string, TestRow>; note: string }
type PurgeRow = TasksReport['purges'][number];
/** État de la console lu par ces sections (les données n'existent qu'une fois la section chargée). */
interface PlatformState {
  range: Range; updatedAt?: number | string | null;
  perf?: Slot<Metrics>; srcPerf?: Slot<Metrics>;
  providers?: Slot<{ providers: ProviderStatus[] }>;
  providerTests?: ProviderTests;
  caches?: Slot<{ caches: CacheRow[] }>;
  storage?: Slot<StorageReport>;
  purges: Record<string, PurgeJob>;
  tasks?: Slot<TasksReport>;
  tv?: Slot<{ lastCron: unknown }>;
}
/** Vue lue par le rendu : la console n'a ces réglages qu'une fois la section ouverte. */
type PlatformView = Omit<PlatformState, 'range' | 'purges'> & { range?: string } & Partial<Pick<PlatformState, 'purges'>>;
/** Contexte minimal pour charger une donnée et redessiner. */
interface LoadCtx { S: PlatformState; isCurrent(): boolean; paint(): void }
/** Contexte de section de la console (shell admin.js). */
interface PlatformCtx extends LoadCtx {
  refresh(quiet: boolean): void; alive(): boolean; toast(msg: string): void;
  fetch(key: string, fn: () => Promise<unknown>, quiet: boolean): unknown;
}
/** loadInto attend un état fait uniquement de données chargées : la console y range aussi des réglages de vue. */
const loadSlot = (ctx: LoadCtx, key: string, fn: () => unknown, quiet: boolean) => loadInto(ctx as unknown as Parameters<typeof loadInto>[0], key, fn, quiet);

// ---------- Performance ----------
const RANGES: ReadonlyArray<readonly [string, string, string]> = [['1h', '1 h', tr('1 heure')], ['24h', '24 h', tr('24 heures')], ['7d', '7 j', tr('7 jours')]];
const rangeLabel = (r: string) => (RANGES.find((x) => x[0] === r) || ['', '', r])[2];

function timeLabels(series: Metrics['series'], range: string) {
  return series.map((s) => {
    const d = new Date(toMs(s.t));
    return range === '7d' ? d.toLocaleDateString(intlLocale(), { day: '2-digit', month: '2-digit' }) : d.toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' });
  });
}

const PROVIDER_LABEL = new Map([['tmdb', 'TMDB'], ['tvdb', 'TVDB'], ['openrouter', 'OpenRouter'], ['cinemeta', tr('Cinemeta')], ['mdblist', 'MDBList'], ['fanart', 'Fanart.tv']]);

/** Totaux 30 jours par fournisseur (`providers.totals`) ; carte absente si le serveur ne publie pas `providers`. */
function providersCard(m: Metrics) {
  if (!m.providers) return '';
  const rows = m.providers.totals || [];
  return admCard(tr('Appels par fournisseur'), rows.length ? table(tr('Appels par fournisseur'), [tr('Fournisseur'), { label: tr('Appels'), num: true }, { label: tr('Mémoire'), num: true }, { label: 'KV', num: true }, { label: tr('Périmé'), num: true }, { label: tr('Jointes'), num: true }, { label: tr('Fiches R2'), num: true }, { label: '304', num: true }, { label: tr('Taux de hit'), num: true }],
    rows.map((p) => ({ cells: [esc(PROVIDER_LABEL.get(p.provider) ?? p.provider), esc(fmtInt(p.calls)), esc(fmtInt(p.l1Hits)), esc(fmtInt(p.l2Hits)), esc(fmtInt(p.stale)), esc(fmtInt(p.coalesced)), esc(fmtInt(p.r2Hits)), esc(fmtInt(p.notModified)), esc(fmtPct(p.hitRate, 1))] }))) : empty(tr('Aucun appel fournisseur sur les 30 derniers jours.')),
  { desc: tr('30 derniers jours (UTC), indépendants de la période choisie. Taux de hit : lectures servies sans appel sortant.') });
}

function upstreamsCard(m: Metrics) {
  const rows = upstreamRows(m);
  return admCard(tr('Santé des addons amont'), rows.length ? table(tr('Addons amont'), [tr('Hôte'), { label: tr('Appels'), num: true }, { label: tr('Échecs'), num: true }, { label: tr('Timeouts'), num: true }, { label: tr('Latence moy.'), num: true }],
    rows.map((u) => ({ cells: [esc(u.host), fmtInt(u.calls), fmtInt(u.failures) + (u.failures ? ' <span class="adm-dim">(' + fmtPct(u.failureRate, 0) + ')</span>' : ''), fmtInt(u.timeouts), fmtMs(u.avgMs)] }))) : empty(tr('Aucun appel amont sur cette période.')),
  { desc: tr('Un hôte par addon, sans chemin ni jeton.') });
}

function errorsCard(m: Metrics) {
  const errs = m.errors || [];
  return admCard(tr('Dernières erreurs 5xx'), errs.length ? table(tr('Dernières erreurs'), [tr('Quand'), tr('Route'), { label: tr('Statut'), num: true }, tr('Message')],
    errs.slice(0, 50).map((e) => ({ cells: [esc(fmtDateTime(e.at)), '<code>' + esc(e.route) + '</code>', esc(e.status), esc(e.message)] }))) : empty(tr('Aucune erreur 5xx récente.')), { desc: tr('100 dernières au plus ; messages épurés par le serveur.') + ' ' + tr('« Service tiers » : panne d’un service extérieur (TMDB, OpenRouter…), pas de notre serveur ; non comptée dans le taux d’erreurs 5xx.') });
}

export function performanceHTML(S: PlatformView) {
  const picker = '<div class="adm-seg" role="group" aria-label="' + tr('Période') + '" data-nav>' + RANGES.map(([v, short]) =>
    '<button type="button" class="adm-seg-b" data-adm-range="' + v + '" data-adm-focus="range:' + v + '" aria-pressed="' + (S.range === v) + '">' + short + '</button>').join('') + '</div>';
  const upd = '<p class="adm-live" role="status">' + (S.updatedAt ? tr('Mis à jour à {v} · actualisation automatique toutes les 30 s (en pause si l’onglet est masqué).', { v: new Date(S.updatedAt).toLocaleTimeString(intlLocale()) }) : '') + '</p>';
  return sectionHead(tr('Performance'), tr('Trafic, erreurs et latences du serveur.'), '<button type="button" class="btn btn-ghost btn-sm" data-adm-reload>' + tr('Actualiser') + '</button>') +
    '<div class="adm-perf-bar">' + picker + upd + '</div>' +
    loaded(S.perf, (m: Metrics) => {
      const s = summarize(m);
      const series = m.series || [];
      const labels = timeLabels(series, m.range);
      const rows = groupRows(m);
      const maxReq = Math.max(1, ...rows.map((r) => r.requests));
      const maxLat = Math.max(1, ...rows.map((r) => r.p95));
      return '<ul class="adm-kpis is-compact" aria-label="' + tr('Résumé') + '">' + kpi(tr('Requêtes'), fmtInt(s.requests), tr('{rpm} / min', { rpm: fmtRate(s.rpm) })) + kpi(tr('Erreurs 5xx'), fmtPct(s.errorRate, 2), '') +
        kpi('p50', fmtMs(s.p50), '') + kpi('p95', fmtMs(s.p95), '') + '</ul>' +
        '<div class="adm-grid2">' +
        admCard(tr('Requêtes dans le temps'), lineChart({ series: [{ name: tr('Requêtes'), values: series.map((x) => x.requests), cls: 'adm-s1', area: true }, { name: tr('Erreurs 5xx'), values: series.map((x) => x.errors5xx), cls: 'adm-s4' }], labels, yFmt: (v: number) => fmtInt(v), description: tr('Requêtes et erreurs 5xx par tranche, sur {range}', { range: rangeLabel(m.range) }) }), { desc: tr('Tranches de {v} min.', { v: Math.round((m.stepSec || 300) / 60) }) }) +
        admCard(tr('Latence p95'), lineChart({ series: [{ name: 'p95', values: series.map((x) => x.p95), cls: 'adm-s2' }], labels, yFmt: (v: number) => fmtMs(v), description: tr('Latence p95 par tranche, sur {range}', { range: rangeLabel(m.range) }) })) + '</div>' +
        admCard(tr('Groupes de routes'), (rows.length ? '<div class="adm-grid2 adm-bars">' +
          '<div><h4 class="adm-sub">' + tr('Requêtes par groupe') + '</h4><ul class="adm-hbars">' + rows.map((g) => '<li><span class="adm-hl">' + esc(g.label) + '</span>' + simpleBar(g.requests / maxReq, 'adm-s1', tr('{label} : {requests} requêtes', { label: g.label, requests: g.requests })) + '<span class="adm-hv">' + fmtInt(g.requests) + '</span></li>').join('') + '</ul></div>' +
          '<div><h4 class="adm-sub">' + tr('Statuts') + '</h4><ul class="adm-hbars">' + rows.map((g) => '<li><span class="adm-hl">' + esc(g.label) + '</span>' + stackedBar(STATUS_KEYS.map((k) => ({ value: g.status[k], cls: 'adm-st-' + k, label: k })), g.label + ' : ' + STATUS_KEYS.map((k) => g.status[k] + ' ' + k).join(', ')) + '<span class="adm-hv">' + fmtPct(g.errorRate, 1) + '</span></li>').join('') + '</ul>' +
          '<ul class="adm-legend" aria-hidden="true">' + STATUS_KEYS.map((k) => '<li><i class="adm-key adm-st-' + k + '"></i>' + k + '</li>').join('') + '</ul></div>' +
          '<div><h4 class="adm-sub">' + tr('Latences p50 / p95') + '</h4><ul class="adm-hbars is-pair">' + rows.map((g) => '<li><span class="adm-hl">' + esc(g.label) + '</span><span class="adm-pair">' + simpleBar(g.p50 / maxLat, 'adm-s3', 'p50 ' + fmtMs(g.p50)) + simpleBar(g.p95 / maxLat, 'adm-s2', 'p95 ' + fmtMs(g.p95)) + '</span><span class="adm-hv">' + fmtMs(g.p50) + ' · ' + fmtMs(g.p95) + '</span></li>').join('') + '</ul>' +
          '<ul class="adm-legend" aria-hidden="true"><li><i class="adm-key adm-s3"></i>p50</li><li><i class="adm-key adm-s2"></i>p95</li></ul></div></div>' : empty(tr('Aucune requête sur cette période.'))) +
          table(tr('Détail par groupe de routes'), [tr('Groupe'), { label: tr('Requêtes'), num: true }, { label: '2xx', num: true }, { label: '3xx', num: true }, { label: '4xx', num: true }, { label: '5xx', num: true }, { label: 'p50', num: true }, { label: 'p95', num: true }],
            rows.map((g) => ({ cells: [esc(g.label), fmtInt(g.requests), fmtInt(g.status['2xx']), fmtInt(g.status['3xx']), fmtInt(g.status['4xx']), fmtInt(g.status['5xx']), fmtMs(g.p50), fmtMs(g.p95)] })))) +
        upstreamsCard(m) + providersCard(m) + errorsCard(m);
    });
}

function fmtRate(n: number) {
  return (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString(intlLocale());
}

function bindPerformance(root: ParentNode, ctx: PlatformCtx) {
  root.querySelectorAll<HTMLElement>('[data-adm-range]').forEach((b) => b.addEventListener('click', () => {
    ctx.S.range = b.dataset.admRange as Range;
    ctx.refresh(false);
  }));
}

// ---------- Sources et addons ----------
const TEST_CONCURRENCY = 2;
const TEST_ERROR: Record<string, string> = { rejected: tr('refusé par le fournisseur'), http: tr('erreur HTTP'), timeout: tr('délai dépassé'), network: tr('réseau injoignable') };
/** Classe de couleur selon l'état d'un fournisseur (les autres états restent neutres). */
const PROVIDER_KIND: Record<string, string> = { ok: 'ok', degraded: 'warn', down: 'bad' };

const providersOf = (S: PlatformView) => (S.providers && S.providers.status === 'ready' && S.providers.value && S.providers.value.providers) || [];
const testsOf = (S: PlatformView) => S.providerTests || { rows: {}, note: '' };
const isBusy = (t: TestRow | undefined) => !!t && (t.state === 'queued' || t.state === 'running');

/** Identifiants testables qui ne sont pas déjà en cours de test. */
const testableIds = (S: PlatformView) => providersOf(S).filter((p) => p.testable && !isBusy(testsOf(S).rows[p.id])).map((p) => p.id);

/** Tracé d'une courbe 24 h (valeurs de 0 à 1, ou null). Un null coupe le tracé : une heure sans donnée n'est jamais interpolée. */
export function sparkPath(values: ReadonlyArray<number | null> | null | undefined, width = 100, height = 24) {
  const pts: ReadonlyArray<number | null> = Array.isArray(values) ? values : [];
  const n = pts.length;
  const ok = (i: number) => i >= 0 && i < n && typeof pts[i] === 'number' && Number.isFinite(pts[i]);
  const x = (i: number) => ((n > 1 ? (i * width) / (n - 1) : width / 2)).toFixed(2);
  const y = (i: number) => (height - 1 - Math.min(1, Math.max(0, pts[i] as number)) * (height - 2)).toFixed(2);
  const parts = [];
  for (let i = 0; i < n; i += 1) {
    if (!ok(i)) continue;
    if (ok(i - 1)) parts.push('L' + x(i) + ' ' + y(i));
    else parts.push('M' + x(i) + ' ' + y(i) + (ok(i + 1) ? '' : ' l0.01 0'));
  }
  return parts.join(' ');
}

function curveHTML(p: ProviderStatus) {
  const spark = Array.isArray(p.spark) ? p.spark : [];
  const known = spark.filter((v) => typeof v === 'number' && Number.isFinite(v)).length;
  if (!known) return '<span class="adm-dim">—</span>';
  const kind = PROVIDER_KIND[p.status] || 'unknown';
  return '<svg class="adm-curve is-' + kind + '" viewBox="0 0 100 24" preserveAspectRatio="none" role="img" aria-label="' + tr('Taux de succès sur 24 h : {known} heure(s) avec données sur {length}', { known, length: spark.length }) + '">' +
    '<path class="adm-curve-l" d="' + sparkPath(spark) + '"></path></svg>';
}

/** Sans clé configurée, « Tester » est désactivé : l'explication est dans le titre et, en texte visible, dans la cellule. */
const NO_KEY = tr('Clé non configurée');

function testButton(p: ProviderStatus, t: TestRow | undefined) {
  const id = esc(p.id);
  return '<button type="button" class="btn btn-ghost btn-sm" data-adm-test="' + id + '" data-adm-focus="test:' + id + '"' + (isBusy(t) ? ' aria-busy="true"' : '') + (p.testable ? '' : ' disabled title="' + NO_KEY + '"') + '>' + tr('Tester') + '</button>';
}

/** Un fournisseur sans aucune donnée sur 24 h a l'état « Inconnu » : le libellé dit plutôt qu'il n'a pas été appelé. */
const hasSpark = (p: ProviderStatus) => Array.isArray(p.spark) && p.spark.some((v) => typeof v === 'number' && Number.isFinite(v));
const providerStateLabel = (p: ProviderStatus) => (p.status === 'unknown' && !Number.isFinite(p.successRate) && !hasSpark(p) ? tr('Aucun appel sur 24 h') : serviceStatusLabel(p.status));

function testNote(t: TestRow | undefined) {
  if (!t) return '';
  switch (t.state) {
    case 'queued': return '<span class="adm-dim">' + tr('En file d’attente…') + '</span>';
    case 'running': return '<span class="adm-spin" aria-hidden="true"></span><span>' + tr('Test en cours…') + '</span>';
    case 'skipped': return '<span class="adm-dim">' + tr('Non lancé : limite atteinte.') + '</span>';
    case 'error': return '<span class="adm-test-r is-bad">' + esc(t.error) + '</span>';
    case 'done': {
      const r = t.result || {};
      const ms = fmtMs(r.latencyMs);
      if (r.ok) return '<span class="adm-test-r is-ok">OK · ' + esc(ms) + '</span>';
      const why = [r.status != null ? tr('HTTP {status}', { status: r.status }) : '', TEST_ERROR[r.error as string] || r.error || ''].filter(Boolean).join(' · ');
      return '<span class="adm-test-r is-bad">' + tr('Échec{v} · {ms}', { v: (why ? ' · ' + esc(why) : ''), ms: esc(ms) }) + '</span>';
    }
    default: return '';
  }
}

export function sourcesHTML(S: PlatformView) {
  const pt = testsOf(S);
  const providers = providersOf(S);
  const busy = Object.values(pt.rows).some(isBusy);
  const all = '<button type="button" class="btn btn-primary btn-sm" data-adm-testall data-adm-focus="testall"' + (providers.some((p) => p.testable) ? '' : ' disabled') + (busy ? ' aria-busy="true"' : '') + '>' + tr('Tester tout') + '</button>';
  return sectionHead(tr('Sources et addons'), tr('Santé de chaque fournisseur amont sur 24 h. « Tester » lance une vraie requête depuis le serveur.'), all) +
    (pt.note ? '<p class="adm-live adm-note" role="status">' + esc(pt.note) + '</p>' : '') +
    loaded(S.providers, (r) => {
      const list = r.providers || [];
      return list.length ? table(tr('Fournisseurs amont'), [tr('Fournisseur'), tr('État'), { label: tr('Succès'), num: true }, { label: 'p95', num: true }, '24 h', tr('Dernier échec'), tr('Test')],
        list.map((p) => ({ cells: [
          esc(p.label),
          badge(providerStateLabel(p), PROVIDER_KIND[p.status]),
          esc(fmtPct(p.successRate, 1)),
          esc(fmtMs(p.p95)),
          curveHTML(p),
          esc(fmtDateTime(p.lastFailureAt)),
          '<div class="adm-test-cell">' + testButton(p, pt.rows[p.id]) + '<span class="adm-test" role="status">' + (testNote(pt.rows[p.id]) || (p.testable ? '' : '<span class="adm-dim">' + NO_KEY + '</span>')) + '</span></div>',
        ] })), 'is-sources') : empty(tr('Aucun fournisseur amont.'));
    }) +
    loaded(S.srcPerf, (m) => upstreamsCard(m));
}

/**
 * Teste des fournisseurs, deux à la fois. Un 429 arrête la série : les tests restants ne sont pas lancés et le message
 * dit de réessayer plus tard. `runner` est `api.testProvider` sauf en test.
 */
export async function runProviderTests(ctx: LoadCtx, ids: string[], runner: (id: string) => Promise<ProviderTestResult> = api.testProvider) {
  const pt = ctx.S.providerTests || (ctx.S.providerTests = { rows: {}, note: '' });
  const repaint = () => { if (ctx.isCurrent()) ctx.paint(); };
  const queue = [...ids];
  pt.note = '';
  for (const id of queue) pt.rows[id] = { state: 'queued' };
  repaint();
  let stopped = false;
  const worker = async () => {
    while (!stopped && queue.length) {
      const id = queue.shift() as string;
      pt.rows[id] = { state: 'running' };
      repaint();
      try {
        pt.rows[id] = { state: 'done', result: await runner(id) };
      } catch (err) {
        pt.rows[id] = { state: 'error', error: adminErr(err) };
        if (err instanceof UserApiError && err.status === 429) {
          stopped = true;
          const rest = queue.splice(0);
          for (const r of rest) pt.rows[r] = { state: 'skipped' };
          if (rest.length) pt.note = tr('Limite de tests atteinte : les tests restants ne sont pas lancés. {err}', { err: adminErr(err) });
        }
      }
      repaint();
    }
  };
  await Promise.all(Array.from({ length: Math.min(TEST_CONCURRENCY, queue.length) }, worker));
  repaint();
}

function bindSources(root: ParentNode, ctx: PlatformCtx) {
  root.querySelectorAll<HTMLElement>('[data-adm-test]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.admTest as string;
    if (isBusy(testsOf(ctx.S).rows[id])) return;
    runProviderTests(ctx, [id]);
  }));
  const all = root.querySelector('[data-adm-testall]');
  if (all) all.addEventListener('click', async () => {
    const ids = testableIds(ctx.S);
    if (!ids.length) return;
    // Une seule élévation pour toute la série : le mot de passe est demandé avant le premier test (annulé : rien ne part).
    if (!(await attempt(() => api.ensureElevation(), ctx.toast))) return;
    runProviderTests(ctx, ids);
  });
}

// ---------- Caches et stockage ----------
/** Liste des caches, puis reprise du suivi des purges encore en cours (prises en charge par cette vue). */
async function fetchCaches(ctx: PlatformCtx) {
  const r = await api.getCaches('24h');
  try {
    const jobs = purgeList(await api.getPurges());
    for (const j of jobs) if (j.status === 'running' && !ctx.S.purges[j.prefix]) { ctx.S.purges[j.prefix] = j; pollPurge(ctx, j.prefix, j.id); }
  } catch (_) { /* progression indisponible : la liste reste utile */ }
  return r;
}

async function pollPurge(ctx: PlatformCtx, prefix: string, id: string) {
  for (let i = 0; i < 600; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    if (!ctx.alive()) return;
    let job: PurgeJob;
    try { job = await api.getPurge(id); } catch (_) { continue; }
    ctx.S.purges[prefix] = job;
    if (ctx.isCurrent()) ctx.paint();
    if (job.status !== 'running') { if (ctx.isCurrent()) ctx.refresh(true); return; }
  }
}

async function purge(ctx: PlatformCtx, prefix: string) {
  if (!(await confirmDialog({ title: tr('Vider le cache « {prefix} »', { prefix }), message: tr('Toutes les entrées du cache <strong>{prefix}</strong> seront supprimées par lots, en arrière-plan. Les prochaines requêtes seront plus lentes le temps de le reconstituer.', { prefix: esc(prefix) }), confirmLabel: tr('Vider le cache'), danger: true }))) return;
  await attempt(async () => {
    const job = await api.purgeCache(prefix);
    ctx.S.purges[prefix] = job;
    ctx.paint();
    pollPurge(ctx, prefix, job.id);
  }, ctx.toast);
}

const UNKNOWN = 'indisponible';

/** Taille lisible (octets, Ko, Mo…) ; « indisponible » quand la valeur manque. */
export function fmtBytes(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n) || n < 0) return UNKNOWN;
  if (n < 1024) return fmtInt(n) + ' o';
  const units = [tr('Ko'), tr('Mo'), tr('Go'), tr('To')];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return v.toFixed(v < 10 ? 1 : 0).replace('.', ',') + ' ' + units[i];
}

const R2_LABEL: Record<string, string> = { TV: 'TV', META: tr('Méta'), AVATARS: tr('Avatars') };
const approx = (truncated: boolean) => (truncated ? '≥ ' : '');

function kvCard(kv: StorageReport['kv'] | undefined) {
  const rows = kv && Array.isArray(kv.prefixes) ? kv.prefixes : [];
  return admCard(tr('Cache KV'), rows.length ? table(tr('Cache KV par préfixe'), [tr('Préfixe'), { label: tr('Clés'), num: true }, { label: tr('Taux de succès'), num: true }],
    rows.map((x) => ({ cells: ['<code>' + esc(x.prefix) + '</code>', esc((x.exact ? '' : '≥ ') + fmtInt(x.keys)), esc(fmtPct(x.hitRate, 1))] }))) : empty(tr('Aucun préfixe en cache.')),
  { desc: tr('Clés par préfixe ; « ≥ » quand le décompte est partiel.') });
}

function r2Card(list: StorageReport['r2'] | undefined) {
  const rows = Array.isArray(list) ? list : [];
  return admCard(tr('Buckets R2'), rows.length ? table(tr('Buckets R2'), [tr('Bucket'), { label: tr('Objets'), num: true }, { label: tr('Taille'), num: true }],
    rows.map((b) => ({ cells: [
      esc('R2 · ' + (R2_LABEL[b.bucket] || b.bucket)),
      esc(b.objects == null ? UNKNOWN : approx(b.truncated) + fmtInt(b.objects)),
      esc(b.bytes == null ? UNKNOWN : approx(b.truncated) + fmtBytes(b.bytes)),
    ] }))) : empty(tr('Aucun bucket R2.')),
  { desc: tr('Objets et volume par bucket ; « ≥ » quand le total est partiel.') });
}

function doCard(d: StorageReport['do'] | undefined) {
  const tables = d && Array.isArray(d.tables) ? d.tables : [];
  return admCard(tr('Base du Durable Object'), '<dl class="adm-dl"><div><dt>' + tr('Taille') + '</dt><dd>' + esc(fmtBytes(d ? d.sizeBytes : null)) + '</dd></div></dl>' +
    (tables.length ? table(tr('Lignes par table'), [tr('Table'), { label: tr('Lignes'), num: true }],
      tables.map((t) => ({ cells: ['<code>' + esc(t.name) + '</code>', esc(t.rows == null ? UNKNOWN : fmtInt(t.rows))] }))) : empty(tr('Aucune table.'))),
  { desc: tr('Taille de la base SQLite et lignes par table.') });
}

/** Stockage : KV, R2 et base du Durable Object, avec l'âge de la mesure (le serveur la garde 5 minutes). */
function storageHTML(d: Slot<StorageReport> | undefined) {
  return '<h3 class="adm-sec-t">' + tr('Stockage') + '</h3>' + loaded(d, (r) => {
    const updated = Number.isFinite(toMs(r.cachedAt)) ? tr('Mis à jour') + ' ' + fmtAgo(r.cachedAt) : tr('Date de mise à jour inconnue');
    return '<p class="adm-live" role="status">' + esc(updated) + '</p><div class="adm-grid2">' + kvCard(r.kv) + r2Card(r.r2) + doCard(r.do) + '</div>';
  });
}

export function cachesHTML(S: PlatformView) {
  return sectionHead(tr('Caches et stockage'), tr('Entrées gardées côté serveur. Vider un cache est sans danger mais ralentit les premières requêtes.'), '<button type="button" class="btn btn-ghost btn-sm" data-adm-reload>' + tr('Actualiser') + '</button>') +
    loaded(S.caches, (r) => {
      if (!r.caches.length) return empty(tr('Aucun cache.'));
      return table(tr('Caches'), [tr('Préfixe'), { label: tr('Clés'), num: true }, { label: tr('Succès'), num: true }, { label: tr('Échecs'), num: true }, { label: tr('Taux de succès'), num: true }, tr('Purge')],
        r.caches.map((c) => {
          const job = (S.purges as PlatformState['purges'])[c.prefix];
          const v = job ? purgeView(job, c.keys) : null;
          const running = v && v.state === 'running';
          const prog = v ? '<div class="adm-purge is-' + v.state + '"><div class="adm-progress" role="progressbar" aria-label="' + tr('Purge de {prefix}', { prefix: esc(c.prefix) }) + '" aria-valuemin="0" aria-valuemax="100"' + (v.pct !== null ? ' aria-valuenow="' + v.pct + '"' : '') + '><i style="width:' + (v.pct === null ? (running ? 40 : 100) : v.pct) + '%"' + (v.pct === null && running ? ' class="is-indet"' : '') + '></i></div><span class="adm-dim" role="status">' + esc(v.label) + '</span></div>' : '';
          return { cells: ['<code>' + esc(c.prefix) + '</code>', (c.exact ? '' : '≥ ') + fmtInt(c.keys), fmtInt(c.hits), fmtInt(c.misses), fmtPct(c.hitRate, 1),
            '<button type="button" class="btn btn-danger btn-sm" data-adm-purge="' + esc(c.prefix) + '"' + (running ? ' disabled' : '') + '>' + tr('Vider') + '</button>' + prog] };
        }));
    }) + storageHTML(S.storage);
}

function bindCaches(root: ParentNode, ctx: PlatformCtx) {
  root.querySelectorAll<HTMLElement>('[data-adm-purge]').forEach((b) => b.addEventListener('click', () => purge(ctx, b.dataset.admPurge as string)));
}

// ---------- Tâches planifiées (TV, purges) ----------
const TASKS_POLL_MS = 5000;
let tasksTimer: ReturnType<typeof setTimeout> | 0 = 0;

const CRON_LABELS: Record<string, string> = {
  at: tr('Date'), startedAt: tr('Début'), finishedAt: tr('Fin'), status: tr('Statut'), ok: tr('Réussi'), durationMs: tr('Durée'), channels: tr('Chaînes'),
  programmes: tr('Programmes EPG'), epgOk: tr('EPG reconstruit'), error: tr('Erreur'), count: tr('Éléments'),
};
function cronRows(v: unknown): Array<[string, string]> {
  if (v == null) return [];
  if (typeof v !== 'object') return [[tr('Dernier passage'), Number.isFinite(toMs(v)) ? fmtDateTime(v) : String(v)]];
  return Object.entries(v).filter(([, x]) => x == null || typeof x !== 'object').map(([k, x]) => {
    const isDate = /(^|[a-z])(At|at|Date)$/.test(k) && Number.isFinite(toMs(x));
    return [CRON_LABELS[k] || k, k === 'durationMs' ? fmtMs(Number(x)) : isDate ? fmtDateTime(x) : typeof x === 'boolean' ? (x ? 'oui' : 'non') : typeof x === 'number' ? fmtInt(x) : String(x ?? '—')];
  });
}

/** Avancement d'une purge : pourcentage si la progression est connue (0 à 1), sinon indéterminé (null). */
export function jobView(job: PurgeRow) {
  if (job.status === 'done') return { kind: 'ok', pct: 100, label: tr('Terminée') };
  if (job.status === 'failed') return { kind: 'bad', pct: null, label: tr('Échec') + (job.error ? ' : ' + job.error : '') };
  const p = typeof job.progress === 'number' && Number.isFinite(job.progress) ? Math.round(Math.min(1, Math.max(0, job.progress)) * 100) : null;
  return { kind: '', pct: p, label: p === null ? tr('En cours…') : tr('En cours · {p} %', { p }) };
}

const hasRunningPurge = (d: Slot<TasksReport> | undefined) => !!d && d.status === 'ready' && !!d.value && (d.value.purges || []).some((j) => j.status === 'running');

/** Rafraîchit les tâches toutes les 5 s tant qu'une purge tourne ; s'arrête dès que la section n'est plus affichée. */
export function syncTasksPoll(ctx: LoadCtx) {
  if (tasksTimer) { clearTimeout(tasksTimer); tasksTimer = 0; }
  if (!ctx.isCurrent() || !hasRunningPurge(ctx.S.tasks)) return;
  tasksTimer = setTimeout(() => {
    tasksTimer = 0;
    if (!ctx.isCurrent()) return;
    loadSlot(ctx, 'tasks', () => api.getTasks(), true).then(() => syncTasksPoll(ctx));
  }, TASKS_POLL_MS);
}

function tvCard(lastCron: unknown, tv: TasksReport['tv'] | null) {
  const rows = cronRows(lastCron);
  const items = rows.map(([k, v]) => '<div><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>');
  if (tv && tv.nextRunAt) items.push('<div><dt>' + tr('Prochain passage') + '</dt><dd>' + esc(fmtDateTime(tv.nextRunAt)) + '</dd></div>');
  return admCard(tr('Dernier passage'),
    (items.length ? '<dl class="adm-dl">' + items.join('') + '</dl>' : '') + (rows.length ? '' : empty(tr('Aucun passage enregistré.'))) +
    '<div class="set-actions"><button type="button" class="btn btn-primary btn-sm" data-adm-tvrerun>' + tr('Relancer maintenant') + '</button></div><p class="set-msg" id="adm-tv-msg" role="status"></p>',
  { desc: tr('Mise à jour des chaînes TV.'), aside: tv && tv.overdue ? badge(tr('En retard'), 'warn') : '' });
}

function purgesCard(d: Slot<TasksReport> | undefined) {
  return admCard(tr('Purges de cache'), loaded(d, (r) => {
    const jobs = r.purges || [];
    if (!jobs.length) return empty(tr('Aucune purge récente.'));
    return table(tr('Purges de cache'), [tr('Préfixe'), tr('Statut'), tr('Progression'), { label: tr('Clés supprimées'), num: true }, tr('Démarrée')],
      jobs.map((j) => {
        const v = jobView(j);
        const bar = '<div class="adm-progress" role="progressbar" aria-label="' + tr('Purge de {prefix}', { prefix: esc(j.prefix) }) + '" aria-valuemin="0" aria-valuemax="100"' + (v.pct !== null ? ' aria-valuenow="' + v.pct + '"' : '') + '><i style="width:' + (v.pct === null ? (j.status === 'running' ? 40 : 100) : v.pct) + '%"' + (v.pct === null && j.status === 'running' ? ' class="is-indet"' : '') + '></i></div>';
        return { cells: ['<code>' + esc(j.prefix) + '</code>', badge(v.label, v.kind), '<div class="adm-prog-cell">' + bar + '</div>', esc(fmtInt(j.deleted)), esc(fmtDateTime(j.startedAt))] };
      }), 'is-jobs');
  }), { desc: tr('Suivi des purges ; actualisé toutes les 5 s pendant qu’une purge tourne.') });
}

export function tasksHTML(S: PlatformView) {
  const tasks = S.tasks && S.tasks.status === 'ready' ? S.tasks.value : null;
  return sectionHead(tr('Tâches planifiées'), tr('Passages automatiques du serveur et purges de cache.')) +
    loaded(S.tv, (r) => tvCard(r.lastCron, tasks && tasks.tv)) +
    purgesCard(S.tasks);
}

async function tvRerun(root: ParentNode, ctx: PlatformCtx) {
  if (!(await confirmDialog({ title: tr('Relancer la tâche TV'), message: tr('La mise à jour des chaînes va être relancée maintenant, en dehors de son horaire habituel.'), confirmLabel: tr('Relancer') }))) return;
  const say = (t: string) => { const m = root.querySelector('#adm-tv-msg'); if (m) m.textContent = t; };
  say(tr('Relance en cours…'));
  if (await attempt(() => api.rerunTv(), say)) {
    say(tr('Relance demandée.'));
    setTimeout(() => { if (ctx.isCurrent()) ctx.refresh(true); }, 2500);
  }
}

function bindTasks(root: ParentNode, ctx: PlatformCtx) {
  const btn = root.querySelector('[data-adm-tvrerun]');
  if (btn) btn.addEventListener('click', () => tvRerun(root, ctx));
  syncTasksPoll(ctx);
}

export const platformSections = [
  {
    id: 'sources', group: 'platform', label: tr('Sources et addons'), icon: 'plug', render: sourcesHTML, bind: bindSources,
    load: (ctx: PlatformCtx, quiet: boolean) => Promise.all([
      loadSlot(ctx, 'providers', () => api.listProviders(), quiet),
      loadSlot(ctx, 'srcPerf', () => api.getMetrics('24h'), quiet),
    ]),
  },
  {
    id: 'performance', group: 'platform', label: tr('Performance'), icon: 'chart', render: performanceHTML, bind: bindPerformance,
    load: (ctx: PlatformCtx, quiet: boolean) => ctx.fetch('perf', () => api.getMetrics(ctx.S.range), quiet),
  },
  {
    id: 'caches', group: 'platform', label: tr('Caches et stockage'), icon: 'database', render: cachesHTML, bind: bindCaches,
    load: (ctx: PlatformCtx, quiet: boolean) => Promise.all([
      loadSlot(ctx, 'caches', () => fetchCaches(ctx), quiet),
      loadSlot(ctx, 'storage', () => api.getStorage(), quiet),
    ]),
  },
  {
    id: 'tasks', group: 'platform', label: tr('Tâches planifiées'), icon: 'clock', render: tasksHTML, bind: bindTasks,
    load: (ctx: PlatformCtx, quiet: boolean) => Promise.all([
      loadSlot(ctx, 'tv', () => api.getTv(), quiet),
      loadSlot(ctx, 'tasks', () => api.getTasks(), quiet),
    ]),
  },
];

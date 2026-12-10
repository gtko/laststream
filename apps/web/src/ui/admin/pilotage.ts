/* Espace Pilotage : tableau de bord (santé des services, chiffres clés, trafic, « En direct »)
 * et « À traiter » (liste des actions, groupée par sévérité). La santé, « À traiter » et « En direct » viennent du relevé
 * unique de la coquille (admin.js, toutes les 30 s) ; comptes et trafic se chargent ici (ctx.fetch), un à un. */
import '../../styles/admin-pilotage.css';
import * as api from '../../data/adminApi';
import {
  ACCOUNT_PAGE_LIMIT, daysAgoIso, deltaTone, feedRows, fmtAgo, fmtDelta, fmtInt, fmtMs, fmtPct, fmtRate, healthTiles, inboxGroups,
  inboxSeverity, inboxWithout, routeSection, scanAccounts, seriesLabels, summarize,
} from '../../data/adminModel';
import { lineChart, sparkline } from '../admin-charts';
import { confirmDialog } from '../admin-dialog';
import { esc } from '../util';
import { admCard, adminErr, attempt, empty, loaded, sectionHead } from './common';
import { t as tx, intlLocale } from '../../i18n';
import type { Inbox, InboxItem, LiveFeedEntry, LiveSnapshot, Range, StatusReport } from '../../data/adminApi';

/** Donnée d'une section : état de chargement, valeur, erreur. */
type Slot<T> = { status: string; value: T | null; error: string };
type Overview = Awaited<ReturnType<typeof fetchOverview>>;
type Traffic = Awaited<ReturnType<typeof fetchTraffic>>;
/** État de la console lu par le tableau de bord et « À traiter ». */
interface PilotState {
  ov?: Slot<Overview>; traffic?: Slot<Traffic>; health?: Slot<StatusReport>; inbox?: Slot<Inbox>; live?: Slot<LiveSnapshot>;
  liveAt?: number | null; badges?: Record<string, number | null>;
}
/** Contexte de section de la console (shell admin.js). */
interface PilotCtx {
  S: PilotState & { inbox: Slot<Inbox>; badges: Record<string, number | null> };
  fetch(key: string, fn: () => Promise<unknown>, quiet: boolean): unknown;
  badges(): void; paint(): void; toast(msg: string): void; go(id: string): boolean;
}
type Delta = { text: string; tone: string } | null;

const TODO_PREVIEW = 4;
const RANGES: [Range, string][] = [['1h', '1 h'], ['24h', '24 h'], ['7d', '7 j']];
const RANGE_NAME: Record<string, string> = { '1h': tx('1 heure'), '24h': tx('24 heures'), '7d': tx('7 jours') };
/** Marque d'un item de « À traiter » selon sa nature (pastille à gauche). */
const KIND_MARK: Record<string, string> = { report: '!', provider: '~', errors5xx: '5xx', quota: '+', cron: 'TV', purge: 'C' };
const SEV_CLASS: Record<string, string> = { critical: 'is-critical', warn: 'is-warn', info: 'is-info' };
const IDLE = { status: 'idle', value: null, error: '' };
const idle = <T>(): Slot<T> => IDLE;

// État propre à la vue (la donnée elle-même vit dans S, via ctx.fetch).
let dashRange: Range = '24h';

// ---------- Chargement ----------
/** Vue d'ensemble : comptes (balayage des plus récents : total, actifs 24 h, suspendus), inscriptions sur 7 jours, maintenance, salons, signalements. */
const lengthOf = (a: unknown) => (Array.isArray(a) ? a.length : null);

async function fetchOverview() {
  const scan = await scanAccounts((cursor) => api.listAccounts({ limit: ACCOUNT_PAGE_LIMIT, order: 'newest', cursor }));
  const [signups, settings, rooms, reports] = await Promise.allSettled([
    api.listAccounts({ createdFrom: daysAgoIso(7), limit: 1 }), api.getSettings(), api.listRooms(), api.listReports('open'),
  ]);
  const ok = <T>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null);
  return {
    total: scan.total, active24: scan.active24, suspended: scan.suspended, scanned: scan.scanned, truncated: scan.truncated,
    signups7: ok(signups)?.total ?? null,
    maintenance: !!ok(settings)?.maintenance?.enabled,
    rooms: lengthOf(ok(rooms)?.rooms),
    reports: lengthOf(ok(reports)?.reports),
  };
}

/** Trafic : résumé des métriques et série (sparklines, variations, graphiques). Un des deux appels peut échouer sans masquer l'autre. */
async function fetchTraffic(range: Range) {
  const [metrics, series] = await Promise.allSettled([api.getMetrics(range), api.getOverviewSeries(range)]);
  if (metrics.status === 'rejected' && series.status === 'rejected') throw metrics.reason;
  return {
    range,
    metrics: metrics.status === 'fulfilled' ? metrics.value : null,
    series: series.status === 'fulfilled' ? series.value : null,
    seriesErr: series.status === 'rejected' ? adminErr(series.reason) : '',
  };
}

/** Santé, « À traiter » et « En direct » sont relevés par la coquille (admin.js) : le tableau de bord ne les recharge pas. */
function loadOverview(ctx: PilotCtx, quiet: boolean) {
  ctx.fetch('ov', fetchOverview, quiet);
  ctx.fetch('traffic', () => fetchTraffic(dashRange), quiet);
}

// ---------- Rendu : tableau de bord ----------
const pill = (v: Range, l: string) => '<button type="button" class="pill" data-adm-dashrange="' + v + '" data-adm-focus="dashrange:' + v + '" aria-pressed="' + (dashRange === v) + '">' + l + '</button>';

function healthHTML(d: Slot<StatusReport>) {
  return '<section class="adm-health-wrap" aria-label="' + tx('Santé des services') + '">' + loaded(d, (report) =>
    '<ul class="adm-health">' + healthTiles(report).map((t) =>
      '<li class="adm-health-t is-' + t.tone + '">' +
      '<div class="adm-health-h"><span class="adm-health-n"><i class="adm-dot" aria-hidden="true"></i>' + esc(t.name) + '</span>' +
      '<span class="adm-health-st">' + esc(t.statusLabel) + '</span></div>' +
      '<strong class="adm-health-v">' + esc(t.value) + '</strong>' + (t.sub ? '<span class="adm-health-s">' + esc(t.sub) + '</span>' : '') + '</li>').join('') + '</ul>') + '</section>';
}

/** Une ligne de « À traiter » : pastille, titre, détail et âge, « Marquer vu » et l'action propre à l'item. */
function todoItemHTML(i: InboxItem) {
  const k = esc(i.key);
  const at = i.at ? ' · ' + fmtAgo(i.at) : '';
  return '<li class="adm-todo"><span class="adm-todo-k ' + (SEV_CLASS[inboxSeverity(i)] || '') + '" aria-hidden="true">' + esc(KIND_MARK[i.kind] || '•') + '</span>' +
    '<div class="adm-todo-b"><span class="adm-todo-t">' + esc(i.title) + '</span><span class="adm-todo-s">' + esc(i.detail) + esc(at) + '</span></div>' +
    '<div class="adm-todo-a"><button type="button" class="btn btn-ghost btn-sm" data-adm-inbox-seen="' + k + '">' + tx('Marquer vu') + '</button>' +
    '<button type="button" class="btn btn-primary btn-sm" data-adm-inbox-act="' + k + '">' + esc(i.action && i.action.label ? i.action.label : tx('Ouvrir')) + '</button></div></li>';
}

/** Liste groupée par sévérité ; `limit` borne le nombre d'items affichés (aperçu du tableau de bord). */
function inboxHTML(inb: Inbox, limit = Infinity) {
  const items = Array.isArray(inb.items) ? inb.items : [];
  if (!items.length) {
    return '<div class="adm-inbox-empty" role="status"><p class="adm-inbox-empty-t">' + tx('Rien à traiter.') + '</p>' +
      '<p class="adm-dim">' + tx('Les signalements, alertes et quotas apparaîtront ici.') + '</p></div>';
  }
  let left = limit;
  const groups = inboxGroups(items).map((g) => {
    const shown = g.items.slice(0, left);
    left -= shown.length;
    return { ...g, shown };
  }).filter((g) => g.shown.length > 0);
  const shownCount = groups.reduce((s, g) => s + g.shown.length, 0);
  const more = items.length - shownCount;
  return groups.map((g) => '<div class="adm-todo-g"><h4 class="adm-todo-gt">' + esc(g.label) + ' · ' + fmtInt(g.items.length) + '</h4>' +
    '<ul class="adm-todo-list">' + g.shown.map(todoItemHTML).join('') + '</ul></div>').join('') +
    (more > 0 ? '<p class="adm-dim adm-todo-more">' + tx('{more} autre(s) élément(s) dans « À traiter ».', { more: fmtInt(more) }) + '</p>' : '');
}

function todoCardHTML(d: Slot<Inbox>) {
  const count = d.status === 'ready' && d.value ? tx('{total} élément(s)', { total: fmtInt(d.value.total) }) : '';
  return admCard(tx('À traiter'), loaded(d, (inb: Inbox) => inboxHTML(inb, TODO_PREVIEW)), {
    desc: count, aside: '<button type="button" class="adm-link" data-adm-go="inbox">' + tx('Tout voir') + '</button>',
  });
}

function feedHTML(feed: LiveFeedEntry[]) {
  const rows = feedRows(feed);
  if (!rows.length) return empty(tx('Aucun événement récent.'));
  return '<ul class="adm-feed" aria-label="' + tx('Derniers événements') + '">' + rows.map((r) =>
    '<li><span class="adm-feed-t">' + esc(r.at) + '</span><span class="adm-feed-x">' +
    (r.target ? '<strong>' + esc(r.target) + '</strong> ' : '') + esc(r.label) + '</span></li>').join('') + '</ul>';
}

function liveCardHTML(d: Slot<LiveSnapshot>) {
  return admCard(tx('En direct'), loaded(d, (l: LiveSnapshot) =>
    '<ul class="adm-live-counts" aria-label="' + tx('Activité en direct') + '">' +
    '<li><strong>' + fmtInt(l.online) + '</strong><span>' + tx('en ligne') + '</span></li>' +
    '<li><strong>' + fmtInt(l.watching) + '</strong><span>' + tx('en lecture') + '</span></li>' +
    '<li><strong>' + fmtInt(l.parties) + '</strong><span>' + tx('watch parties') + '</span></li></ul>' + feedHTML(l.feed)), {
    aside: '<span class="adm-live-tag"><i class="adm-dot" aria-hidden="true">' + tx('</i>Live') + '</span>',
  });
}

/** Carte d'indicateur : libellé, valeur, indication, variation (ton) facultative, mini-courbe facultative. */
function kpiCard(...[label, value, hint, delta, spark]: [label: string, value: string, hint: string, delta?: Delta, spark?: string]) {
  return '<li class="adm-kpi"><span class="adm-kpi-l">' + esc(label) + '</span><strong class="adm-kpi-v">' + esc(value) + '</strong>' +
    (hint ? '<span class="adm-kpi-h">' + esc(hint) + '</span>' : '') +
    (delta ? '<span class="adm-kpi-d is-' + delta.tone + '">' + esc(delta.text) + '</span>' : '') + (spark || '') + '</li>';
}

/** Chiffres clés : comptes (balayage) et trafic (métriques, courbes, variations). Chaque bloc garde son état. */
function kpisHTML(ov: Slot<Overview>, tr: Slot<Traffic>) {
  const o = ov.status === 'ready' ? ov.value : null;
  const t = tr.status === 'ready' ? tr.value : null;
  const m = t && t.metrics ? summarize(t.metrics) : null;
  const pts = t && t.series && Array.isArray(t.series.points) ? t.series.points : [];
  const dl: Partial<Record<string, number | null>> = t && t.series && t.series.deltas ? t.series.deltas : {};
  const name = RANGE_NAME[t ? t.range : dashRange] || '';
  const pending = (d: { status: string }) => (d.status === 'error' ? '—' : '…');
  const acc = (fn: (o: Overview) => string) => (o ? fn(o) : pending(ov));
  const accHint = (fn: (o: Overview) => string) => (o ? fn(o) : ov.status === 'error' ? tx('Indisponible') : '');
  const traf = pending(tr);
  const delta = (pct: number | null | undefined, goodWhenUp: boolean): Delta => (pct == null || !Number.isFinite(pct) ? null : { text: tx('{pct} vs période précédente', { pct: fmtDelta(pct) }), tone: deltaTone(pct, goodWhenUp) });
  // Mini-courbe seulement quand la série existe (au moins deux tranches) : sinon rien, pas de tracé vide.
  const curve = (values: number[], label: string, cls?: string) => (pts.length >= 2 ? sparkline(values, label, cls) : '');
  return '<ul class="adm-kpis adm-kpis-dash" aria-label="' + tx('Indicateurs') + '">' +
    kpiCard(tx('Comptes'), acc((x) => fmtInt(x.total)), accHint((x) => (x.suspended != null ? tx('{suspended} suspendu(s)', { suspended: fmtInt(x.suspended) }) : ''))) +
    kpiCard(tx('Actifs 24 h'), acc((x) => (x.truncated ? '≥ ' : '') + fmtInt(x.active24)), accHint((x) => (x.truncated ? tx('sur les {scanned} derniers comptes', { scanned: fmtInt(x.scanned) }) : tx('dernière activité sur 24 h')))) +
    kpiCard(tx('Inscriptions 7 j'), acc((x) => fmtInt(x.signups7)), accHint(() => tx('nouveaux comptes'))) +
    kpiCard(tx('Requêtes / min'), m ? fmtRate(m.rpm) : traf, m ? tx('{requests} sur {name}', { requests: fmtInt(m.requests), name }) : '', m ? delta(dl.requests, true) : null,
      curve(pts.map((p) => p.requests), tx('Requêtes par tranche, sur {name}', { name }))) +
    kpiCard(tx('Erreurs 5xx'), m ? fmtPct(m.errorRate, 2) : traf, m ? tx('réponses 5xx') : '', m ? delta(dl.errors5xx, false) : null,
      curve(pts.map((p) => (p.requests > 0 ? p.errors5xx / p.requests : 0)), tx('Taux d’erreur 5xx, sur {name}', { name }), 'is-bad')) +
    kpiCard(tx('Latence p95'), m ? fmtMs(m.p95) : traf, m ? tx('médiane {p50}', { p50: fmtMs(m.p50) }) : '', m ? delta(dl.p95, false) : null,
      curve(pts.map((p) => p.p95), tx('Latence p95, sur {name}', { name }), 'is-alt')) +
    kpiCard(tx('Salons actifs'), acc((x) => (x.rooms != null ? fmtInt(x.rooms) : '—')), accHint((x) => (x.rooms == null ? 'indisponible' : ''))) +
    kpiCard(tx('Signalements en attente'), acc((x) => (x.reports != null ? fmtInt(x.reports) : '—')), accHint((x) => (x.reports == null ? 'indisponible' : ''))) +
    '</ul>';
}

/** Trafic et latence : deux courbes sur la période choisie, avec les mêmes chiffres en tableau ailleurs (KPI). */
function trafficHTML(d: Slot<Traffic>) {
  return loaded(d, (t: Traffic) => {
    const name = RANGE_NAME[t.range] || t.range;
    const pts = t.series && Array.isArray(t.series.points) ? t.series.points : [];
    const labels = seriesLabels(pts, t.range);
    const notice = t.seriesErr ? '<p class="adm-banner" role="status">' + tx('Courbes indisponibles : {seriesErr}', { seriesErr: esc(t.seriesErr) }) + '</p>' : '';
    const traffic = pts.length
      ? lineChart({
        series: [
          { name: tx('Requêtes'), values: pts.map((p) => p.requests), cls: 'adm-s1', area: true },
          { name: tx('Erreurs 5xx'), values: pts.map((p) => p.errors5xx), cls: 'adm-s4' },
        ],
        labels, yFmt: (v) => fmtInt(v), description: tx('Requêtes et erreurs 5xx par tranche, sur {name}', { name }),
      })
      : empty(tx('Pas encore de série sur cette période.'));
    const latency = pts.length
      ? lineChart({ series: [{ name: 'p95', values: pts.map((p) => p.p95), cls: 'adm-s2' }], labels, yFmt: (v) => fmtMs(v), description: tx('Latence p95 par tranche, sur {name}', { name }) })
      : empty(tx('Pas encore de série sur cette période.'));
    return notice + '<div class="adm-grid2">' + admCard(tx('Trafic et erreurs · {name}', { name }), traffic) + admCard(tx('Latence p95 · {name}', { name }), latency) + '</div>';
  });
}

/** Tableau de bord : bandeau de maintenance, santé des services, « À traiter » et « En direct », chiffres clés, trafic. */
export function overviewHTML(S: PilotState) {
  const ov = S.ov || idle<Overview>();
  const updated = S.liveAt ? '<p class="adm-live" role="status">' + tx('Dernier relevé « En direct » : {v} · actualisé toutes les 30 s.', { v: new Date(S.liveAt).toLocaleTimeString(intlLocale()) }) + '</p>' : '';
  return sectionHead(tx('Tableau de bord'), tx('Ce qui demande ton attention, puis l’état du serveur en un coup d’œil.'),
    '<div class="adm-head-tools"><div class="pills adm-ranges" role="group" aria-label="' + tx('Période') + '" data-nav>' + RANGES.map(([v, l]) => pill(v, l)).join('') + '</div>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-adm-reload>' + tx('Actualiser') + '</button></div>') +
    (ov.status === 'ready' && ov.value?.maintenance ? '<p class="adm-banner is-warn" role="status">' + tx('Mode maintenance activé : seuls les administrateurs accèdent au serveur.') + '</p>' : '') +
    updated + healthHTML(S.health || idle()) +
    '<div class="adm-dash">' + todoCardHTML(S.inbox || idle()) + liveCardHTML(S.live || idle()) + '</div>' +
    kpisHTML(ov, S.traffic || idle()) + trafficHTML(S.traffic || idle());
}

// ---------- Rendu : « À traiter » (page) ----------
export function inboxPageHTML(S: PilotState) {
  return sectionHead(tx('À traiter'), tx('Ce qui demande une action : signalements, alertes, quotas.'),
    '<button type="button" class="btn btn-ghost btn-sm" data-adm-reload>' + tx('Actualiser') + '</button>') +
    loaded(S.inbox || IDLE, (inb: Inbox) => admCard(tx('Éléments'), inboxHTML(inb), {
      desc: tx('{total} élément(s), par sévérité.', { total: fmtInt(inb.total) }),
    }));
}

// ---------- Actions : « Marquer vu », action propre à l'item ----------
const findItem = (ctx: PilotCtx, key: string) => {
  const inb = ctx.S.inbox.value;
  return inb ? inb.items.find((i) => i.key === key) || null : null;
};

function focusHeading() {
  const h = document.getElementById('adm-h');
  if (h) h.focus({ preventScroll: true });
}

/** Retrait optimiste : l'item disparaît tout de suite, `dismissInbox` part ensuite ; en cas d'échec, il revient avec un message. */
async function markSeen(ctx: PilotCtx, key: string) {
  const before = ctx.S.inbox;
  const beforeTodo = ctx.S.badges.todo;
  if (!before.value || !findItem(ctx, key)) return;
  const next = inboxWithout(before.value, key);
  ctx.S.inbox = { status: 'ready', value: next, error: '' };
  ctx.S.badges = { ...ctx.S.badges, todo: next.total };
  ctx.badges();
  ctx.paint();
  focusHeading();
  try {
    await api.dismissInbox(key);
  } catch (err) {
    ctx.S.inbox = before;
    ctx.S.badges = { ...ctx.S.badges, todo: beforeTodo };
    ctx.badges();
    ctx.paint();
    ctx.toast(adminErr(err));
  }
}

/** Action d'un item : relance de la TV (après confirmation), ou navigation vers la section de la route. */
async function runInboxAction(ctx: PilotCtx, key: string) {
  const item = findItem(ctx, key);
  if (!item || !item.action) return;
  if (item.action.call === 'tv-rerun') {
    if (!(await confirmDialog({ title: tx('Relancer la tâche TV'), message: tx('La mise à jour des chaînes va être relancée maintenant, en dehors de son horaire habituel.'), confirmLabel: tx('Relancer') }))) return;
    if (await attempt(() => api.rerunTv(), ctx.toast)) ctx.toast(tx('Relance demandée.'));
    return;
  }
  const sid = routeSection(item.action.route);
  if (!sid || !ctx.go(sid)) ctx.toast(tx('Cette section n’est pas encore disponible.'));
}

function bindInbox(root: ParentNode, ctx: PilotCtx) {
  root.querySelectorAll<HTMLElement>('[data-adm-inbox-act]').forEach((b) => b.addEventListener('click', () => runInboxAction(ctx, b.dataset.admInboxAct || '')));
  root.querySelectorAll<HTMLElement>('[data-adm-inbox-seen]').forEach((b) => b.addEventListener('click', () => markSeen(ctx, b.dataset.admInboxSeen || '')));
}

function bindOverview(root: ParentNode, ctx: PilotCtx) {
  root.querySelectorAll<HTMLElement>('[data-adm-dashrange]').forEach((b) => b.addEventListener('click', () => {
    const r = b.dataset.admDashrange as Range;
    if (r === dashRange) return;
    dashRange = r;
    ctx.fetch('traffic', () => fetchTraffic(dashRange), false);
  }));
  root.querySelectorAll<HTMLElement>('[data-adm-go]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); ctx.go(b.dataset.admGo || ''); }));
  bindInbox(root, ctx);
}

export const pilotageSections = [
  { id: 'overview', group: 'pilotage', label: tx('Tableau de bord'), icon: 'grid', render: overviewHTML, bind: bindOverview, load: loadOverview },
  {
    id: 'inbox', group: 'pilotage', label: tx('À traiter'), icon: 'inbox', render: inboxPageHTML, bind: bindInbox,
    load: (ctx: PilotCtx, quiet: boolean) => ctx.fetch('inbox', () => api.getInbox(), quiet),
  },
];

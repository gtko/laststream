/* Espace Utilisateurs : comptes (filtres avec compteurs, recherche, sélection et actions groupées, export CSV), invitations et
 * parrainages (arbre et liste des liens révocables), en ligne (présence actualisée toutes les 30 s quand l'onglet est visible).
 * La fiche d'un compte s'ouvre dans un panneau latéral (account-drawer.js). */
import '../../styles/admin-users.css';
import * as api from '../../data/adminApi';
import { pad2 } from '../../data/format';
import { countDescendants, csvOfAccounts, fmtAgo, fmtDay, fmtInt, treeDepth } from '../../data/adminModel';
import { confirmDialog } from '../admin-dialog';
import { toast } from '../dom.js';
import { esc } from '../util';
import { admCard, attempt, badge, bindPager, empty, loaded, pager, sectionHead, statusBadge, table } from './common';
import { avatarHTML, openAccount } from './account-drawer';
import { bindCreateInvite, createCardHTML } from './invite-create';
import { t as tx } from '../../i18n';
import type { AccountExport, AccountList, AccountQuery, AdminAccount, AdminInvite, BulkBody, BulkResult, InviteStatus, OnlineAccount, ReferralNode } from '../../data/adminApi';
import type { CursorPager } from '../../data/adminModel';
import type { DrawerCtx } from './account-drawer';

/** Donnée d'une section : état de chargement, valeur, erreur. */
type Slot<T> = { status: string; value: T | null; error: string };
/** Recherche et filtre de la liste des comptes, tels que la console les garde. */
type AccQuery = { q: string; status: string; order: string; filter: string };
/** État de la console lu par ces sections. */
interface UsersState {
  acc: Slot<AccountList>; accQuery: AccQuery; accSel: Set<string>; accPager: CursorPager;
  ref: Slot<{ roots: ReferralNode[]; total: number; truncated: boolean }>; inv: Slot<{ invites: AdminInvite[] }>; invStatus: string;
  online: Slot<{ accounts: OnlineAccount[] }>;
}
/** Contexte de section de la console (shell admin.js). */
interface UsersCtx extends DrawerCtx {
  S: UsersState;
  paint(): void; isCurrent(): boolean;
  fetch(key: string, fn: () => Promise<unknown>, quiet: boolean): unknown;
}
/** Confirmation d'une action groupée. */
type ConfirmSpec = Parameters<typeof confirmDialog>[0];
type FormEls = HTMLFormControlsCollection & Record<'quota' | 'q' | 'status' | 'order', HTMLInputElement>;

const ACCOUNT_PAGE = 25;
const ACCOUNT_FILTERS: ReadonlyArray<readonly [string, string]> = [['all', tx('Tous')], ['online', tx('En ligne')], ['inactive30', tx('Inactifs 30 j')], ['suspended', tx('Suspendus')], ['noInvites', tx('Sans invitation')]];
const ACCOUNT_FILTER_HINT: Record<string, string> = { noInvites: tx('Comptes sans lien d’invitation restant') };
const INVITE_FILTERS: ReadonlyArray<readonly [string, string]> = [['', tx('Tous')], ['active', tx('Actifs')], ['used', tx('Utilisés')], ['expired', tx('Expirés')], ['revoked', tx('Révoqués')]];
const INVITE_LABEL: Record<string, string[]> = { active: [tx('Actif'), 'ok'], used: [tx('Utilisé')], expired: [tx('Expiré')], revoked: [tx('Révoqué'), 'warn'] };
const BULK_LABEL: Record<string, string> = { quota: tx('Quota mis à jour'), 'revoke-sessions': tx('Sessions révoquées'), suspend: tx('Comptes suspendus') };
const BULK_ERROR: Record<string, string> = { cannot_target_owner: tx('propriétaire, non concerné'), not_found: 'introuvable' };
const ONLINE_MS = 30_000;

/** Un envoi groupé est en cours : les boutons de la barre restent inactifs. */
let bulkBusy = false;
let onlineTimer: ReturnType<typeof setInterval> | 0 = 0;

const plural = (n: number, word: string) => fmtInt(n) + ' ' + word + (n > 1 ? 's' : '');
const accountsOf = (S: UsersState) => (S.acc.status === 'ready' && S.acc.value ? S.acc.value.accounts : []);
const nameOf = (S: UsersState, id: string) => {
  const a = accountsOf(S).find((x) => x.id === id);
  return a ? a.username : id;
};

// ---------- Comptes : liste ----------
function filtersHTML(S: UsersState) {
  const counts: Record<string, number> | null = S.acc.status === 'ready' && S.acc.value ? S.acc.value.counts : null;
  return '<div class="adm-chips" role="group" aria-label="' + tx('Filtrer les comptes') + '">' + ACCOUNT_FILTERS.map(([v, l]) => {
    const n = counts && counts[v] != null ? ' <span class="adm-chip-n">' + fmtInt(counts[v]) + '</span>' : '';
    return '<button type="button" class="adm-chip" aria-pressed="' + (S.accQuery.filter === v ? 'true' : 'false') + '"' +
      (ACCOUNT_FILTER_HINT[v] ? ' title="' + esc(ACCOUNT_FILTER_HINT[v]) + '"' : '') + ' data-adm-filter="' + v + '" data-adm-focus="filter:' + v + '">' + esc(l) + n + '</button>';
  }).join('') + '</div>';
}

function searchHTML(q: AccQuery) {
  return '<form class="adm-toolbar" data-adm-accsearch role="search" data-nav>' +
    '<label class="adm-field adm-grow"><span class="sr-only">' + tx('Rechercher un pseudo') + '</span><input class="set-input" type="search" name="q" value="' + esc(q.q) + '" placeholder="' + tx('Rechercher un pseudo') + '" autocomplete="off" autocapitalize="none" data-adm-focus="acc:q"></label>' +
    '<label class="adm-field"><span class="sr-only">' + tx('Statut') + '</span><select class="set-input" name="status" data-adm-focus="acc:status"><option value="">' + tx('Tous les statuts') + '</option><option value="active"' + (q.status === 'active' ? ' selected' : '') + '>' + tx('Actifs') + '</option><option value="suspended"' + (q.status === 'suspended' ? ' selected' : '') + '>' + tx('Suspendus') + '</option></select></label>' +
    '<label class="adm-field"><span class="sr-only">' + tx('Ordre') + '</span><select class="set-input" name="order" data-adm-focus="acc:order"><option value="newest"' + (q.order === 'newest' ? ' selected' : '') + '>' + tx('Plus récents') + '</option><option value="oldest"' + (q.order === 'oldest' ? ' selected' : '') + '>' + tx('Plus anciens') + '</option></select></label>' +
    '<button type="submit" class="btn btn-primary btn-sm">' + tx('Rechercher') + '</button></form>';
}

/** Barre d'actions groupées, visible dès qu'un compte est coché. */
function bulkBarHTML(n: number) {
  if (!n) return '';
  const dis = bulkBusy ? ' disabled' : '';
  return '<div class="adm-bulk" role="region" aria-label="' + tx('Actions groupées') + '">' +
    '<span class="adm-bulk-n" aria-live="polite">' + plural(n, tx('sélectionné')) + '</span>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-adm-bulk="quota" data-delta="1"' + dis + '>' + tx('+1 invitation') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-adm-bulk="quota" data-delta="-1"' + dis + '>' + tx('−1 invitation') + '</button>' +
    '<form class="adm-inline adm-bulk-quota" data-adm-bulk-quota><label class="adm-field">' + tx('Quota') + '<input class="set-input set-input-sm" type="number" name="quota" min="0" max="100" step="1" required data-adm-focus="bulk:quota"' + dis + '></label>' +
    '<button type="submit" class="btn btn-ghost btn-sm"' + dis + '>' + tx('Définir') + '</button></form>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-adm-bulk="revoke-sessions"' + dis + '>' + tx('Révoquer les sessions') + '</button>' +
    '<button type="button" class="btn btn-danger btn-sm" data-adm-bulk="suspend"' + dis + '>' + tx('Suspendre') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm adm-bulk-clear" data-adm-bulk-clear' + dis + '>' + tx('Désélectionner') + '</button></div>';
}

function accountsTable(accounts: AdminAccount[], sel: Set<string>) {
  const allOn = accounts.every((a) => sel.has(a.id));
  const head = '<tr><th scope="col" class="adm-sel"><input type="checkbox" data-adm-selall data-adm-focus="selall" aria-label="' + tx('Tout sélectionner') + '"' + (allOn ? ' checked' : '') + '></th>' +
    '<th scope="col">' + tx('Compte') + '</th><th scope="col">' + tx('Statut') + '</th><th scope="col">' + tx('Dernière activité') + '</th><th scope="col">' + tx('Parrain') + '</th>' +
    '<th scope="col" class="is-num">' + tx('Invitations') + '</th><th scope="col" class="is-num">' + tx('Sessions') + '</th></tr>';
  const rows = accounts.map((a) => {
    const on = sel.has(a.id);
    return '<tr data-adm-row="' + esc(a.id) + '"' + (on ? ' class="is-selected"' : '') + '>' +
      '<td class="adm-sel" data-label="' + tx('Sélection') + '"><input type="checkbox" data-adm-sel="' + esc(a.id) + '" data-adm-focus="sel:' + esc(a.id) + '" aria-label="' + tx('Sélectionner {username}', { username: esc(a.username) }) + '"' + (on ? ' checked' : '') + '></td>' +
      '<td data-label="' + tx('Compte') + '"><span class="adm-who">' + avatarHTML(a.username, false) + '<span><button type="button" class="adm-link" data-adm-acc="' + esc(a.id) + '">' + esc(a.username) + '</button>' +
      (a.isOwner ? ' ' + badge(tx('Propriétaire')) : '') + ' <span class="adm-dim">· ' + plural(a.profileCount, 'profil') + '</span></span></span></td>' +
      '<td data-label="' + tx('Statut') + '">' + statusBadge(a.status) + '</td>' +
      '<td data-label="' + tx('Dernière activité') + '">' + (a.online ? '<span class="adm-online"><span class="adm-online-dot" aria-hidden="true"></span>' + tx('en ligne') + '</span>' : esc(fmtAgo(a.lastActivityAt))) + '</td>' +
      '<td data-label="' + tx('Parrain') + '">' + (a.referrer ? esc(a.referrer) : '—') + '</td>' +
      '<td data-label="' + tx('Invitations') + '" class="is-num">' + fmtInt(a.invitesUsed) + ' / ' + fmtInt(a.inviteQuota) + '</td>' +
      '<td data-label="' + tx('Sessions') + '" class="is-num">' + fmtInt(a.sessionCount) + '</td></tr>';
  }).join('');
  return '<div class="adm-table-wrap adm-accounts" role="region" aria-label="' + tx('Comptes') + '" tabindex="0"><table class="adm-table"><caption class="sr-only">' + tx('Comptes') + '</caption>' +
    '<thead>' + head + '</thead><tbody>' + rows + '</tbody></table></div>';
}

function accountsHTML(S: UsersState) {
  const q = S.accQuery;
  const sel = S.accSel;
  return sectionHead(tx('Comptes'), tx('Tous les comptes du serveur. Clique une ligne pour ouvrir la fiche ; coche plusieurs comptes pour agir en lot.'),
    '<button type="button" class="btn btn-ghost btn-sm" data-adm-export>' + tx('Exporter CSV') + '</button>') +
    filtersHTML(S) + searchHTML(q) + bulkBarHTML(sel.size) +
    loaded(S.acc, (r) => {
      if (!r.accounts.length) return empty(tx('Aucun compte ne correspond.'));
      const p = S.accPager;
      return '<p class="adm-count" role="status">' + tx('{total} compte{v} · page {page}', { total: fmtInt(r.total), v: (r.total > 1 ? 's' : ''), page: p.page }) + '</p>' +
        accountsTable(r.accounts, sel) + pager('acc', p.hasPrev, !!r.nextCursor);
    });
}

/** Télécharge un texte CSV (le BOM est déjà dans `text`) sous le nom donné. */
function downloadCsv(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const localDay = (d = new Date()) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());

/** Export CSV des comptes du filtre et de la recherche courants (fichier laststream-comptes-AAAA-MM-JJ.csv, BOM UTF-8 pour Excel). */
async function exportCsv(ctx: UsersCtx) {
  const q = ctx.S.accQuery;
  let r = null as AccountExport | null;
  const ok = await attempt(async () => { r = await api.exportAccounts({ filter: q.filter as AccountQuery['filter'], q: q.q }); }, toast);
  if (!ok || !r) return;
  const n = r.accounts.length;
  downloadCsv('﻿' + csvOfAccounts(r.accounts), 'laststream-comptes-' + localDay() + '.csv');
  toast(r.truncated ? tx('Export tronqué par le serveur : {n} comptes exportés.', { n: fmtInt(n) }) : tx('{n} compte{v} exporté{v}.', { n: fmtInt(n), v: (n > 1 ? 's' : '') }), { ms: 3500 });
}

/**
 * Action groupée sur les comptes cochés. `body` : { action, delta | quota } ; `confirm(n)` donne la confirmation si l'action
 * est destructrice. Le résumé (faits / échecs) part en toast ; les comptes en échec restent cochés pour un nouvel essai.
 */
async function runBulk(...[ctx, body, confirm]: [ctx: UsersCtx, body: Omit<BulkBody, 'ids'>, confirm?: (n: number) => ConfirmSpec]) {
  const S = ctx.S;
  const ids = Array.from(S.accSel);
  if (!ids.length || bulkBusy) return;
  if (confirm && !(await confirmDialog(confirm(ids.length)))) return;
  bulkBusy = true;
  ctx.paint();
  let res = null as BulkResult | null;
  const ok = await attempt(async () => { res = await api.bulkAccounts({ ids, ...body }); }, toast);
  bulkBusy = false;
  if (ok && res) {
    const failed = Array.isArray(res.failed) ? res.failed : [];
    const skipped = Array.isArray(res.skipped) ? res.skipped : [];
    const head = (BULK_LABEL[body.action] || tx('Action')) + ' ' + tx(': {fmtInt} sur {length}', { fmtInt: fmtInt(res.done ?? 0), length: fmtInt(ids.length) });
    const detail = failed.map((f) => nameOf(S, f.id) + ' (' + (BULK_ERROR[f.error] || 'erreur') + ')').join(', ');
    const skippedNote = skipped.length ? ' · ' + (skipped.length === 1 ? tx('propriétaire ignoré') : tx('{length} propriétaires ignorés', { length: fmtInt(skipped.length) })) : '';
    const end = failed.length ? ' · ' + plural(failed.length, tx('échec')) + ' : ' + detail : '.';
    toast(head + skippedNote + end, { ms: failed.length || skipped.length ? 7000 : 3000 });
    S.accSel.clear();
    failed.forEach((f) => S.accSel.add(f.id));
    ctx.paint();
    ctx.refresh(true);
    return;
  }
  ctx.paint();
}

function bindSelection(root: ParentNode, ctx: UsersCtx) {
  const S = ctx.S;
  root.querySelectorAll<HTMLInputElement>('[data-adm-sel]').forEach((cb) => cb.addEventListener('change', () => {
    const id = cb.dataset.admSel as string;
    if (cb.checked) S.accSel.add(id);
    else S.accSel.delete(id);
    ctx.paint();
  }));
  const all = root.querySelector<HTMLInputElement>('[data-adm-selall]');
  if (!all) return;
  const rows = accountsOf(S);
  const on = rows.filter((a) => S.accSel.has(a.id)).length;
  all.indeterminate = on > 0 && on < rows.length;
  all.addEventListener('change', () => {
    rows.forEach((a) => { if (all.checked) S.accSel.add(a.id); else S.accSel.delete(a.id); });
    ctx.paint();
  });
}

function bindBulk(root: ParentNode, ctx: UsersCtx) {
  const S = ctx.S;
  root.querySelectorAll<HTMLElement>('[data-adm-bulk]').forEach((b) => b.addEventListener('click', () => {
    const action = b.dataset.admBulk;
    if (action === 'quota') { runBulk(ctx, { action: 'quota', delta: Number(b.dataset.delta) }); return; }
    if (action === 'revoke-sessions') {
      runBulk(ctx, { action }, (n) => ({ title: tx('Révoquer les sessions'), message: tx('Les sessions de {n} seront fermées : chacun devra se reconnecter sur chaque appareil.', { n: plural(n, 'compte') }), confirmLabel: tx('Révoquer'), danger: true }));
      return;
    }
    if (action === 'suspend') {
      runBulk(ctx, { action }, (n) => ({ title: tx('Suspendre {n}', { n: plural(n, 'compte') }), message: tx('Les comptes sélectionnés ne pourront plus se connecter et leurs sessions seront révoquées immédiatement. Le propriétaire ne peut pas être suspendu.'), confirmLabel: tx('Suspendre'), danger: true }));
    }
  }));
  const form = root.querySelector<HTMLFormElement>('[data-adm-bulk-quota]');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = Number((form.elements as FormEls).quota.value);
      if (!Number.isInteger(v) || v < 0 || v > 100) { toast(tx('Le quota va de 0 à 100.')); return; }
      runBulk(ctx, { action: 'quota', quota: v });
    });
  }
  const clear = root.querySelector('[data-adm-bulk-clear]');
  if (clear) clear.addEventListener('click', () => { S.accSel.clear(); ctx.paint(); });
}

function bindOpenAccount(root: ParentNode, ctx: DrawerCtx) {
  root.querySelectorAll<HTMLElement>('[data-adm-acc]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); openAccount(ctx, b.dataset.admAcc as string); }));
}

function bindAccounts(root: ParentNode, ctx: UsersCtx) {
  const S = ctx.S;
  const form = root.querySelector<HTMLFormElement>('[data-adm-accsearch]');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const els = form.elements as FormEls;
      S.accQuery = { ...S.accQuery, q: els.q.value.trim(), status: els.status.value, order: els.order.value };
      S.accPager.reset();
      S.accSel.clear();
      ctx.refresh(false);
    });
  }
  root.querySelectorAll<HTMLElement>('[data-adm-filter]').forEach((b) => b.addEventListener('click', () => {
    S.accQuery = { ...S.accQuery, filter: b.dataset.admFilter as string };
    S.accPager.reset();
    S.accSel.clear();
    ctx.paint();
    ctx.refresh(true);
  }));
  const exp = root.querySelector('[data-adm-export]');
  if (exp) exp.addEventListener('click', () => exportCsv(ctx));
  bindSelection(root, ctx);
  bindBulk(root, ctx);
  bindOpenAccount(root, ctx);
  root.querySelectorAll<HTMLElement>('tr[data-adm-row]').forEach((tr) => tr.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || t.closest('input, button, a, label')) return;
    openAccount(ctx, tr.dataset.admRow as string);
  }));
  bindPager(root, (which, dir) => {
    if (which !== 'acc') return;
    const data = S.acc.value;
    if (dir === 'next') { if (!S.accPager.next(data && data.nextCursor)) return; } else if (!S.accPager.prev()) return;
    S.accSel.clear();
    ctx.refresh(false);
  });
}

// ---------- Invitations et parrainages ----------
function nodeHTML(n: ReferralNode): string {
  const kids = n.children || [];
  const n2 = countDescendants(n);
  const head = '<span class="adm-node"><button type="button" class="adm-link" data-adm-acc="' + esc(n.id) + '" data-nav>' + esc(n.username) + '</button>' +
    (n.status === 'suspended' ? ' ' + badge(tx('Suspendu'), 'warn') : '') + ' <span class="adm-dim">' + esc(fmtDay(n.createdAt)) + (n2 ? ' ' + tx('· {n2} filleul', { n2 }) + (n2 > 1 ? 's' : '') : '') + '</span></span>';
  if (!kids.length) return '<li class="adm-leaf">' + head + '</li>';
  return '<li><details open><summary>' + head + '</summary><ul class="adm-tree">' + kids.map(nodeHTML).join('') + '</ul></details></li>';
}

function invitesCardHTML(S: UsersState) {
  const current = S.invStatus || '';
  const filters = '<div class="adm-chips" role="group" aria-label="' + tx('Statut des liens') + '">' + INVITE_FILTERS.map(([v, l]) =>
    '<button type="button" class="adm-chip" aria-pressed="' + (current === v ? 'true' : 'false') + '" data-adm-invstatus="' + v + '" data-adm-focus="inv:' + (v || 'all') + '">' + esc(l) + '</button>').join('') + '</div>';
  return admCard(tx('Liens d’invitation'), filters + loaded(S.inv, (r) => {
    if (!r.invites.length) return empty(tx('Aucun lien dans ce filtre.'));
    const rows = r.invites.map((i) => {
      const [label, kind] = INVITE_LABEL[i.status] || [i.status, ''];
      return {
        cells: [
          i.ownerUsername ? esc(i.ownerUsername) : '<span class="adm-dim">' + tx('Administration') + '</span>',
          badge(label, kind),
          esc(fmtDay(i.createdAt)),
          i.expiresAt ? esc(fmtDay(i.expiresAt)) : 'jamais',
          i.usedBy ? esc(i.usedBy) + (i.usedAt ? ' · ' + esc(fmtDay(i.usedAt)) : '') : '—',
          i.status === 'active'
            ? '<button type="button" class="btn btn-danger btn-sm" data-adm-revoke="' + esc(i.id) + '" data-owner="' + esc(i.ownerUsername) + '" data-adm-focus="rev:' + esc(i.id) + '">' + tx('Révoquer') + '</button>'
            : '—',
        ],
      };
    });
    return '<p class="adm-count" role="status">' + plural(r.invites.length, 'lien') + '</p>' +
      table(tx('Liens d’invitation'), [tx('Émis par'), tx('Statut'), tx('Créé le'), tx('Expire le'), tx('Utilisé par'), tx('Action')], rows);
  }), { desc: tx('Révoque un lien actif pour qu’il ne serve plus. Les comptes déjà inscrits ne sont pas touchés.') });
}

function invitesHTML(S: UsersState) {
  return sectionHead(tx('Invitations et parrainages'), tx('Qui a invité qui, et les liens d’invitation émis par chaque compte.')) +
    createCardHTML() +
    loaded(S.ref, (r) => (!r.roots.length ? empty(tx('Aucun compte.')) : admCard(tx('Arbre de parrainage'),
      '<p class="adm-count" role="status">' + tx('{total} compte{v} · profondeur {roots}', { total: fmtInt(r.total), v: (r.total > 1 ? 's' : ''), roots: treeDepth(r.roots) }) + (r.truncated ? ' ' + tx('· arbre tronqué par le serveur') : '') + '</p>' +
      '<ul class="adm-tree is-root" aria-label="' + tx('Arbre de parrainage') + '">' + r.roots.map(nodeHTML).join('') + '</ul>'))) +
    invitesCardHTML(S);
}

async function revokeInvite(ctx: UsersCtx, id: string, owner: string | undefined) {
  if (!(await confirmDialog({ title: tx('Révoquer le lien'), message: tx('Ce lien d’invitation de <strong>{v}</strong> ne pourra plus créer de compte. Les comptes déjà inscrits ne sont pas touchés.', { v: esc(owner || tx('ce compte')) }), confirmLabel: tx('Révoquer'), danger: true }))) return;
  if (await attempt(() => api.revokeInvite(id), toast)) toast(tx('Lien révoqué.'));
  ctx.refresh(true);
}

function bindInvites(root: ParentNode, ctx: UsersCtx) {
  bindOpenAccount(root, ctx);
  root.querySelectorAll<HTMLElement>('[data-adm-invstatus]').forEach((b) => b.addEventListener('click', () => {
    ctx.S.invStatus = b.dataset.admInvstatus as string;
    ctx.paint();
    ctx.refresh(true);
  }));
  root.querySelectorAll<HTMLElement>('[data-adm-revoke]').forEach((b) => b.addEventListener('click', () => revokeInvite(ctx, b.dataset.admRevoke as string, b.dataset.owner)));
  bindCreateInvite(root, ctx);
}

// ---------- En ligne ----------
function onlineHTML(S: UsersState) {
  return sectionHead(tx('En ligne'), tx('Comptes présents en ce moment. Actualisé toutes les 30 secondes quand l’onglet est visible.'),
    '<button type="button" class="btn btn-ghost btn-sm" data-adm-reload>' + tx('Actualiser') + '</button>') +
    loaded(S.online, (r) => {
      if (!r.accounts.length) return empty(tx('Personne n’est connecté en ce moment.'));
      const rows = r.accounts.map((a) => ({
        cells: [
          '<button type="button" class="adm-link" data-adm-acc="' + esc(a.id) + '">' + esc(a.username) + '</button>',
          esc(fmtAgo(a.lastSeenAt)),
          a.watching ? esc(a.watching.title) + (a.watching.mediaType ? ' <span class="adm-dim">' + esc(a.watching.mediaType) + '</span>' : '') : '<span class="adm-dim">' + tx('Rien pour le moment') + '</span>',
        ],
      }));
      return '<p class="adm-count" role="status">' + tx('{length} en ligne', { length: plural(r.accounts.length, 'compte') }) + '</p>' +
        table(tx('Comptes en ligne'), [tx('Pseudo'), tx('Dernière présence'), tx('En lecture')], rows);
    });
}

/** Actualisation de la liste « En ligne » toutes les 30 s, seulement onglet visible et section toujours affichée. */
function ensureOnlineTimer(ctx: UsersCtx) {
  if (onlineTimer) return;
  onlineTimer = setInterval(() => {
    if (!ctx.isCurrent()) { clearInterval(onlineTimer); onlineTimer = 0; return; }
    if (document.hidden) return;
    ctx.refresh(true);
  }, ONLINE_MS);
}

function bindOnline(root: ParentNode, ctx: UsersCtx) {
  bindOpenAccount(root, ctx);
  ensureOnlineTimer(ctx);
}

export const usersSections = [
  {
    id: 'accounts', group: 'users', label: tx('Comptes'), icon: 'users', render: accountsHTML, bind: bindAccounts,
    load: (ctx: UsersCtx, quiet: boolean) => ctx.fetch('acc', () => api.listAccounts({ ...ctx.S.accQuery, limit: ACCOUNT_PAGE, cursor: ctx.S.accPager.cursor } as AccountQuery), quiet),
  },
  {
    id: 'invites', group: 'users', label: tx('Invitations'), icon: 'tree', render: invitesHTML, bind: bindInvites,
    load: (ctx: UsersCtx, quiet: boolean) => Promise.all([
      ctx.fetch('ref', () => api.getReferrals(), quiet),
      ctx.fetch('inv', () => api.listInvites({ status: (ctx.S.invStatus || undefined) as InviteStatus | undefined }), quiet),
    ]),
  },
  {
    id: 'online', group: 'users', label: tx('En ligne'), icon: 'online', render: onlineHTML, bind: bindOnline,
    load: (ctx: UsersCtx, quiet: boolean) => ctx.fetch('online', () => api.listOnline(), quiet),
  },
];

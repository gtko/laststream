/* Espace Système : réglages du serveur et maintenance (enregistrement après confirmation), annonces (liste, formulaire, activation,
 * suppression), journal d’audit (filtre, pagination). */
import * as api from '../../data/adminApi';
import { fmtDateTime, toMs } from '../../data/adminModel';
import { confirmDialog } from '../admin-dialog';
import { toast } from '../dom.js';
import { fieldRow, switchRow } from '../settings-ui';
import { esc } from '../util';
import { admCard, attempt, badge, bindPager, empty, loaded, pager, sectionHead, table } from './common';
import { loadInto } from './view-state';
import { t as tr } from '../../i18n';
import type { Announcement, AnnouncementInput, AnnouncementLevel, AuditEntry, BetaKeyRow, Settings } from '../../data/adminApi';
import type { CursorPager } from '../../data/adminModel';

/** Donnée d'une section : état de chargement, valeur, erreur. */
type Slot<T> = { status: string; value: T | null; error: string };
/** État de la console lu par ces sections. */
interface SystemState {
  settings: Slot<Settings>;
  betaKeys: Slot<{ keys: BetaKeyRow[]; waiting: number }>;
  announcements: Slot<{ announcements: Announcement[] }>;
  audit: Slot<{ entries: AuditEntry[]; nextBefore: string | null }>;
  annEdit: string | null;
  auditAction: string;
  auditPager: CursorPager;
}
/** Vue lue par le rendu : la console n'a ces données qu'une fois la section chargée. */
type SystemView = Omit<SystemState, 'betaKeys' | 'announcements' | 'annEdit'> & Partial<Pick<SystemState, 'betaKeys' | 'announcements' | 'annEdit'>>;
/** Contexte de section de la console (shell admin.js). */
interface SystemCtx {
  S: SystemState;
  paint(): void; isCurrent(): boolean; refresh(quiet: boolean): void;
  fetch(key: string, fn: () => Promise<unknown>, quiet: boolean): unknown;
}
/** Valeurs brutes du formulaire d'annonce. */
type AnnouncementRaw = { title?: unknown; message?: unknown; level?: unknown; startsAt?: unknown; endsAt?: unknown };
/** loadInto attend un état fait uniquement de données chargées : la console y range aussi des réglages de vue. */
const loadSlot = (ctx: SystemCtx, key: string, fn: () => unknown, quiet: boolean) => loadInto(ctx as unknown as Parameters<typeof loadInto>[0], key, fn, quiet);
type FormEls = HTMLFormControlsCollection & Record<'quota' | 'betaKeyStock' | 'message' | 'title' | 'level' | 'startsAt' | 'endsAt' | 'action', HTMLInputElement>;

// ---------- Réglages du serveur ----------
function settingsHTML(S: SystemView) {
  return sectionHead(tr('Réglages et maintenance'), tr('Ces réglages s’appliquent à tout le serveur et à tous les comptes.')) +
    loaded(S.settings, (s: Settings) =>
      '<form id="adm-settings" class="set-form adm-settings" autocomplete="off">' +
      '<p class="adm-banner is-warn" role="note">' + tr('<strong>Attention.</strong> Fermer les inscriptions bloque les nouveaux comptes (les liens ne sont pas consommés). Activer la maintenance fait répondre « 503 » à tout le monde sauf toi : tous les utilisateurs perdent l’accès tant qu’elle est active.') + '</p>' +
      admCard(tr('Inscriptions'), fieldRow(tr('Quota par défaut'), tr('Nombre de liens d’invitation donné aux nouveaux comptes (0 à 100). Les comptes existants gardent le leur.'), (id) => '<input class="set-input set-input-sm" id="' + id + '" type="number" name="quota" min="0" max="100" value="' + esc(s.inviteDefaultQuota) + '" required data-adm-focus="set:quota">') +
        switchRow(tr('Inscriptions par invitation ouvertes'), tr('Désactivé : les liens d’invitation sont refusés.'), !!s.invitesOpen, 'name="invitesOpen"') +
        fieldRow(tr('Clés bêta'), tr('Stock de clés d’invitation distribuées sur la page du site (laststream.app/beta). 0 ferme la distribution.'), (id) => '<input class="set-input set-input-sm" id="' + id + '" type="number" name="betaKeyStock" min="0" max="100000" value="' + esc(s.betaKeyStock ?? 0) + '" required data-adm-focus="set:betaKeyStock">')) +
      admCard(tr('Mode maintenance'), switchRow(tr('Activer la maintenance'), tr('Le serveur répond 503 à tous sauf à l’administration. Exige ton mot de passe.'), !!s.maintenance.enabled, 'name="maintenance"') +
        fieldRow(tr('Message affiché'), tr('Montré aux utilisateurs pendant la maintenance.'), (id) => '<textarea class="set-input adm-textarea" id="' + id + '" name="message" rows="3" maxlength="300" data-adm-focus="set:message">' + esc(s.maintenance.message || '') + '</textarea>', { stack: true }),
      { aside: s.maintenance.enabled ? badge(tr('Maintenance active'), 'warn') : '' }) +
      '<p class="set-msg" id="adm-settings-msg" role="status"></p><div class="set-actions"><button type="submit" class="btn btn-primary">' + tr('Enregistrer') + '</button></div></form>');
}

/** Enregistre les réglages modifiés ; les changements sensibles (fermeture des inscriptions, maintenance) demandent confirmation. */
async function saveSettings(ctx: SystemCtx, root: ParentNode, form: HTMLFormElement) {
  const f = { elements: form.elements as FormEls };
  const say = (t: string) => { const m = root.querySelector('#adm-settings-msg'); if (m) m.textContent = t; };
  const old = ctx.S.settings.value;
  if (!old) return;
  const quota = Number(f.elements.quota.value);
  if (!Number.isInteger(quota) || quota < 0 || quota > 100) { say(tr('Le quota par défaut va de 0 à 100.')); return; }
  const on = (n: string) => (f.elements.namedItem(n) as Element).getAttribute('aria-checked') === 'true';
  const patch: Partial<Settings> = {};
  if (quota !== old.inviteDefaultQuota) patch.inviteDefaultQuota = quota;
  if (on('invitesOpen') !== !!old.invitesOpen) patch.invitesOpen = on('invitesOpen');
  const betaKeyStock = Number(f.elements.betaKeyStock.value);
  if (!Number.isInteger(betaKeyStock) || betaKeyStock < 0 || betaKeyStock > 100000) { say(tr('Le stock de clés bêta va de 0 à 100 000.')); return; }
  if (betaKeyStock !== (old.betaKeyStock ?? 0)) patch.betaKeyStock = betaKeyStock;
  const mEnabled = on('maintenance');
  const mMsg = f.elements.message.value.trim();
  if (mEnabled !== !!old.maintenance.enabled || mMsg !== (old.maintenance.message || '')) patch.maintenance = { enabled: mEnabled, message: mMsg };
  if (!Object.keys(patch).length) { say(tr('Rien à enregistrer.')); return; }
  if (patch.invitesOpen === false && !(await confirmDialog({ title: tr('Fermer les inscriptions'), message: tr('Les liens d’invitation seront refusés : personne ne pourra créer de compte tant que les inscriptions sont fermées.'), confirmLabel: tr('Fermer les inscriptions'), danger: true }))) return;
  if (patch.maintenance && patch.maintenance.enabled && !old.maintenance.enabled && !(await confirmDialog({ title: tr('Activer la maintenance'), message: tr('<strong>Tout le serveur répondra « 503 »</strong> à tous les utilisateurs sauf à l’administration. Tu devras confirmer avec ton mot de passe.'), confirmLabel: tr('Activer la maintenance'), danger: true }))) return;
  say(tr('Enregistrement…'));
  let res: Settings | undefined;
  if (await attempt(async () => { res = await api.putSettings(patch); }, say)) {
    ctx.S.settings = { status: 'ready', error: '', value: res && res.maintenance ? res : { ...old, ...patch, maintenance: { ...old.maintenance, ...patch.maintenance } } };
    ctx.paint();
    say(tr('Réglages enregistrés ({fmtDateTime}).', { fmtDateTime: fmtDateTime(Date.now()) }));
    toast(tr('Réglages du serveur enregistrés'));
  }
}

function bindSettings(root: ParentNode, ctx: SystemCtx) {
  const form = root.querySelector<HTMLFormElement>('#adm-settings');
  if (form) form.addEventListener('submit', (e) => { e.preventDefault(); saveSettings(ctx, root, form); });
}

// ---------- Clés bêta ----------
const BETA_STATUS: Record<string, [string, string]> = { active: [tr('Envoyée'), 'ok'], used: [tr('Activée'), 'ok'], expired: [tr('Expirée'), ''], revoked: [tr('Révoquée'), ''] };

function betaKeysHTML(S: SystemView) {
  return sectionHead(tr('Clés bêta'), tr('Clés distribuées par la page laststream.app/beta. Effacer une clé rend sa place au stock et retire ses traces (connexion, appareil, empreinte) : l’adresse et l’appareil peuvent redemander une clé.'), '<button type="button" class="btn btn-ghost btn-sm" data-adm-reload>' + tr('Actualiser') + '</button>') +
    loaded(S.betaKeys, (r: { keys: BetaKeyRow[]; waiting: number }) => (r.waiting ? '<p class="adm-banner" role="note">' + tr('{n} adresse(s) en liste d’attente.', { n: r.waiting }) + '</p>' : '') +
      (!r.keys.length ? empty(tr('Aucune clé distribuée.')) :
        table(tr('Clés bêta'), [tr('Adresse'), tr('Demandée le'), tr('État'), tr('Traces'), ''],
          r.keys.map((k) => {
            const st = BETA_STATUS[k.status] || [k.status, ''];
            return { cells: [esc(k.email), esc(fmtDateTime(k.createdAt)), badge(st[0], st[1]), esc(String(k.guards)), '<button type="button" class="btn btn-ghost btn-sm" data-adm-betadel="' + esc(k.emailKey) + '">' + tr('Effacer') + '</button>'] };
          }))));
}

async function removeBetaKey(ctx: SystemCtx, emailKey: string) {
  const k = ((ctx.S.betaKeys.value && ctx.S.betaKeys.value.keys) || []).find((x) => x.emailKey === emailKey);
  if (!k) return;
  const used = k.status === 'used' ? ' ' + tr('Le compte créé avec cette clé reste valide.') : '';
  const ok = await confirmDialog({ title: tr('Effacer la clé bêta'), message: tr('La clé de <strong>{email}</strong> et ses traces seront effacées, et sa place retournera dans le stock.', { email: esc(k.email) }) + used, confirmLabel: tr('Effacer'), danger: true });
  if (!ok) return;
  if (await attempt(() => api.deleteBetaKey(emailKey), toast)) toast(tr('Clé bêta effacée'));
  await loadSlot(ctx, 'betaKeys', () => api.listBetaKeys(), true);
}

function bindBetaKeys(root: ParentNode, ctx: SystemCtx) {
  root.querySelectorAll<HTMLElement>('[data-adm-betadel]').forEach((b) => b.addEventListener('click', () => removeBetaKey(ctx, b.dataset.admBetadel || '')));
}

// ---------- Annonces ----------
const ANNOUNCEMENT_TITLE_MAX = 80;
const ANNOUNCEMENT_MESSAGE_MAX = 500;
const LEVEL_LABEL: Record<string, string> = { info: tr('Information'), warning: tr('Attention') };
const STATE_BADGE: Record<string, [string, string]> = { active: [tr('Active'), 'ok'], planned: [tr('Planifiée'), ''], expired: [tr('Expirée'), ''], off: [tr('Désactivée'), ''] };

/** État d'une annonce à l'instant `now` : désactivée (sans regarder les dates), planifiée, expirée ou active. */
export function announcementState(a: Pick<Announcement, 'active' | 'startsAt' | 'endsAt'>, now = Date.now()) {
  if (!a.active) return 'off';
  const start = a.startsAt ? toMs(a.startsAt) : NaN;
  const end = a.endsAt ? toMs(a.endsAt) : NaN;
  if (Number.isFinite(start) && now < start) return 'planned';
  if (Number.isFinite(end) && now >= end) return 'expired';
  return 'active';
}

/** Fenêtre d'affichage en clair : « Sans limite », « Dès … », « Jusqu’au … » ou « … → … ». */
export function announcementWindow(a: Pick<Announcement, 'startsAt' | 'endsAt'>) {
  const s = a.startsAt ? fmtDateTime(a.startsAt) : null;
  const e = a.endsAt ? fmtDateTime(a.endsAt) : null;
  if (s && e) return s + ' → ' + e;
  if (s) return tr('Dès {s}', { s });
  if (e) return tr('Jusqu’au {e}', { e });
  return tr('Sans limite');
}

/** Valeur d'un champ datetime-local (heure locale, sans fuseau) pour un instant ISO ; vide si absent. */
export function toLocalInput(iso: string | null | undefined) {
  const t = iso ? toMs(iso) : NaN;
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/** Instant ISO (UTC) d'une valeur datetime-local ; null si vide, undefined si invalide. */
export function fromLocalInput(value: unknown) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}

/** Contrôle du formulaire : `error` en français, ou `body` prêt pour l'API (titre et message rognés, dates en ISO ou null). */
export function announcementInput(raw: AnnouncementRaw): { error: string | null; body: AnnouncementInput | null } {
  const title = String(raw.title ?? '').trim();
  const message = String(raw.message ?? '').trim();
  const startsAt = fromLocalInput(raw.startsAt);
  const endsAt = fromLocalInput(raw.endsAt);
  let error: string | null = null;
  if (!title || title.length > ANNOUNCEMENT_TITLE_MAX) error = tr('Le titre est requis ({ANNOUNCEMENT_TITLE_MAX} caractères au plus).', { ANNOUNCEMENT_TITLE_MAX });
  else if (!message || message.length > ANNOUNCEMENT_MESSAGE_MAX) error = tr('Le message est requis ({ANNOUNCEMENT_MESSAGE_MAX} caractères au plus).', { ANNOUNCEMENT_MESSAGE_MAX });
  else if (!Object.hasOwn(LEVEL_LABEL, String(raw.level))) error = tr('Choisis un niveau.');
  else if (startsAt === undefined || endsAt === undefined) error = tr('Date invalide.');
  else if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) error = tr('La fin doit être postérieure au début.');
  return { error, body: error ? null : { title, message, level: raw.level as AnnouncementLevel, startsAt, endsAt } };
}

const annList = (S: SystemView) => (S.announcements && S.announcements.status === 'ready' && S.announcements.value && S.announcements.value.announcements) || [];

function formHTML(a: Partial<Announcement> | null) {
  const v: Partial<Announcement> = a || {};
  const levelOptions = Object.entries(LEVEL_LABEL).map(([k, l]) => '<option value="' + k + '"' + ((v.level || 'info') === k ? ' selected' : '') + '>' + esc(l) + '</option>').join('');
  return admCard(a ? tr('Modifier l’annonce') : tr('Nouvelle annonce'),
    '<form id="adm-ann-form" class="adm-form" data-ann-id="' + esc(a ? a.id : '') + '" novalidate>' +
    '<label class="adm-field"><span>' + tr('Titre') + '</span><input class="set-input" name="title" maxlength="' + ANNOUNCEMENT_TITLE_MAX + '" required autocomplete="off" value="' + esc(v.title || '') + '" data-adm-focus="ann:title"></label>' +
    '<label class="adm-field"><span>' + tr('Message') + '</span><textarea class="set-input adm-textarea" name="message" rows="3" maxlength="' + ANNOUNCEMENT_MESSAGE_MAX + '" required data-adm-focus="ann:message">' + esc(v.message || '') + '</textarea></label>' +
    '<label class="adm-field"><span>' + tr('Niveau') + '</span><select class="set-input" name="level" data-adm-focus="ann:level">' + levelOptions + '</select></label>' +
    '<div class="adm-ann-dates">' +
    '<label class="adm-field"><span>' + tr('Début (facultatif)') + '</span><input class="set-input" type="datetime-local" name="startsAt" value="' + esc(toLocalInput(v.startsAt)) + '" data-adm-focus="ann:startsAt"></label>' +
    '<label class="adm-field"><span>' + tr('Fin (facultatif)') + '</span><input class="set-input" type="datetime-local" name="endsAt" value="' + esc(toLocalInput(v.endsAt)) + '" data-adm-focus="ann:endsAt"></label>' +
    '</div>' +
    '<p class="adm-dim">' + tr('Sans début, l’annonce part dès qu’elle est active. Sans fin, elle reste affichée.') + '</p>' +
    '<p class="set-msg" id="adm-ann-msg" role="status"></p>' +
    '<div class="set-actions"><button type="submit" class="btn btn-primary">' + tr('Enregistrer') + '</button><button type="button" class="btn btn-ghost" data-adm-annclose>' + tr('Annuler') + '</button></div>' +
    '</form>', { desc: a ? tr('Les changements s’appliquent dès l’enregistrement.') : tr('Titre 80 caractères au plus, message 500 au plus.') });
}

export function announcementsHTML(S: SystemView) {
  const list = annList(S);
  const editing = S.annEdit ? (S.annEdit === 'new' ? { id: '' } : list.find((a) => a.id === S.annEdit) || null) : null;
  const form = S.annEdit && (S.annEdit === 'new' || editing) ? formHTML(S.annEdit === 'new' ? null : editing) : '';
  return sectionHead(tr('Annonces'), tr('Messages affichés aux utilisateurs dans l’application, avec début et fin facultatifs.'),
    '<button type="button" class="btn btn-primary btn-sm" data-adm-annnew data-adm-focus="annnew">' + tr('Nouvelle annonce') + '</button>') +
    form +
    loaded(S.announcements, (r: { announcements: Announcement[] }) => {
      const rows = (r.announcements || []).map((a) => {
        const st = STATE_BADGE[announcementState(a)]!;
        return { cells: [
          '<span class="adm-ann-t">' + esc(a.title) + '</span><span class="adm-dim adm-ann-m">' + esc(a.message) + '</span>',
          badge(LEVEL_LABEL[a.level] || a.level, a.level === 'warning' ? 'warn' : ''),
          esc(announcementWindow(a)),
          badge(st[0], st[1]),
          '<div class="adm-row-act">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-adm-annedit="' + esc(a.id) + '" data-adm-focus="edit:' + esc(a.id) + '">' + tr('Modifier') + '</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-adm-anntoggle="' + esc(a.id) + '" data-adm-focus="tog:' + esc(a.id) + '">' + (a.active ? tr('Désactiver') : tr('Activer')) + '</button>' +
            '<button type="button" class="btn btn-danger btn-sm" data-adm-anndel="' + esc(a.id) + '" data-adm-focus="del:' + esc(a.id) + '">' + tr('Supprimer') + '</button>' +
          '</div>',
        ] };
      });
      return admCard(tr('Annonces publiées'), rows.length
        ? table(tr('Annonces'), [tr('Annonce'), tr('Niveau'), tr('Fenêtre'), tr('État'), tr('Actions')], rows, 'is-ann')
        : empty(tr('Aucune annonce pour l’instant.')), { desc: tr('Seules les annonces actives et dans leur fenêtre sont montrées aux utilisateurs.') });
    });
}

async function refreshAnnouncements(ctx: SystemCtx) {
  await loadSlot(ctx, 'announcements', () => api.listAnnouncements(), true);
}

async function saveAnnouncement(ctx: SystemCtx, root: ParentNode, form: HTMLFormElement) {
  const say = (t: string) => { const m = root.querySelector('#adm-ann-msg'); if (m) m.textContent = t; };
  const f = form.elements as FormEls;
  const { error, body } = announcementInput({ title: f.title.value, message: f.message.value, level: f.level.value, startsAt: f.startsAt.value, endsAt: f.endsAt.value });
  if (error || !body) { say(error || ''); return; }
  const id = form.dataset.annId;
  say(tr('Enregistrement…'));
  if (!(await attempt(() => (id ? api.updateAnnouncement(id, body) : api.createAnnouncement(body)), say))) return;
  ctx.S.annEdit = null;
  if (ctx.isCurrent()) ctx.paint();
  toast(tr('Annonce enregistrée'));
  await refreshAnnouncements(ctx);
}

async function toggleAnnouncement(ctx: SystemCtx, a: Announcement) {
  if (await attempt(() => api.updateAnnouncement(a.id, { active: !a.active }), toast)) toast(a.active ? tr('Annonce désactivée') : tr('Annonce activée'));
  await refreshAnnouncements(ctx);
}

async function removeAnnouncement(ctx: SystemCtx, a: Announcement) {
  const ok = await confirmDialog({ title: tr('Supprimer l’annonce'), message: tr('L’annonce <strong>{title}</strong> ne sera plus affichée. Cette suppression est définitive.', { title: esc(a.title) }), confirmLabel: tr('Supprimer'), danger: true });
  if (!ok) return;
  if (await attempt(() => api.deleteAnnouncement(a.id), toast)) toast(tr('Annonce supprimée'));
  if (ctx.S.annEdit === a.id) ctx.S.annEdit = null;
  await refreshAnnouncements(ctx);
}

function bindAnnouncements(root: ParentNode, ctx: SystemCtx) {
  const open = (value: string | undefined) => { ctx.S.annEdit = value ?? null; ctx.paint(); const first = root.querySelector<HTMLElement>('#adm-ann-form input[name="title"]'); if (first) first.focus(); };
  const byId = (id: string | undefined) => annList(ctx.S).find((a) => a.id === id);
  const bind = (sel: string, fn: (d: DOMStringMap) => void) => root.querySelectorAll<HTMLElement>(sel).forEach((b) => b.addEventListener('click', () => fn(b.dataset)));
  bind('[data-adm-annnew]', () => open('new'));
  bind('[data-adm-annedit]', (d) => open(d.admAnnedit));
  bind('[data-adm-anntoggle]', (d) => { const a = byId(d.admAnntoggle); if (a) toggleAnnouncement(ctx, a); });
  bind('[data-adm-anndel]', (d) => { const a = byId(d.admAnndel); if (a) removeAnnouncement(ctx, a); });
  const cancel = root.querySelector('[data-adm-annclose]');
  if (cancel) cancel.addEventListener('click', () => { ctx.S.annEdit = null; ctx.paint(); });
  const form = root.querySelector<HTMLFormElement>('#adm-ann-form');
  if (form) form.addEventListener('submit', (e) => { e.preventDefault(); saveAnnouncement(ctx, root, form); });
}

// ---------- Journal d’audit ----------
function detailText(d: unknown) {
  if (d == null || d === '') return '—';
  if (typeof d === 'string') return d;
  try { return JSON.stringify(d); } catch (_) { return '—'; }
}

function auditHTML(S: SystemView) {
  const filter = '<form class="adm-toolbar" data-adm-auditform data-nav><label class="adm-field adm-grow"><span class="sr-only">' + tr('Filtrer par action') + '</span><input class="set-input" name="action" value="' + esc(S.auditAction) + '" placeholder="' + tr('Filtrer par action (ex. elevate.failed)') + '" autocomplete="off" autocapitalize="none" data-adm-focus="audit:action"></label><button type="submit" class="btn btn-ghost btn-sm">' + tr('Filtrer') + '</button></form>';
  return sectionHead(tr('Journal d’audit'), tr('Toutes les actions d’administration, y compris les ré-authentifications échouées. Jamais de mot de passe ni de jeton.'), '<button type="button" class="btn btn-ghost btn-sm" data-adm-reload>' + tr('Actualiser') + '</button>') + filter +
    loaded(S.audit, (r: { entries: AuditEntry[]; nextBefore: string | null }) => (!r.entries.length ? empty(tr('Aucune entrée.')) :
      table(tr('Journal d’audit'), [tr('Date'), tr('Acteur'), tr('Action'), tr('Cible'), tr('Détail')],
        r.entries.map((e) => ({ cells: [esc(fmtDateTime(e.at)), esc(e.actor), '<code>' + esc(e.action) + '</code>', esc(e.target || '—'), esc(detailText(e.detail))] })), 'is-audit') +
      pager('audit', S.auditPager.hasPrev, !!r.nextBefore)));
}

function bindAudit(root: ParentNode, ctx: SystemCtx) {
  const form = root.querySelector<HTMLFormElement>('[data-adm-auditform]');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      ctx.S.auditAction = (form.elements as FormEls).action.value.trim();
      ctx.S.auditPager.reset();
      ctx.refresh(false);
    });
  }
  bindPager(root, (which, dir) => {
    if (which !== 'audit') return;
    const data = ctx.S.audit.value;
    if (dir === 'next') { if (!ctx.S.auditPager.next(data && data.nextBefore)) return; } else if (!ctx.S.auditPager.prev()) return;
    ctx.refresh(false);
  });
}

export const systemSections = [
  {
    id: 'settings', group: 'system', label: tr('Réglages'), icon: 'sliders', render: settingsHTML, bind: bindSettings,
    load: (ctx: SystemCtx, quiet: boolean) => ctx.fetch('settings', () => api.getSettings(), quiet),
  },
  {
    id: 'beta', group: 'system', label: tr('Clés bêta'), icon: 'lock', render: betaKeysHTML, bind: bindBetaKeys,
    load: (ctx: SystemCtx, quiet: boolean) => loadSlot(ctx, 'betaKeys', () => api.listBetaKeys(), quiet),
  },
  {
    id: 'announcements', group: 'system', label: tr('Annonces'), icon: 'megaphone', render: announcementsHTML, bind: bindAnnouncements,
    load: (ctx: SystemCtx, quiet: boolean) => loadSlot(ctx, 'announcements', () => api.listAnnouncements(), quiet),
  },
  {
    id: 'audit', group: 'system', label: tr('Journal d’audit'), icon: 'scroll', render: auditHTML, bind: bindAudit,
    load: (ctx: SystemCtx, quiet: boolean) => ctx.fetch('audit', () => api.listAudit({ limit: 50, before: ctx.S.auditPager.cursor, action: ctx.S.auditAction || undefined }), quiet),
  },
];

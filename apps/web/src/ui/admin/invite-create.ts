/* Admin › Invitations : carte « Créer une invitation ». Un lien de l'administration (sans parrain, hors quota, à usage unique,
 * révocable dans la liste) ou des billets en plus sur le compte de l'administrateur (Réglages › Profil et compte). */
import * as api from '../../data/adminApi';
import { toast } from '../dom.js';
import { copyToClipboard, esc } from '../util';
import { admCard, attempt } from './common';
import { t as tx } from '../../i18n';

/** Billets ajoutés d'un coup au compte de l'administrateur, et plafond du serveur (MAX_INVITE_QUOTA). */
const MY_TICKETS_STEP = 5;
const QUOTA_MAX = 100;

/** Contexte de section fourni par l'enveloppe de l'administration. */
export interface SectionCtx { paint: () => void; refresh: (quiet: boolean) => unknown }

/** Liens créés pendant cette visite : le serveur ne les renvoie qu'une fois, ils restent affichés jusqu'au rechargement. */
const createdLinks: string[] = [];
let busy = false;

export function createCardHTML(): string {
  const dis = busy ? ' disabled' : '';
  const links = createdLinks.length
    ? '<ul class="adm-newlinks" aria-label="' + tx('Liens créés') + '">' + createdLinks.map((url, n) =>
      '<li class="adm-inline"><input class="set-input" type="text" readonly value="' + esc(url) + '" aria-label="' + tx('Lien d’invitation') + '">' +
      '<button type="button" class="btn btn-primary btn-sm" data-adm-copyinv="' + n + '" data-adm-focus="copyinv:' + n + '">' + tx('Copier') + '</button></li>').join('') + '</ul>' +
      '<p class="set-hint">' + tx('Copie-les maintenant : ils ne seront plus affichés après un rechargement.') + '</p>'
    : '';
  return admCard(tx('Créer une invitation'),
    '<div class="adm-actions">' +
    '<button type="button" class="btn btn-primary btn-sm" data-adm-newinv data-adm-focus="newinv"' + dis + '>' + tx('Créer un lien d’invitation') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-adm-mytickets data-adm-focus="mytickets"' + dis + '>' + tx('+{n} billets sur mon compte', { n: MY_TICKETS_STEP }) + '</button></div>' + links,
    { desc: tx('Un lien prêt à envoyer, sans parrain et hors quota : il sert une fois et se révoque dans la liste ci-dessous. Ou ajoute des billets à ton compte, à personnaliser dans Réglages › Profil et compte.') });
}

async function createInvite(ctx: SectionCtx): Promise<void> {
  if (busy) return;
  busy = true;
  ctx.paint();
  let url: string | null = null;
  await attempt(async () => { url = (await api.createAdminInvite()).url; }, toast);
  busy = false;
  if (url !== null) {
    createdLinks.unshift(url);
    toast((await copyToClipboard(url)) ? tx('Lien créé et copié') : tx('Lien créé'));
  }
  ctx.paint();
  ctx.refresh(true);
}

async function addMyTickets(ctx: SectionCtx): Promise<void> {
  if (busy) return;
  busy = true;
  ctx.paint();
  let mine: { id: string; quota: number } | null = null;
  await attempt(async () => {
    const me = await api.adminMe();
    mine = { id: me.account.id, quota: (await api.getAccount(me.account.id)).account.inviteQuota };
  }, toast);
  if (mine !== null) {
    const { id, quota: before } = mine;
    const quota = Math.min(QUOTA_MAX, before + MY_TICKETS_STEP);
    if (quota === before) toast(tx('Tu as déjà le maximum de {n} billets.', { n: QUOTA_MAX }));
    else if (await attempt(() => api.setInviteQuota(id, quota), toast)) toast(tx('Tu as maintenant {n} billets, dans Réglages › Profil et compte.', { n: quota }));
  }
  busy = false;
  ctx.paint();
}

export function bindCreateInvite(root: ParentNode, ctx: SectionCtx): void {
  root.querySelector('[data-adm-newinv]')?.addEventListener('click', () => createInvite(ctx));
  root.querySelector('[data-adm-mytickets]')?.addEventListener('click', () => addMyTickets(ctx));
  root.querySelectorAll('[data-adm-copyinv]').forEach((b) => b.addEventListener('click', async () => {
    const url = createdLinks[Number(b instanceof HTMLElement ? b.dataset.admCopyinv : -1)];
    toast(url && (await copyToClipboard(url)) ? tx('Lien copié') : tx('Copie impossible : sélectionne le lien à la main'));
  }));
}

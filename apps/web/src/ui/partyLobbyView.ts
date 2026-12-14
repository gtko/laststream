/* Salon d'attente : gabarits HTML sans état (cartes, gros boutons, en-têtes de panneau, coquille, messages). Tout texte venu
 * d'un participant passe par esc(). L'état et les événements sont dans partylobby.ts. */
import type { Json } from '../data/lt';
import { initialsOf, LOBBY_EMOJIS, prepView, QUICK_REPLIES, SOURCE_BADGE_TEXT, voteShare, type SourceRow } from '../party/lobbyModel';
import { shareBase } from './invites';
import { CHAT_MAX_CHARS } from '../party/protocol';
import { avatarAttrs } from './avatar-art';
import { esc } from './util';
import { t as tr } from '../i18n';

export const ICON = {
  back: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>',
  plus: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  link: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  play: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>',
  send: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
};

const CLOSE_BTN = () => '<button type="button" class="pl-ico" data-pl-close aria-label="' + tr('Fermer') + '"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>';

export const avatar = (p: Json, size?: string) => '<span class="pl-av' + (size ? ' is-' + size : '') + '"' + avatarAttrs(p.avatar, p.avatarColor) + ' aria-hidden="true"><span class="pl-av-ini">' +
  esc(initialsOf(p.username, !!p.guest)) + '</span></span>';

/** Carte d'un participant : bulle du dernier message, avatar, état prêt, outils de l'hôte (céder, exclure). */
export function participantCard(p: Json, ctx: { me: string; host: boolean; bubbles: Map<string, string> }) {
  const me = p.username === ctx.me;
  const said = ctx.bubbles.get(p.username);
  const bubble = said ? '<span class="pl-bubble" role="presentation">' + esc(said) + '</span>' : '';
  const v = prepView(p.guest ? { ...p, ready: true, status: p.status === 'buffering' ? 'buffering' : 'ready' } : p);
  const tags = (p.host ? '<span class="pl-tag is-host">' + tr('· hôte') + '</span>' : '') + (p.guest ? '<span class="pl-tag">' + tr('· invité') + '</span>' : '');
  const stateIcon = v.state === 'ready' ? ICON.check : '<span class="pl-spin" aria-hidden="true"></span>';
  const tools = ctx.host && !me && !p.host
    ? '<span class="pl-card-tools"><button type="button" class="pl-mini" data-pl-host="' + esc(p.username) + '">' + tr('Céder l’hôte') + '</button>' +
      '<button type="button" class="pl-mini is-danger" data-pl-kick="' + esc(p.username) + '">' + tr('Exclure') + '</button></span>'
    : '';
  return '<li class="pl-card' + (p.host ? ' is-host' : '') + '">' + bubble + avatar(p, 'lg') +
    '<span class="pl-card-name">' + esc(p.username) + (me ? ' <span class="pl-tag">(toi)</span>' : '') + tags + '</span>' +
    '<span class="pl-state is-' + v.state + '">' + stateIcon + '<span>' + esc(v.label) + '</span></span>' + tools + '</li>';
}

/** Réglage en gros boutons radio (◀ ▶ pour changer, voir onKey du salon). */
export function seg(name: string, label: string, options: readonly (readonly [string, string])[], current: Json) {
  return '<div class="pl-set"><div class="pl-lb" id="pl-set-' + name + '">' + esc(label) + '</div>' +
    '<div class="pl-seg" role="radiogroup" aria-labelledby="pl-set-' + name + '">' +
    options.map(([value, text]) => '<button type="button" role="radio" class="' + (value === current ? 'on' : '') + '" aria-checked="' + (value === current ? 'true' : 'false') + '"' +
      ' data-pl-set="' + name + '" data-value="' + value + '" tabindex="' + (value === current ? '0' : '-1') + '"' + '>' + esc(text) + '</button>').join('') +
    '</div></div>';
}

/** Gros bouton du salon d'attente : libellé et ligne d'explication, pastille facultative. */
export function actBtn(attrs: string, label: string, sub: string, opt: { cls?: string; badge?: number } = {}) {
  const cls = opt.cls ?? '';
  const badge = opt.badge ?? 0;
  return '<button type="button" class="pl-act' + cls + '" ' + attrs + '><span class="pl-act-t">' + label +
    (badge > 0 ? '<span class="pl-badge" aria-label="' + tr('{n} nouveaux', { n: badge }) + '">' + badge + '</span>' : '') + '</span>' +
    (sub ? '<span class="pl-act-s">' + sub + '</span>' : '') + '</button>';
}

/** En-tête d'un panneau de droite : titre, sous-titre et bouton Fermer (Retour ferme aussi). */
export function paneHead(id: string, title: string, sub: string) {
  return '<div class="pl-pane-h"><div><h2 class="pl-pane-t" id="pl-pane-' + id + '">' + title + '</h2>' + (sub ? '<p class="pl-pane-s">' + sub + '</p>' : '') + '</div>' +
    CLOSE_BTN() + '</div>';
}

export function sourceProviderHTML(r: Json) {
  if (!r.provider && !r.others) return '';
  const more = r.others > 0 ? ' <span class="pl-src-more" title="' + tr('Même fichier chez {others} autre{v} fournisseur{v} : essayé{v} en premier si celui-ci échoue', { others: r.others, v: (r.others > 1 ? 's' : '') }) + '">+' + r.others + '</span>' : '';
  return '<span class="pl-src-prov">' + esc(r.provider || tr('Fournisseur inconnu')) + more + '</span>';
}

/** Message de la discussion : avatar, auteur (« Moi » pour les siens), texte échappé. */
export function chatItem(line: Json, author: Json, mine: boolean) {
  return '<div class="pl-msg' + (mine ? ' is-mine' : '') + '" data-pl-line="' + esc(line.id) + '">' + avatar(author) +
    '<div><b>' + esc(mine ? tr('Moi') : line.from) + '</b>' + (author.guest ? ' <span class="pl-tag">' + tr('invité') + '</span>' : '') + '<div class="pl-msg-t">' + esc(line.text) + '</div></div></div>';
}

/** Coquille du salon : colonne principale (repeinte) et panneau Discussion / Inviter (masqué jusqu'à son ouverture). */
export const shellHTML = (): string =>
  '<div class="pl-main" data-pl-main></div>' +
  '<aside class="pl-side pl-sheet" role="dialog" aria-modal="true" aria-labelledby="pl-side-t" data-pl-side hidden>' +
  '<div class="pl-pane-h"><h2 class="pl-pane-t" id="pl-side-t">' + tr('Discussion') + '</h2>' +
  CLOSE_BTN() + '</div>' +
  '<div class="pl-feed" id="pl-panel" data-pl-feed tabindex="-1" aria-live="polite"></div>' +
  '<div class="pl-emojis" data-pl-chatonly role="group" aria-label="' + tr('Réactions rapides') + '">' +
  LOBBY_EMOJIS.map((e) => '<button type="button" data-pl-emoji="' + e + '" aria-label="' + tr('Envoyer {e}', { e }) + '">' + e + '</button>').join('') + '</div>' +
  '<div class="pl-quick" data-pl-chatonly role="group" aria-label="' + tr('Réponses rapides') + '">' +
  QUICK_REPLIES.map((q) => '<button type="button" data-pl-quick="' + esc(q) + '">' + esc(q) + '</button>').join('') + '</div>' +
  '<form class="pl-send" data-pl-chatonly data-pl-send autocomplete="off"><label for="pl-input" class="sr-only">' + tr('Message au salon') + '</label>' +
  '<input id="pl-input" name="text" maxlength="' + CHAT_MAX_CHARS + '" placeholder="' + tr('Écrire au salon…') + '" autocomplete="off">' +
  '<button type="submit" class="pl-send-b" aria-label="' + tr('Envoyer') + '">' + ICON.send + '</button></form></aside>' +
  '<div class="pl-live sr-only" role="status" aria-live="polite" data-pl-live></div>';

const GUEST_SLOTS = 4;

/** Lien d'invitation sans compte de l'hôte (places restantes, Copier ; champ à copier à la main si le presse-papiers refuse). */
export function linkBoxHTML(guests: number, opt: { copied: boolean; manual: string }) {
  const { copied: linkCopied, manual: manualLink } = opt;
  const slots = Math.max(0, GUEST_SLOTS - guests);
  let shown = tr('lien d’invitation');
  try { shown = new URL(shareBase()).host + '/…'; } catch { /* base relative : libellé générique */ }
  return '<div class="pl-link">' + ICON.link + '<span class="pl-link-t">' + esc(shown) + '</span>' +
    '<span class="pl-link-note">' + tr('sans compte : {slots} place{v}, 12 h', { slots, v: (slots > 1 ? 's' : '') }) + '</span>' +
    '<button type="button" class="pl-btn is-sec is-sm" data-pl-copy>' + (linkCopied ? tr('Copié') : tr('Copier')) + '</button></div>' +
    (manualLink ? '<input type="text" class="pl-link-manual" data-pl-manual readonly value="' + esc(manualLink) + '" aria-label="' + tr('Lien d’invitation à copier') + '">' : '');
}

/** Vote du titre en cours (dans la discussion) : options avec leur part des voix ; l'hôte peut le clore. */
export function voteHTML(options: Json[] | null, opt: { mine: string; host: boolean; hostName: string }) {
  if (!options) return '';
  const { mine: myVote, host } = opt;
  return '<div class="pl-vote" role="group" aria-label="' + tr('Vote du titre') + '"><div class="pl-vote-h">' + esc(opt.hostName + ' ' + tr('propose de voter le film')) + '</div>' +
    options.map((o: Json) => {
      const share = voteShare(o, options);
      return '<button type="button" class="pl-vote-o' + (o.id === myVote ? ' is-mine' : '') + '" data-pl-vote="' + esc(o.id) + '" aria-pressed="' + (o.id === myVote ? 'true' : 'false') + '">' +
        '<span class="pl-vote-bar" style="width:' + share + '%"></span><span class="pl-vote-t">' + esc(o.title) + '</span><b>' + o.votes + '</b></button>';
    }).join('') + (host ? '<button type="button" class="pl-btn is-sec is-sm" data-pl-vote-close>' + tr('Clore le vote') + '</button>' : '') + '</div>';
}

/** Lignes du panneau « Choisir ma source » (boutons radio ; une seule atteignable au Tab : la choisie, sinon la première). */
export function sourceListHTML(rows: readonly SourceRow[], idOf: (key: string) => string) {
  const focusable = rows.some((r) => r.selected) ? '' : rows[0] && idOf(rows[0].key);
  return rows.map((r) => '<button type="button" role="radio" class="pl-src-row' + (r.selected ? ' on' : '') + '" aria-checked="' + (r.selected ? 'true' : 'false') + '"' +
    ' data-pl-source data-key="' + idOf(r.key) + '" tabindex="' + (r.selected || idOf(r.key) === focusable ? '0' : '-1') + '">' +
    '<span class="pl-src-dot" aria-hidden="true"></span><span class="pl-src-main"><b>' + esc(r.label) + '</b>' + (r.meta ? '<span class="pl-src-meta">' + esc(r.meta) + '</span>' : '') + sourceProviderHTML(r) +
    (r.detail ? '<span class="pl-src-detail">' + esc(r.detail) + '</span>' : '') +
    (r.release ? '<span class="pl-src-file" title="' + esc(r.release) + '">' + esc(r.release) + '</span>' : '') +
    (r.warn ? '<span class="pl-src-compat">' + esc(r.warn) + '</span>' : '') + '</span>' +
    (r.badge ? '<span class="pl-src-badge is-' + r.badge + '">' + esc(SOURCE_BADGE_TEXT[r.badge]) + '</span>' : '') + '</button>').join('');
}

/** Filtres du panneau des sources : « Toutes (49) », « 4K (12) », « VF (30) »… ; rien quand il n'y a qu'une seule valeur. */
export function sourceFiltersHTML(filters: readonly { id: string; n: number }[], current: string) {
  if (filters.length < 2) return '';
  return '<div class="pl-src-filters" role="group" aria-label="' + tr('Filtrer les sources') + '">' + filters.map((f) =>
    '<button type="button" class="pl-chip' + (f.id === current ? ' on' : '') + '" data-pl-src-filter="' + esc(f.id) + '" aria-pressed="' + (f.id === current ? 'true' : 'false') + '">' +
    esc(f.id || tr('Toutes')) + ' <span>' + f.n + '</span></button>').join('') + '</div>';
}

/** Confirmation de l'hôte avant de fermer le salon (pas de window.confirm : muet dans les WebView Android et l'app). */
export const leavePaneHTML = () => paneHead('leave', tr('Fermer le salon ?'), tr('Tout le monde quitte le salon d’attente')) +
  '<div class="pl-acts is-col">' + actBtn('data-pl-leave-ok', tr('Fermer le salon'), '', { cls: ' is-pri' }) + actBtn('data-pl-close', tr('Rester'), '') + '</div>';

/** Lien de partage d'une invitation vers une messagerie ; '' pour Discord (pas de lien de partage : on copie). */
export function shareUrl(app: string, url: string, text: string) {
  const msg = encodeURIComponent(text + ' ' + url);
  if (app === 'whatsapp') return 'https://wa.me/?text=' + msg;
  if (app === 'telegram') return 'https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text);
  return '';
}

const SHARE_APPS = [['whatsapp', 'WhatsApp'], ['telegram', 'Telegram'], ['discord', 'Discord']] as const;

/** Carte « Inviter » de l'écran principal (hôte) : QR code à scanner sans compte, lien, et envoi par messagerie (pas en TV). */
export function inviteCardHTML(link: string, opt: { tv: boolean; canShare: boolean; copied: boolean }) {
  let shown = '';
  try { shown = link ? new URL(link).host + '/…' : ''; } catch { /* lien relatif : pas d'aperçu */ }
  const apps = opt.tv ? '' : '<div class="pl-share">' + SHARE_APPS.map(([id, name]) => '<button type="button" class="pl-chip" data-pl-share="' + id + '"' + (link ? '' : ' disabled') + '>' + name + '</button>').join('') +
    '<button type="button" class="pl-chip" data-pl-copy>' + (opt.copied ? tr('Copié') : tr('Copier le lien')) + '</button>' +
    (opt.canShare ? '<button type="button" class="pl-chip" data-pl-share="native"' + (link ? '' : ' disabled') + '>' + tr('Partager…') + '</button>' : '') + '</div>';
  return '<aside class="pl-inv" aria-labelledby="pl-inv-t"><div class="pl-lb" id="pl-inv-t">' + tr('Rejoindre sans compte') + '</div>' +
    '<div class="pl-inv-qr" data-pl-qr-main aria-hidden="' + (link ? 'false' : 'true') + '">' + (link ? '' : '<span class="pl-inv-wait">' + tr('Préparation du QR code…') + '</span>') + '</div>' +
    '<p class="pl-inv-s">' + (opt.tv ? tr('Scanne avec ton téléphone pour rejoindre') : tr('Scanne ou envoie le lien')) + (shown ? ' · <b>' + esc(shown) + '</b>' : '') + '</p>' + apps + '</aside>';
}

/* Discussions Social v3 (lot F3) : liste des conversations (onglet Messages de la barre latérale) : recherche, groupes,
 * non-lus, saisie en cours, sondage ouvert sous la conversation, création de groupe. `renderConversationList(el)` renvoie
 * sa fonction de nettoyage (abonnement au store, minuteur). Tout texte passe par textContent. */
// Fenêtres de conversation : styles chargés avec elles (hors démarrage).
import '../styles/convwin.css';
import * as store from '../data/socialStore';
import { openConversation } from './socialHooks';
import { openDialog } from './socialConvDialog';
import { SVG, avatarEl, h, iconBtn } from './socialConvDom';
import {
  GROUP_MEMBERS_MAX, GROUP_MEMBERS_MIN, GROUP_NAME_MAX, convInfo, dmConv, fold, getActiveConv, listTime, onActiveConv, personName, pollShare,
  pollTotal, previewOf, typingText,
} from './socialConvModel';
import { groupErrorMessage } from './socialChat';
import { t } from '../i18n';

type SocialState = ReturnType<typeof store.getState>;
type ConvInfo = NonNullable<ReturnType<typeof convInfo>>;
type Poll = { question: string; options: { label: string; votes: number }[] };

/** Boîte « Nouveau groupe » : nom (≤ 40) et 2 à 19 amis. Ouvre le groupe créé. */
function openGroupDialog(opener: HTMLElement, toast: ((m: string) => void) | undefined) {
  let nameEl: HTMLInputElement | null = null;
  const picked = new Set<string>();
  openDialog({
    title: t('Nouveau groupe'), confirmLabel: t('Créer le groupe'), opener,
    build(body, ctl) {
      const input: HTMLInputElement = h('input', 'cvd-input', null, { type: 'text', maxlength: GROUP_NAME_MAX, placeholder: t('Nom du groupe (ex. Ciné du dimanche)'), 'aria-label': t('Nom du groupe') });
      nameEl = input;
      body.append(input);
      const hint = h('p', 'cvd-hint', '');
      const list = h('div', 'cvd-people', null, { role: 'group', 'aria-label': t('Amis à ajouter') });
      const s = store.getState();
      const people = [...s.friends, ...s.household];
      const check = () => {
        const n = picked.size;
        hint.textContent = t('{n} ami{v} choisi{v} (de {GROUP_MEMBERS_MIN} à {GROUP_MEMBERS_MAX})', { n, v: (n > 1 ? 's' : ''), GROUP_MEMBERS_MIN, GROUP_MEMBERS_MAX });
        ctl.setValid(input.value.trim() !== '' && n >= GROUP_MEMBERS_MIN && n <= GROUP_MEMBERS_MAX);
      };
      if (!people.length) list.append(h('p', 'cvd-hint', t('Ajoute d’abord des amis pour créer un groupe.')));
      for (const f of people) {
        const label = h('label', 'cvd-person');
        const cb = h('input', null, null, { type: 'checkbox' });
        cb.addEventListener('change', () => {
          if (cb.checked) picked.add(f.pid);
          else picked.delete(f.pid);
          check();
        });
        label.append(cb, avatarEl({ name: f.handle.name, avatarColor: f.avatarColor, avatar: f.avatar }, 28), h('span', null, f.nickname || f.handle.name));
        list.append(label);
      }
      body.append(list, hint);
      input.addEventListener('input', check);
      check();
    },
    onConfirm: async () => {
      let conv;
      try { conv = await store.createGroup((nameEl as HTMLInputElement).value.trim(), [...picked]); } catch (e) {
        throw new Error(groupErrorMessage(e, (pid: string) => personName(pid, store.getState())));
      }
      if (toast) toast(t('Groupe créé.'));
      openConversation(conv.conv);
    },
  });
}

/** Avatar de ligne : un avatar pour un ami, deux avatars superposés pour un groupe. */
function rowAvatar(inf: ConvInfo) {
  if (inf.kind === 'dm') return avatarEl({ name: inf.name, avatarColor: inf.avatarColor, avatar: inf.avatar }, 42, inf.known ? inf.status : '');
  const wrap = h('span', 'cv-stack is-list', null, { 'aria-hidden': 'true' });
  inf.members.slice(0, 2).forEach((m: { handle: { name: string }; avatarColor?: string; avatar?: string }, i: number) => {
    const a = avatarEl({ name: m.handle.name, avatarColor: m.avatarColor, avatar: m.avatar }, 28);
    a.classList.add(i === 0 ? 'is-a' : 'is-b');
    wrap.append(a);
  });
  if (!inf.members.length) wrap.append(avatarEl({ name: inf.name }, 28));
  return wrap;
}

function miniPoll(poll: Poll) {
  const box = h('div', 'cvl-poll', null, { role: 'group', 'aria-label': t('Sondage : {question}', { question: poll.question }) });
  box.append(h('div', 'cvl-poll-q', t('Sondage · {question}', { question: poll.question })));
  for (const o of poll.options.slice(0, 3)) {
    const row = h('div', 'cvl-poll-o');
    const bar = h('span', 'cvl-poll-bar');
    bar.style.width = pollShare(poll, o) + '%';
    row.append(bar, h('span', 'cvl-poll-l', o.label), h('b', null, String(o.votes)));
    box.append(row);
  }
  if (pollTotal(poll) === 0) box.append(h('div', 'cvl-poll-hint', t('Aucun vote pour l’instant')));
  return box;
}

/** `el` : conteneur de l'onglet. Renvoie la fonction de nettoyage. */
export function renderConversationList(el: HTMLElement, deps: { toast?: (m: string) => void } = {}): () => void {
  el.textContent = '';
  const wrap = h('div', 'cvl');
  const bar = h('div', 'cvl-bar');
  const search = h('input', 'cvl-search', null, { type: 'search', placeholder: t('Rechercher une discussion'), 'aria-label': t('Rechercher une discussion'), autocomplete: 'off' });
  const addBtn = iconBtn('cvl-add', t('Nouveau groupe'), SVG.plus, () => openGroupDialog(addBtn, deps.toast));
  bar.append(search, addBtn);
  const list = h('ul', 'cvl-list', null, { 'aria-label': t('Discussions') });
  wrap.append(bar, list);
  el.append(wrap);

  let alive = true;
  let query = '';
  let timer: ReturnType<typeof setInterval> | null = null;
  let sig = '';

  function entries(s: SocialState) {
    const out: ConvInfo[] = [];
    for (const c of s.conversations) { const inf = convInfo(dmConv(c.pid), s); if (inf) out.push(inf); }
    for (const g of s.groups) { const inf = convInfo(g.conv, s); if (inf) out.push(inf); }
    out.sort((a, b) => (b.last ? b.last.createdAt : 0) - (a.last ? a.last.createdAt : 0));
    return out;
  }

  function item(inf: ConvInfo, s: SocialState) {
    const li = h('li', 'cvl-item');
    const typing = store.typingPids(s, inf.conv).filter((p) => !s.me || p !== s.me.pid);
    const unread = inf.unread > 0;
    const b = h('button', 'cvl-row' + (getActiveConv() === inf.conv ? ' is-active' : ''), null, { type: 'button' });
    b.setAttribute('aria-label', inf.name + (unread ? t(', {unread} message{v} non lu', { unread: inf.unread, v: (inf.unread > 1 ? 's' : '') }) + (inf.unread > 1 ? 's' : '') : ''));
    b.append(rowAvatar(inf));
    const mid = h('div', 'cvl-mid');
    const top = h('div', 'cvl-top');
    const name = h('b', 'cvl-name', inf.name);
    if (inf.kind === 'dm' && inf.household) name.append(h('span', 'cvl-home', ' ' + t('· foyer')));
    top.append(name, h('span', 'cvl-time' + (unread ? ' is-unread' : ''), inf.last ? listTime(inf.last.createdAt) : ''));
    const names = typing.map((p) => (inf.kind === 'group' ? (inf.members.find((m: { pid: string }) => m.pid === p) || { handle: { name: t('Quelqu’un') } }).handle.name : inf.name));
    const prev = h('div', 'cvl-prev' + (unread ? ' is-unread' : '') + (typing.length ? ' is-typing' : ''), typing.length ? typingText(names) : previewOf(inf, s));
    mid.append(top, prev);
    b.append(mid);
    if (unread) b.append(h('span', 'cvl-dot', null, { 'aria-hidden': 'true' }));
    b.addEventListener('click', () => openConversation(inf.conv));
    li.append(b);
    if (inf.kind === 'group' && inf.last && inf.last.kind === 'poll' && inf.last.poll && !inf.last.poll.closed) li.append(miniPoll(inf.last.poll));
    return li;
  }

  function paint(s = store.getState(), force = false) {
    if (!alive) return;
    const q = fold(query.trim());
    const all = entries(s);
    const shown = q ? all.filter((i) => fold(i.name).includes(q)) : all;
    // Recherche : les amis sans discussion proposent d'en commencer une.
    const fresh = q
      ? [...s.friends, ...s.household].filter((f) => !all.some((i) => i.conv === dmConv(f.pid)) && fold(f.nickname || f.handle.name).includes(q))
      : [];
    const next = [q, getActiveConv(), ...shown.map((i) => [i.conv, i.name, i.unread, i.last && i.last.id, i.last && i.last.poll ? JSON.stringify(i.last.poll.options.map((o: { votes: number }) => o.votes)) : '', store.typingPids(s, i.conv).join(','), i.kind === 'dm' ? i.status : '', i.kind === 'dm' ? i.avatarColor : ''].join('~')), ...fresh.map((f) => f.pid)].join('|');
    if (!force && next === sig) return;
    sig = next;
    list.textContent = '';
    for (const inf of shown) list.append(item(inf, s));
    for (const f of fresh) {
      const li = h('li', 'cvl-item');
      const b = h('button', 'cvl-row', null, { type: 'button' });
      b.append(avatarEl({ name: f.nickname || f.handle.name, avatarColor: f.avatarColor, avatar: f.avatar }, 42, f.status));
      const mid = h('div', 'cvl-mid');
      mid.append(h('b', 'cvl-name', f.nickname || f.handle.name), h('div', 'cvl-prev', t('Nouvelle discussion')));
      b.append(mid);
      b.addEventListener('click', () => openConversation(dmConv(f.pid)));
      li.append(b);
      list.append(li);
    }
    if (!shown.length && !fresh.length) {
      list.append(h('li', 'cvl-empty', q ? t('Aucune discussion ne correspond.') : t('Aucune discussion pour l’instant. Choisis un ami dans l’onglet Amis pour lui écrire.')));
    }
  }

  search.addEventListener('input', () => { query = search.value; paint(store.getState(), true); });
  search.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape' && search.value) { e.stopPropagation(); search.value = ''; query = ''; paint(store.getState(), true); }
  });
  const unsub = store.subscribe((s) => paint(s));
  const unActive = onActiveConv(() => paint(store.getState()));
  // La saisie expire sans événement du store : un contrôle léger la retire.
  timer = setInterval(() => paint(store.getState()), 2000);
  paint(store.getState(), true);

  return () => {
    alive = false;
    unsub();
    unActive();
    if (timer) clearInterval(timer);
    el.textContent = '';
  };
}

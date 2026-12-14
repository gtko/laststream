/* Discussions Social v3 (lot F3) : contenu d'une discussion (en-tête, messages, saisie), identique dans la fenêtre ancrée
 * (bureau) et dans le plein écran mobile. `createThread` renvoie { el, update, focus, destroy } ; le gestionnaire
 * (socialConv.js) l'alimente avec l'état du store, sans abonnement propre côté contenu. Entrée envoie, Échap ferme (d'abord
 * le panneau ouvert, puis la discussion). Tout texte passe par textContent. */
// Fenêtres de conversation : styles chargés avec elles (hors démarrage).
import '../styles/convwin.css';
import * as store from '../data/socialStore';
import { createWatchWithHandler, playAt } from '../data/watchWith';
import { userStore } from '../data/userStore';
import { posterPathOf } from '../data/serverUserStore';
import { inviteToParty, openPartyLobby, openShareDialog } from './socialHooks';
import { groupErrorMessage, reactionErrorMessage, sendErrorMessage } from './socialChat';
import { openDialog } from './socialConvDialog';
import { SVG, avatarEl, h, iconBtn, messageRow } from './socialConvDom';
import type { MessageCtx } from './socialConvDom';
import type { ConvMessage, GroupConvInfo } from './socialConvModel';
import type { Json } from '../data/lt';
import type { PlaybackDeps } from '../data/watchWith';
import {
  EMOJI_TABS, GROUP_MEMBERS_MAX, GROUP_NAME_MAX, POLL_OPTIONS_MAX, POLL_OPTIONS_MIN, POLL_OPTION_MAX, POLL_QUESTION_MAX, authorName, convInfo, loadRecentEmojis,
  messageText, personName, pushRecentEmoji, timeline, typingText, watchingLine,
} from './socialConvModel';
import { t as tr, intlLocale } from '../i18n';

const PAGE = 30;
const NEAR_BOTTOM_PX = 48;
const LONG_PRESS_MS = 450;
const TICK_MS = 2000;
const HEART_COUNT_FROM = 900;

/** Brouillons gardés quand on réduit puis rouvre une discussion (par conversation, en mémoire). */
const drafts = new Map<string, string>();

/** Entrée d'un menu contextuel. */
interface MenuItem { label: string; run: () => void }
interface ThreadOpts {
  conv: string; mode: 'window' | 'sheet'; deps: { launch: (...a: never[]) => unknown; toast: (m: string) => unknown };
  onClose: () => void; onMinimize?: () => void;
}

const errText = (err: unknown) => sendErrorMessage(err);

/**
 * @param {{ conv: string, mode: 'window'|'sheet', deps: { launch: Function, toast: (m: string) => void },
 *   onClose: () => void, onMinimize?: () => void }} o
 */
export function createThread(o: ThreadOpts) {
  const { conv, mode, deps } = o;
  /** Lecture : le lanceur du gestionnaire (socialConv) sert aussi à playAt. */
  const playDeps = deps as unknown as PlaybackDeps;
  const mobile = mode === 'sheet';
  const isGroup = conv.startsWith('g:');
  let alive = true;
  let loading = true;
  let loadFailed = false;
  let hasMore = false;
  let painted = false;
  let lastSig: string | null = null;
  let lastNewest: string | null = null;
  let lastOldest: string | null = null;
  let sending = false;
  let marking = false;
  let markOff = false;
  let barFor: string | null = null;
  let replyTo: ConvMessage | null = null;
  let lastState = store.getState();

  const el = h('section', 'cvw-panel' + (mobile ? ' is-sheet' : ''));
  const head = h('header', 'cvw-head');
  const log = h('div', 'cvw-log', null, { role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions' });
  const more = h('button', 'cvm-btn cvw-more', tr('Messages précédents'), { type: 'button' });
  const status = h('p', 'cvw-status', '', { role: 'status' });
  const replyBar = h('div', 'cvw-replybar');
  replyBar.hidden = true;
  const sugg = h('div', 'cvw-sugg');
  const form = h('form', 'cvw-form');
  form.noValidate = true;
  const plusBtn = iconBtn('cvw-ico', tr('Partager un titre ou un moment, créer un sondage'), SVG.plus);
  plusBtn.setAttribute('aria-haspopup', 'menu');
  const input = h('input', 'cvw-input', null, { type: 'text', name: 'text', autocomplete: 'off', 'aria-label': tr('Message'), enterkeyhint: 'send' });
  const emojiBtn = iconBtn('cvw-ico', tr('Emojis'), SVG.smile);
  emojiBtn.setAttribute('aria-expanded', 'false');
  const sendBtn = iconBtn('cvw-ico is-send', tr('Envoyer'), SVG.send);
  sendBtn.type = 'submit';
  const count = h('span', 'cvw-count', '');
  count.hidden = true;
  form.append(plusBtn, input, count, emojiBtn, sendBtn);
  const panelHost = h('div', 'cvw-emoji-host');
  panelHost.hidden = true;
  el.append(head, log, status, replyBar, sugg, form, panelHost);

  let menu: HTMLElement | null = null;
  const info = () => convInfo(conv, lastState);
  const myPid = () => (lastState.me ? lastState.me.pid : '');
  const listOf = (s = lastState) => s.threads[conv] || [];
  const byId = (id: string) => listOf().find((m) => m.id === id);
  const setStatus = (text: string, tone?: string) => {
    status.textContent = text || '';
    if (tone) status.dataset.tone = tone;
    else delete status.dataset.tone;
  };

  // ---------- En-tête ----------
  let headSig = '';
  function paintHead() {
    const inf = info();
    const watching = inf && inf.kind === 'dm' ? watchingLine(inf.watching) : '';
    let sub;
    if (!inf) sub = '';
    else if (inf.kind === 'group') sub = inf.members.length + 1 + ' membres';
    // Ni ami ni foyer : pas de présence connue, donc pas de « Hors ligne » trompeur.
    else sub = watching || (!inf.known ? '' : inf.status === 'offline' ? tr('Hors ligne') : tr('En ligne'));
    const name = inf ? inf.name : tr('Discussion');
    const shownStatus = inf && inf.known ? inf.status : '';
    const avatars = inf && inf.kind === 'group' ? inf.members.slice(0, 2).map((m) => (m.avatar || '') + (m.avatarColor || '')).join(',') : inf && inf.avatar;
    const sig = [conv, name, inf && inf.tag, sub, inf && inf.avatarColor, avatars, shownStatus, !!watching, mobile, inf && inf.owner, inf && inf.kind === 'group' ? inf.members.length : ''].join('|');
    if (sig === headSig) return;
    headSig = sig;
    head.textContent = '';
    el.setAttribute('aria-label', tr('Discussion avec {name}', { name }));
    if (mobile) head.append(iconBtn('cvw-ico is-big', tr('Retour'), SVG.back, () => o.onClose()));
    if (inf && inf.kind === 'group') head.append(groupAvatars(inf));
    else head.append(avatarEl(inf ? { name, avatarColor: inf.avatarColor, avatar: inf.avatar } : { name }, mobile ? 38 : 36, shownStatus));
    const who = h('div', 'cvw-who');
    const title = h('div', 'cvw-name', name);
    if (inf && inf.tag && !mobile) title.append(h('span', 'cvw-tag', '#' + inf.tag));
    const subEl = h('div', 'cvw-sub' + (watching ? ' is-watching' : ''), sub);
    subEl.dataset.sub = '';
    who.append(title, subEl);
    head.append(who);
    if (mobile) {
      if (watching) {
        const w = iconBtn('cvw-ico is-big is-accent', tr('Regarder avec {name}', { name }), SVG.playL, () => watchWith());
        head.append(w);
      }
      const more2 = iconBtn('cvw-ico is-big', tr('Plus d’actions'), SVG.more, (e) => openMenu(e.currentTarget as HTMLElement, headerActions()));
      more2.setAttribute('aria-haspopup', 'menu');
      head.append(more2);
    } else {
      if (inf && inf.kind === 'dm') head.append(iconBtn('cvw-ico', tr('Lancer une watch party avec {name}', { name }), SVG.party, () => inviteToParty(inf.pid)));
      if (inf && inf.kind === 'group') {
        const grp = iconBtn('cvw-ico', tr('Actions du groupe'), SVG.more, (e) => openMenu(e.currentTarget as HTMLElement, headerActions()));
        grp.setAttribute('aria-haspopup', 'menu');
        head.append(grp);
      }
      if (o.onMinimize) head.append(iconBtn('cvw-ico', tr('Réduire'), SVG.min, () => o.onMinimize!()));
      head.append(iconBtn('cvw-ico', tr('Fermer la discussion'), SVG.close, () => o.onClose()));
    }
  }

  function groupAvatars(inf: GroupConvInfo) {
    const wrap = h('span', 'cv-stack', null, { 'aria-hidden': 'true' });
    const ms = inf.members.slice(0, 2);
    ms.forEach((m, i) => {
      const a = avatarEl({ name: m.handle.name, avatarColor: m.avatarColor, avatar: m.avatar }, 26);
      a.classList.add(i === 0 ? 'is-a' : 'is-b');
      wrap.append(a);
    });
    return wrap;
  }

  function watchWith() {
    const inf = info();
    if (inf && inf.kind === 'dm') createWatchWithHandler(playDeps)(inf.friend);
  }

  function headerActions() {
    const inf = info();
    const acts: MenuItem[] = [];
    if (inf && inf.kind === 'dm') acts.push({ label: tr('Proposer une watch party'), run: () => inviteToParty(inf.pid) });
    acts.push({ label: tr('Créer un sondage'), run: () => openPollDialog() });
    acts.push({ label: tr('Partager un titre'), run: () => openShareDialog({ media: null, conv }) });
    if (inf && inf.kind === 'group') {
      // Renommer et changer les membres : réservé au propriétaire. Quitter : pour tous.
      if (inf.owner) {
        acts.push({ label: tr('Renommer le groupe'), run: () => openRenameDialog(inf) });
        acts.push({ label: tr('Gérer les membres'), run: () => openMembersDialog(inf) });
      }
      acts.push({ label: tr('Quitter le groupe'), run: () => (inf.owner ? openLeaveDialog(inf) : leaveNow(inf)) });
    }
    return acts;
  }

  // ---------- Groupe : renommer, membres, quitter ----------
  const nameOfPid = (pid: string) => personName(pid, store.getState());
  const groupError = (e: unknown) => groupErrorMessage(e, nameOfPid);

  function leaveNow(inf: GroupConvInfo) {
    return store.leaveGroup(inf.id).then(() => o.onClose(), (e) => deps.toast(groupError(e)));
  }

  /** Le propriétaire est prévenu : en partant, la propriété passe au plus ancien membre. */
  function openLeaveDialog(inf: GroupConvInfo) {
    openDialog({
      title: tr('Quitter le groupe'), confirmLabel: tr('Quitter le groupe'), opener: plusBtn,
      build(body, ctl) {
        body.append(h('p', 'cvd-hint', tr('Tu es le propriétaire de « {name} ». En partant, la propriété passe au plus ancien membre du groupe.', { name: inf.name })));
        ctl.setValid(true);
      },
      onConfirm: async () => {
        try { await store.leaveGroup(inf.id); } catch (e) { throw new Error(groupError(e)); }
        o.onClose();
      },
    });
  }

  function openRenameDialog(inf: GroupConvInfo) {
    let nameEl: HTMLInputElement | null = null;
    openDialog({
      title: tr('Renommer le groupe'), confirmLabel: tr('Renommer'), opener: plusBtn,
      build(body, ctl) {
        nameEl = h('input', 'cvd-input', null, { type: 'text', maxlength: GROUP_NAME_MAX, 'aria-label': tr('Nom du groupe') });
        nameEl.value = inf.name;
        body.append(nameEl);
        const check = () => { const v = nameEl!.value.trim(); ctl.setValid(v !== '' && v !== inf.name); };
        nameEl!.addEventListener('input', check);
        check();
      },
      onConfirm: async () => {
        try { await store.updateGroup(inf.id, { name: nameEl!.value.trim() }); } catch (e) { throw new Error(groupError(e)); }
      },
    });
  }

  /** Cases cochées = membres du groupe : décocher retire, cocher un ami l'ajoute. Les personnes qui ne sont ni amis ni foyer n'ont que leur nom. */
  function openMembersDialog(inf: GroupConvInfo) {
    const s = store.getState();
    const current = new Set(inf.members.map((m) => m.pid));
    const picked = new Set<string>(current);
    const people: Json[] = [...inf.members];
    for (const f of [...s.friends, ...s.household]) if (!current.has(f.pid) && f.pid !== myPid()) people.push(f);
    openDialog({
      title: tr('Membres du groupe'), confirmLabel: tr('Enregistrer'), opener: plusBtn,
      build(body, ctl) {
        const hint = h('p', 'cvd-hint', '');
        const list = h('div', 'cvd-people', null, { role: 'group', 'aria-label': tr('Membres du groupe') });
        const check = () => {
          const n = picked.size;
          const changed = people.some((p) => picked.has(p.pid) !== current.has(p.pid));
          hint.textContent = tr('{n} autre{v} membre{v} (jusqu’à {GROUP_MEMBERS_MAX})', { n, v: (n > 1 ? 's' : ''), GROUP_MEMBERS_MAX });
          ctl.setValid(changed && n >= 1 && n <= GROUP_MEMBERS_MAX);
        };
        for (const f of people) {
          const label = h('label', 'cvd-person');
          const cb = h('input', null, null, { type: 'checkbox' });
          cb.checked = picked.has(f.pid);
          cb.addEventListener('change', () => { if (cb.checked) picked.add(f.pid); else picked.delete(f.pid); check(); });
          label.append(cb, avatarEl({ name: f.handle.name, avatarColor: f.avatarColor, avatar: f.avatar }, 28), h('span', null, f.nickname || f.handle.name));
          list.append(label);
        }
        body.append(list, hint);
        check();
      },
      onConfirm: async () => {
        const add = [...picked].filter((p) => !current.has(p));
        const remove = [...current].filter((p) => !picked.has(p));
        try {
          await store.updateGroup(inf.id, { ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) });
        } catch (e) { throw new Error(groupError(e)); }
      },
    });
  }

  // ---------- Menu contextuel simple ----------
  function closeMenu() {
    if (menu) { menu.remove(); menu = null; }
    plusBtn.setAttribute('aria-expanded', 'false');
  }
  function openMenu(anchor: HTMLElement, items: MenuItem[]) {
    const was = menu && menu.dataset.for === (anchor.getAttribute('aria-label') || '');
    closeMenu();
    if (was) return;
    menu = h('div', 'cvw-menu', null, { role: 'menu', 'data-for': anchor.getAttribute('aria-label') || '' });
    for (const it of items) {
      const b = h('button', 'cvw-menu-it', it.label, { type: 'button', role: 'menuitem' });
      b.addEventListener('click', () => { closeMenu(); it.run(); });
      menu.append(b);
    }
    menu.addEventListener('keydown', (e) => {
      const bs = Array.from(menu!.querySelectorAll('button'));
      const i = bs.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length]!.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length]!.focus(); }
    });
    el.append(menu);
    if (anchor === plusBtn) plusBtn.setAttribute('aria-expanded', 'true');
    const first = menu.querySelector('button');
    if (first) first.focus();
  }

  // ---------- Sondage ----------
  function openPollDialog() {
    openDialog({
      title: tr('Nouveau sondage'), confirmLabel: tr('Envoyer le sondage'), opener: plusBtn,
      build(body, ctl) {
        const q = h('input', 'cvd-input', null, { type: 'text', maxlength: POLL_QUESTION_MAX, placeholder: tr('Question (ex. film de dimanche)'), 'aria-label': tr('Question du sondage') });
        body.append(q);
        const optsBox = h('div', 'cvd-opts');
        body.append(optsBox);
        const add = h('button', 'cvm-btn', tr('+ Ajouter une option'), { type: 'button' });
        body.append(add);
        const fields: HTMLInputElement[] = [];
        const check = () => {
          const filled = fields.filter((f) => f.value.trim() !== '').length;
          ctl.setValid(q.value.trim() !== '' && filled >= POLL_OPTIONS_MIN);
          add.hidden = fields.length >= POLL_OPTIONS_MAX;
        };
        const addField = () => {
          const f = h('input', 'cvd-input', null, { type: 'text', maxlength: POLL_OPTION_MAX, placeholder: tr('Option') + ' ' + (fields.length + 1), 'aria-label': tr('Option') + ' ' + (fields.length + 1) });
          f.addEventListener('input', check);
          fields.push(f);
          optsBox.append(f);
          check();
          return f;
        };
        addField();
        addField();
        add.addEventListener('click', () => addField().focus());
        q.addEventListener('input', check);
        pollData = { q, fields };
      },
      onConfirm: async () => {
        const { q, fields } = pollData!;
        const options = fields.map((f) => f.value.trim()).filter(Boolean);
        try {
          await store.sendToConv(conv, { kind: 'poll', poll: { question: q.value.trim(), options } });
        } catch (e) { throw new Error(errText(e)); }
      },
    });
  }
  let pollData: { q: HTMLInputElement; fields: HTMLInputElement[] } | null = null;

  // ---------- Actions des messages ----------
  const act: MessageCtx['act'] = {
    read(t, opener) {
      if (t.type === 'series') { location.hash = '#/tv/' + t.tmdbId; return; }
      playAt(playDeps, { type: 'movie', tmdbId: t.tmdbId, title: t.title }, 0, opener);
    },
    inList(t) {
      try { return userStore.inLibrary((t.type === 'series' ? 'tv' : 'movie') + ':' + t.tmdbId); } catch { return false; }
    },
    addToList(t, opener) {
      try {
        const p = t.poster ? posterPathOf(t.poster) || (t.poster.startsWith('/') ? t.poster : '') : '';
        userStore.toggleLibrary({ id: String(t.tmdbId), type: t.type === 'series' ? 'tv' : 'movie', title: t.title, poster: p, year: t.year ? String(t.year) : '' } as Json);
        deps.toast(tr('{title} est dans ta liste.', { title: t.title }));
        repaintLog(true);
      } catch { deps.toast(tr('Impossible d’ajouter à ta liste.')); }
      if (opener && opener.isConnected) opener.blur();
    },
    playMoment(mo, opener) {
      playAt(playDeps, { type: mo.type, tmdbId: mo.tmdbId, title: mo.title, season: mo.season, episode: mo.episode }, typeof mo.pos === 'number' ? mo.pos : 0, opener, typeof mo.end === 'number' ? mo.end : undefined);
    },
    joinParty(id) { openPartyLobby(id); },
    react(m, emoji) {
      barFor = null;
      // Refus (409 trop d'emojis, 429, 403 / 404) : l'état affiché reste celui du serveur (aucune réaction fantôme), toast discret.
      store.react(conv, m.id, emoji).catch((e) => {
        deps.toast(reactionErrorMessage(e));
        if (alive) { lastState = store.getState(); repaintLog(true); }
      });
      repaintLog(true);
    },
    vote(m, optionId) {
      if (!m.poll) return;
      store.vote(conv, m.poll.id, optionId).catch((e) => deps.toast(errText(e)));
    },
    reply(m) {
      barFor = null;
      replyTo = m;
      paintReply();
      repaintLog(true);
      input.focus();
    },
    toggleBar(m) {
      barFor = barFor === m.id ? null : m.id;
      repaintLog(true);
    },
  };

  function paintReply() {
    replyBar.textContent = '';
    replyBar.hidden = !replyTo;
    if (!replyTo) return;
    const inf = info();
    const t = h('div', 'cvw-reply-t');
    t.append(h('b', null, tr('Réponse à {from}', { from: authorName(replyTo.from, inf, lastState) })), h('span', null, messageText(replyTo)));
    replyBar.append(t, iconBtn('cvw-ico', tr('Annuler la réponse'), SVG.close, () => { replyTo = null; paintReply(); input.focus(); }));
  }

  // ---------- Messages ----------
  function seenInfo(list: ConvMessage[], me: string) {
    if (isGroup) return null;
    const last = list[list.length - 1];
    if (!last || last.from !== me) return null;
    const pid = conv.slice(3);
    const v2 = (lastState.messages[pid] || []).find((x: Json) => x.id === last.id);
    const at = last.readAt || (v2 && v2.readAt);
    return at ? at : null;
  }

  function typingNames() {
    const me = myPid();
    return store.typingPids(lastState, conv).filter((p) => p !== me).map((p) => authorName(p, info(), lastState));
  }

  function logSig(list: ConvMessage[]) {
    const parts = list.map((m) => [
      m.id, m.readAt ? 1 : 0,
      (m.reactions || []).map((r) => r.emoji + r.count + (r.mine ? 'm' : '')).join(','),
      m.poll ? m.poll.options.map((x) => x.votes + (x.mine ? 'm' : '')).join('.') + (m.poll.closed ? 'c' : '') : '',
    ].join(':'));
    return parts.join('|') + '#' + barFor + '#' + (replyTo ? replyTo.id : '') + '#' + loading + '#' + typingNames().join(',') + '#' + seenInfo(list, myPid());
  }

  function repaintLog(force: boolean) {
    const list = listOf();
    const sig = logSig(list);
    if (!force && painted && sig === lastSig) return;
    const me = myPid();
    const dist = log.scrollHeight - log.scrollTop;
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight <= NEAR_BOTTOM_PX;
    const newest = list.length ? list[list.length - 1]!.id : null;
    const oldest = list.length ? list[0]!.id : null;
    const first = !painted;
    const appended = !first && newest !== lastNewest;
    const prepended = !first && !appended && oldest !== lastOldest;
    const last = list[list.length - 1];
    const ctx = { me, info: info(), s: lastState, byId, act, barFor, mobile };

    log.textContent = '';
    log.append(more);
    more.hidden = !(hasMore || loadFailed);
    more.disabled = loading;
    more.textContent = loadFailed ? tr('Réessayer le chargement') : tr('Messages précédents');
    if (!list.length) {
      if (!loading) log.append(h('p', 'cvw-empty', tr('Aucun message pour l’instant. Écris le premier !')));
    } else {
      for (const it of timeline(list)) {
        if (it.day) log.append(h('div', 'cvm-day', it.day));
        else log.append(withLongPress(messageRow(it.msg!, ctx), it.msg!));
      }
    }
    const seenAt = seenInfo(list, me);
    if (seenAt) log.append(h('div', 'cvm-seen', 'Vu · ' + new Date(seenAt).toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' })));
    const names = typingNames();
    if (names.length) {
      const t = h('div', 'cvm-typing');
      const dots = h('span', 'cvm-dots', null, { 'aria-hidden': 'true' });
      dots.append(h('i'), h('i'), h('i'));
      t.append(dots, h('span', null, typingText(names)));
      log.append(t);
    }
    lastSig = sig;
    lastNewest = newest;
    lastOldest = oldest;
    painted = true;
    if (first || (appended && (nearBottom || (last && last.from === me)))) log.scrollTop = log.scrollHeight;
    else if (prepended) log.scrollTop = log.scrollHeight - dist;
    else if (!force || nearBottom) log.scrollTop = nearBottom ? log.scrollHeight : log.scrollTop;
  }

  /** Appui long (toucher) ou clic droit : barre de réactions. */
  function withLongPress(row: HTMLElement, m: ConvMessage) {
    if (!mobile) return row;
    let timer: number | null = null;
    const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
    row.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest('button, a, input')) return;
      cancel();
      timer = window.setTimeout(() => { timer = null; act.toggleBar(m); }, LONG_PRESS_MS);
    });
    ['pointerup', 'pointercancel', 'pointermove', 'pointerleave'].forEach((t) => row.addEventListener(t, cancel));
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); act.toggleBar(m); });
    return row;
  }

  // ---------- Chargement ----------
  async function loadFirst() {
    loading = true;
    loadFailed = false;
    repaintLog(true);
    try {
      const p = [store.loadThread(conv, { limit: PAGE })];
      // Cache v2 des messages directs : il reçoit les accusés « lu » en direct (Vu).
      if (!isGroup) p.push(store.loadMessages(conv.slice(3), { limit: PAGE }).catch(() => []));
      const [merged] = await Promise.all(p);
      hasMore = merged.length >= PAGE;
    } catch {
      loadFailed = true;
    }
    loading = false;
    if (!alive) return;
    setStatus(loadFailed ? tr('Messages indisponibles pour le moment.') : '', loadFailed ? 'error' : '');
    lastState = store.getState();
    repaintLog(true);
  }

  async function loadOlder() {
    const list = listOf();
    if (loading || !list.length) return;
    loading = true;
    more.disabled = true;
    const prev = list.length;
    try {
      const merged = await store.loadThread(conv, { before: list[0]!.createdAt, limit: PAGE });
      hasMore = merged.length > prev;
    } catch {
      hasMore = true;
      if (alive) deps.toast(tr('Messages précédents indisponibles pour le moment.'));
    }
    loading = false;
    if (!alive) return;
    lastState = store.getState();
    repaintLog(true);
  }

  function markNow() {
    if (marking || markOff) return;
    marking = true;
    Promise.resolve()
      .then(() => store.markConvRead(conv))
      .catch(() => { markOff = true; })
      .finally(() => { marking = false; });
  }
  const visible = () => alive && el.isConnected && !el.closest('[hidden]');
  const unreadNow = () => {
    const inf = info();
    return inf ? inf.unread : 0;
  };

  // ---------- Saisie ----------
  function updateForm() {
    const n = Array.from(input.value.trim()).length;
    const over = n > store.MESSAGE_MAX;
    count.hidden = n < HEART_COUNT_FROM;
    count.textContent = n + ' / ' + store.MESSAGE_MAX;
    count.classList.toggle('is-over', over);
    sendBtn.disabled = sending || n === 0 || over;
    drafts.set(conv, input.value);
  }

  async function sendText() {
    const text = input.value.trim();
    if (sending || !text) return;
    if (Array.from(text).length > store.MESSAGE_MAX) {
      setStatus(tr('Message trop long : {MESSAGE_MAX} caractères au maximum.', { MESSAGE_MAX: store.MESSAGE_MAX }), 'error');
      return;
    }
    sending = true;
    setStatus('');
    updateForm();
    try {
      await store.sendToConv(conv, { kind: 'text', body: text, ...(replyTo ? { replyTo: replyTo.id } : {}) });
      if (input.value.trim() === text) input.value = '';
      drafts.delete(conv);
      replyTo = null;
      paintReply();
    } catch (err) {
      if (alive) setStatus(errText(err), 'error');
    }
    sending = false;
    if (alive) {
      updateForm();
      lastState = store.getState();
      repaintLog(true);
      if (!mobile) input.focus();
    }
  }

  // ---------- Emojis ----------
  let emojiOpen = false;
  let emojiTab = 'recent';
  function paintEmoji() {
    panelHost.textContent = '';
    panelHost.hidden = !emojiOpen;
    emojiBtn.setAttribute('aria-expanded', emojiOpen ? 'true' : 'false');
    if (!emojiOpen) return;
    const tabs = h('div', 'cvw-etabs', null, { role: 'tablist' });
    for (const t of EMOJI_TABS) {
      const b = h('button', 'cvw-etab' + (t.id === emojiTab ? ' is-on' : ''), t.label, { type: 'button', role: 'tab', 'aria-selected': t.id === emojiTab ? 'true' : 'false' });
      b.addEventListener('click', () => { emojiTab = t.id; paintEmoji(); });
      tabs.append(b);
    }
    const grid = h('div', 'cvw-egrid', null, { role: 'group', 'aria-label': tr('Emojis') });
    const tab = EMOJI_TABS.find((t) => t.id === emojiTab) || EMOJI_TABS[0]!;
    const list = tab.id === 'recent' ? loadRecentEmojis() : tab.list;
    for (const em of list) {
      const b = h('button', 'cvw-eit', em, { type: 'button', 'aria-label': tr('Insérer {em}', { em }) });
      b.addEventListener('click', () => insertEmoji(em));
      grid.append(b);
    }
    panelHost.append(tabs, grid);
  }
  function insertEmoji(em: string) {
    const s = input.selectionStart ?? input.value.length;
    const e = input.selectionEnd ?? s;
    input.value = input.value.slice(0, s) + em + input.value.slice(e);
    const pos = s + em.length;
    try { input.setSelectionRange(pos, pos); } catch { /* champ non sélectionnable */ }
    pushRecentEmoji(em);
    updateForm();
    if (emojiTab === 'recent') paintEmoji();
    input.focus();
  }

  // ---------- Suggestions rapides (bureau) ----------
  let suggSig = '';
  function paintSugg() {
    if (mobile) { sugg.hidden = true; return; }
    const inf = info();
    const sig = inf ? [inf.kind, inf.name, !!inf.watching, inf.pid].join('|') : '';
    if (sig === suggSig) return;
    suggSig = sig;
    sugg.textContent = '';
    if (!inf) { sugg.hidden = true; return; }
    if (inf.kind === 'dm') {
      if (inf.watching) {
        const b = h('button', 'cvw-chip', null, { type: 'button' });
        b.innerHTML = SVG.play; // eslint-disable-line laststream/no-html-sink -- icône SVG constante
        b.append(tr('Regarder avec {name}', { name: inf.name }));
        b.addEventListener('click', watchWith);
        sugg.append(b);
      }
      const p = h('button', 'cvw-chip', null, { type: 'button' });
      p.innerHTML = SVG.party; // eslint-disable-line laststream/no-html-sink -- icône SVG constante
      p.append(tr('Proposer une watch party'));
      p.addEventListener('click', () => inviteToParty(inf.pid));
      sugg.append(p);
    } else {
      const p = h('button', 'cvw-chip', tr('Créer un sondage'), { type: 'button' });
      p.addEventListener('click', () => openPollDialog());
      sugg.append(p);
    }
    sugg.hidden = false;
  }

  // ---------- Événements ----------
  input.addEventListener('input', () => {
    updateForm();
    if (input.value.trim()) store.notifyTyping(conv);
  });
  form.addEventListener('submit', (e) => { e.preventDefault(); void sendText(); });
  more.addEventListener('click', () => { if (loadFailed) void loadFirst(); else void loadOlder(); });
  log.addEventListener('scroll', () => { if (log.scrollTop < 30 && hasMore && !loading && painted) void loadOlder(); });
  log.addEventListener('click', (e) => {
    if (barFor && !(e.target as Element).closest('.cvm-bar, .cvm-act')) { barFor = null; repaintLog(true); }
  });
  plusBtn.addEventListener('click', () => openMenu(plusBtn, [
    { label: tr('Partager un titre'), run: () => openShareDialog({ media: null, conv }) },
    { label: tr('Créer un sondage'), run: () => openPollDialog() },
  ]));
  emojiBtn.addEventListener('click', () => { emojiOpen = !emojiOpen; paintEmoji(); });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    if (menu) { closeMenu(); plusBtn.focus(); }
    else if (emojiOpen) { emojiOpen = false; paintEmoji(); emojiBtn.focus(); }
    else if (barFor) { barFor = null; repaintLog(true); }
    else if (replyTo) { replyTo = null; paintReply(); }
    else o.onClose();
  });

  const tick = setInterval(() => {
    if (!alive) return;
    lastState = store.getState();
    paintHead();
    const sub = head.querySelector('[data-sub]');
    const inf = info();
    if (sub && inf && inf.kind === 'dm' && inf.watching) sub.textContent = watchingLine(inf.watching);
    repaintLog(false);
  }, TICK_MS);

  input.value = drafts.get(conv) || '';

  // ---------- API ----------
  paintHead();
  paintSugg();
  updateForm();
  repaintLog(true);
  void loadFirst();
  if (visible() === false) { /* monté plus tard par le gestionnaire */ }

  return {
    el, conv,
    /** Nouvel état du store. */
    update(s: Json) {
      if (!alive) return;
      lastState = s;
      paintHead();
      paintSugg();
      repaintLog(false);
      if (visible() && unreadNow() > 0) markNow();
    },
    /** Appelé quand la discussion devient visible : lu tout de suite, focus sur la saisie (bureau). */
    activate() {
      lastState = store.getState();
      markNow();
      repaintLog(true);
      log.scrollTop = log.scrollHeight;
      if (!mobile) input.focus();
    },
    focus() { input.focus(); },
    destroy() {
      alive = false;
      clearInterval(tick);
      closeMenu();
      drafts.set(conv, input.value);
      el.remove();
    },
  };
}

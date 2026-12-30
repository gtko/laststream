import { relayableUrl } from '../relay/sourceUrl';
import { setPresenceMedia } from '../data/presenceV2';
import { deleteNote, getNotes, postNote, updateNote } from '../data/socialV2Api';
import { getHeatmap, getMissed } from '../data/socialV3Api';
import { cinemaOn, endCinema, getState as getSocialState, loadPrefs, onNote, onNoteRemoved, sendMessage as sendSocialMessage, setCinemaHidden, startCinema, subscribe as subscribeSocial } from '../data/socialStore';
import { isKidProfile } from '../data/auth';
import { partyBridge } from '../party/bridge';
import { partyReactLimit } from '../party/reactLimit';
import { knownMessages } from './messageBubble';
import { freshIncoming, handleNativeReact, handleNativeReply, handleNativeReplyText, nativeRoomOf, nativeSocialOf, partyReactMessageOf, roomViewers, toNativeMessage, toNativeNotes, watchingViewers } from './nativeSocial';
import { openShareDialog } from '../ui/socialHooks';
import { cinemaEndsOnTeardown, durationOf, filmEnded, friendsWatching, heatBars, hiddenElements, initialOf, isTouchLayout, menuSelection, remainingLabel, roomNames, startPolicy, toggleElement, untilFor } from './playbackSocial';
import { clusterNotes, crossing, liveFlashDue, mediaKey, rearmed, upsertNotes } from './notesTimeline';
import { seekTo } from './sessionActions';
import { canClip, openClip } from './sessionClip';
import { resolveMedia } from './sessionPlay';
import { S, notesAllowed } from './sessionState';
import { allSubtitleTracks } from './sessionTracks';
import { t as tr } from '../i18n';
import type { MediaRef, Note } from '../data/socialV2Api';
import type { CinemaElement, SocialState } from '../data/socialStore';
import type { CinemaDuration } from './playbackSocial';
import type { NativeReplyTextHandlers, NativeSocialHandlers } from './nativeSocial';
import type { SessionAdapter } from '../party/bridge';
import type { NativeEngine } from './engines';
import type { SourceView } from '../sources/info';
import type { NotesTimeline, PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';

const ui = (): PlayerUI => S.ui as PlayerUI;
const eng = (p: PlayerSession): PlayerEngine => p.engine as PlayerEngine;
interface PresenceMedia { type: 'movie' | 'series'; tmdbId: number; title: string; imdbId?: string; poster?: string; season?: number; episode?: number }
interface ReactInput { pos: number; kind: Note['kind']; body: string; also?: string | null }
type ApiError = { status?: number; code?: string } | null | undefined;


export function partyAdapter(p: PlayerSession | null = S.P): SessionAdapter | null {
  if (!p || p.addon) return null;
  return {
    req: p.req, cur: p.cur, view: p.view, poster: p.meta ? p.meta.poster : '', engine: p.engine,
    ready: !!(p.view && p.engine && p.mediaUrl && !p.failing && !p.resumeTimer && !p.reloading && !p.reopening),
    switching: !!p.partySwitch,
    relayUrl: () => (p.engine ? relayableUrl(p.mediaUrl, p.view ? p.view.stream : null) : null),
    sources: () => p.ranked || p.views || [],
    resolveUrl: (view, signal) => resolveRelayUrl(view as SourceView, signal),
    subtitle: () => partySubtitle(p),
  };
}

function partySubtitle(p: PlayerSession) {
  const s = p.subs;
  if (!s || !s.selectedId || s.native || !s.cues.length) return null;
  const track = allSubtitleTracks().find((t) => t.id === s.selectedId);
  return track ? { lang: track.lang, cues: s.cues } : null;
}

export async function resolveRelayUrl(view: SourceView, signal: AbortSignal): Promise<string | null> {
  const media = await resolveMedia(view, signal, false);
  return relayableUrl(media.url, view.stream);
}

export function presenceMediaOf(p: PlayerSession): PresenceMedia | null {
  if (p.addon) return null;
  const id = Number(p.req.id);
  if (!p.req.id || !Number.isFinite(id)) return null;
  const series = p.req.type === 'tv';
  const m: PresenceMedia = { type: series ? 'series' : 'movie', tmdbId: id, title: p.req.name || p.meta.title || '' };
  if (p.imdb) m.imdbId = p.imdb;
  if (p.meta.poster && p.meta.poster.startsWith('/')) m.poster = p.meta.poster;
  if (series && p.cur.season != null) m.season = p.cur.season;
  if (series && p.cur.episode != null) m.episode = p.cur.episode;
  return m;
}

function noteMediaOf(p: PlayerSession): MediaRef | null {
  if (p.addon) return null;
  const id = Number(p.req.id);
  if (!p.req.id || !Number.isFinite(id)) return null;
  if (p.req.type !== 'tv') return { type: 'movie', tmdbId: id };
  if (p.cur.season == null || p.cur.episode == null) return null;
  return { type: 'series', tmdbId: id, season: p.cur.season, episode: p.cur.episode };
}

function putNotes(nt: NotesTimeline, notes: readonly Note[]): void {
  nt.list = upsertNotes(nt.list, notes);
  nt.version += 1;
  syncNativeNotes(nt);
}

function removeNote(nt: NotesTimeline, id: string): void {
  nt.list = nt.list.filter((n) => n.id !== id);
  nt.version += 1;
  syncNativeNotes(nt);
}

function fromRoom(note: Note): boolean {
  const me = getSocialState().me;
  if (me && note.author.pid === me.pid) return true;
  const c = partyBridge.client;
  const h = note.author.handle;
  const wanted = [h.name, h.full].map((n) => String(n || '').trim().toLowerCase());
  return !!c && (c.participants || []).some((q) => roomNames(q.username).some((n) => n && wanted.includes(n)));
}

export function startNotes(p: PlayerSession): void {
  const media = notesAllowed() ? noteMediaOf(p) : null;
  if (p.partyEcho) p.partyEcho();
  const unsubParty = partyBridge.onChange(onPartyChange);
  bindPartyReact();
  p.partyEcho = () => { unsubParty(); unbindPartyReact(); p.partyEcho = null; };
  if (!media) { ui().setNotesAvailable(partyBridge.isActive()); return; }
  const nt: NotesTimeline = { media, key: mediaKey(media), list: [], fired: new Set(), quiet: new Set(), last: null, version: 0, renderKey: '', unsub: null };
  p.notes = nt;
  ui().setNotesAvailable(true);
  nt.unsub = onNote((m, note) => {
    if (p.notes !== nt || mediaKey(m) !== nt.key) return;
    if (partyBridge.isActive() && note.kind === 'emoji' && fromRoom(note)) { nt.fired.add(note.id); nt.quiet.add(note.id); putNotes(nt, [note]); return; }
    const me = getSocialState().me;
    const due = liveFlashDue(note, p.engine ? p.engine.state().time : NaN, { now: Date.now(), mePid: me ? me.pid : null, known: nt.list });
    putNotes(nt, [note]);
    if (due) { nt.fired.add(note.id); ui().showNoteFlash(note); }
  });
  const unsubRemoved = onNoteRemoved((m, id) => {
    if (p.notes !== nt || mediaKey(m) !== nt.key || !nt.list.some((n) => n.id === id)) return;
    removeNote(nt, id);
    loadHeat(p);
  });
  const unsubNote = nt.unsub;
  nt.unsub = () => { unsubNote(); unsubRemoved(); };
  loadHeat(p);
  getNotes(media).then(({ notes }) => {
    if (p.notes === nt) putNotes(nt, notes);
  }).catch(() => undefined);
}

export function stopNotes(p: PlayerSession | null): void {
  if (p && p.partyEcho) p.partyEcho();
  const nt = p && p.notes;
  if (!nt) return;
  p.notes = null;
  if (nt.unsub) nt.unsub();
  ui().setNoteMarkers([]);
  ui().setHeat([]);
  ui().setFriendChip(null);
  ui().setNotesAvailable(false);
}

export function notesTick(p: PlayerSession, st: { time: number; paused?: boolean }): void {
  const nt = p.notes;
  if (!nt) return;
  const prev = nt.last;
  nt.last = st.time;
  if (prev === null) return;
  for (const id of rearmed(prev, st.time, nt.list)) nt.fired.delete(id);
  if (st.paused) return;
  for (const n of crossing(prev, st.time, nt.list, { fired: nt.fired })) {
    nt.fired.add(n.id);
    ui().showNoteFlash(n);
  }
}

function loadHeat(p: PlayerSession): void {
  const nt = p.notes;
  if (!nt) return;
  getHeatmap({ ...nt.media, buckets: 60 }).then(({ buckets }) => {
    if (p.notes === nt) ui().setHeat(heatBars(buckets));
  }).catch(() => undefined);
}

export function refreshNoteMarkers(nt: NotesTimeline, duration: number): void {
  const dur = Number.isFinite(duration) ? duration : 0;
  const key = nt.version + ':' + Math.round(dur);
  if (key === nt.renderKey) return;
  nt.renderKey = key;
  ui().setNoteMarkers(clusterNotes(nt.list, dur));
}

export function openReactHere() {
  if (!S.P || !S.P.view || (!S.P.notes && !partyBridge.isActive())) return;
  ui().closeCinemaMenu(false);
  const peer = S.bubble ? S.bubble.lastPeer() : null;
  const friend = peer ? { pid: peer.pid, name: peer.who.replace(/#.*$/, '') } : null;
  ui().openReact(eng(S.P).state().time, { friend, touch: isTouchLayout() });
}

export function postReact({ pos, kind, body, also = null }: ReactInput): void {
  const p = S.P;
  const nt = p && p.notes;
  const at = Math.round(Math.max(0, pos) * 10) / 10;
  if (kind === 'emoji' && partyBridge.isActive() && partyBridge.client) {
    if (!partyReactLimit.ready()) return;
    if (partyBridge.client.sendReact(body, at)) {
      partyReactLimit.sent();
      if (also && nt) sendSocialMessage(also, body, { ...nt.media, pos: at }).catch(() => ui().toast(tr('Message non envoyé, réessaie plus tard'), 3500));
      if (nt) postQuietNote(p, nt, { ...nt.media, pos: at, kind, body });
      return;
    }
  }
  if (!nt) return;
  const me = getSocialState().me;
  const tmp = me ? 'tmp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) : '';
  if (me) {
    const local = { id: tmp, author: { pid: me.pid, handle: me.handle, avatarColor: me.avatarColor, ...(me.avatar ? { avatar: me.avatar } : {}) }, pos: at, kind, body, createdAt: Date.now() };
    putNotes(nt, [local]);
    ui().showNoteFlash(local);
  }
  if (also) sendSocialMessage(also, body, { ...nt.media, pos: at }).catch(() => ui().toast(tr('Message non envoyé, réessaie plus tard'), 3500));
  postNote({ ...nt.media, pos: at, kind, body }).then(({ note }) => {
    if (p.notes !== nt) return;
    loadHeat(p);
    if (tmp) removeNote(nt, tmp);
    nt.fired.add(note.id);
    putNotes(nt, [note]);
    if (!tmp) ui().showNoteFlash(note);
  }, (err) => {
    if (p.notes !== nt) return;
    if (tmp) removeNote(nt, tmp);
    ui().toast(err && err.status === 429 ? tr('Trop de réactions : réessaie dans une minute') : tr('Réaction non envoyée, réessaie plus tard'), 3500);
  });
}

function postQuietNote(p: PlayerSession, nt: NotesTimeline, data: Parameters<typeof postNote>[0]): void {
  postNote(data).then(({ note }) => {
    if (p.notes !== nt) return;
    loadHeat(p);
    nt.fired.add(note.id);
    putNotes(nt, [note]);
  }, () => undefined);
}

let partyClient: typeof partyBridge.client = null;
let partyOff: (() => void) | null = null;
let partyReactSeq = 0;
function bindPartyReact() {
  const c = partyBridge.isActive() ? partyBridge.client : null;
  if (c === partyClient) return;
  if (partyOff) partyOff();
  partyClient = c;
  partyOff = c ? c.on('react', onPartyReact) : null;
}
function unbindPartyReact() {
  if (partyOff) partyOff();
  partyOff = null;
  partyClient = null;
}

function onPartyChange() {
  bindPartyReact();
  syncNativeSocial();
}

function onPartyReact(d: { by?: string; user?: string } | null): void {
  const eng = nativeEngineOf(S.P);
  if (!eng || socialHidden().has('bubbles')) return;
  const c = partyBridge.client;
  if (c && c.settings && c.settings.reactions === 'off') return;
  const mine = roomMeName();
  if (mine !== null && d && (d.by === mine || d.user === mine)) return;
  const m = partyReactMessageOf(d, 'party-react-' + ++partyReactSeq);
  if (m) eng.pushMessage(m);
}

const noteGone = (err: ApiError): boolean => !!err && err.status === 404 && err.code === 'note_not_found';

export function editReaction(id: string, kind: Note['kind'], body: string): void {
  const p = S.P;
  const nt = p && p.notes;
  const prev = nt && nt.list.find((n) => n.id === id);
  if (!nt || !prev) return;
  const optimistic = { ...prev, kind, body };
  putNotes(nt, [optimistic]);
  nt.fired.add(id);
  updateNote(id, { kind, body }).then((res) => {
    if (p.notes !== nt) return;
    if (res && res.note && res.note.id === id) putNotes(nt, [res.note]);
    loadHeat(p);
  }, (err) => {
    if (p.notes !== nt) return;
    if (noteGone(err)) { removeNote(nt, id); loadHeat(p); ui().toast(tr('Réaction introuvable'), 3500); return; }
    if (nt.list.find((n) => n.id === id) === optimistic) putNotes(nt, [prev]);
    ui().toast(tr('Modification non enregistrée, réessaie plus tard'), 3500);
  });
}

export function deleteReaction(id: string): void {
  const p = S.P;
  const nt = p && p.notes;
  const prev = nt && nt.list.find((n) => n.id === id);
  if (!nt || !prev) return;
  removeNote(nt, id);
  deleteNote(id).then(() => {
    if (p.notes === nt) loadHeat(p);
  }, (err) => {
    if (p.notes !== nt) return;
    if (noteGone(err)) { loadHeat(p); ui().toast(tr('Réaction introuvable'), 3500); return; }
    putNotes(nt, [prev]);
    ui().toast(tr('Suppression non enregistrée, réessaie plus tard'), 3500);
  });
}

const nativeEngineOf = (p: PlayerSession | null): NativeEngine | null => (p && p.engine && p.engine.kind === 'native' ? p.engine as NativeEngine : null);
const nativeMeId = (): string | null => { const me = getSocialState().me; return me ? me.pid : null; };
const inParty = () => partyBridge.isActive() && !!partyBridge.client;
const roomMeName = () => (partyBridge.client && partyBridge.client.you ? partyBridge.client.you.username : null);
let socialLive = false;
let nativeSeen = new Set<string>();
let nativeSince = 0;
let nativeSocialKey = '';
let nativeNotesSent: { nt: NotesTimeline | null; version: number } = { nt: null, version: -1 };

function syncNativeNotes(nt: NotesTimeline): void {
  const p = S.P;
  const eng = p && p.notes === nt ? nativeEngineOf(p) : null;
  if (!eng || (nativeNotesSent.nt === nt && nativeNotesSent.version === nt.version)) return;
  nativeNotesSent = { nt, version: nt.version };
  eng.setNotes(toNativeNotes(nt.list, nativeMeId(), nt.quiet));
}

function syncNativeSocial(q: PlayerSession | null = S.P): void {
  const eng = nativeEngineOf(q);
  if (!eng) return;
  const p = q as PlayerSession;
  if (p.notes) syncNativeNotes(p.notes);
  const now = Date.now();
  const st = getSocialState();
  const room = inParty();
  const shown = !socialHidden().has('friendsPresence');
  const viewers = room
    ? (shown ? roomViewers(roomMembers() || [], roomMeName()) : [])
    : (socialLive && shown ? watchingViewers(st, presenceMediaOf(p), now, eng.state().duration, roomMembers()) : []);
  const roomState = room ? nativeRoomOf(partyBridge.client as NonNullable<typeof partyBridge.client>, partyBridge.controller ? partyBridge.controller.drift : null) : null;
  const payload = nativeSocialOf({ available: socialLive, kid: isKidProfile(), status: st.status, cinema: cinemaOn(st.cinema, now), room }, viewers, roomState);
  const key = JSON.stringify(payload);
  if (key === nativeSocialKey) return;
  nativeSocialKey = key;
  eng.setSocial(payload);
}

function nativeSocialOn() {
  const st = getSocialState();
  return nativeSocialOf({ available: socialLive, kid: isKidProfile(), status: st.status, cinema: cinemaOn(st.cinema, Date.now()) }, []).enabled;
}

function pushNativeMessages(p: PlayerSession, st: SocialState): void {
  const eng = nativeEngineOf(p);
  if (!eng || !socialLive) return;
  const fresh = freshIncoming(st, nativeSeen, nativeSince);
  if (socialHidden().has('bubbles')) return;
  for (const m of fresh) eng.pushMessage(toNativeMessage(m, st));
}

function nativeReactOn() {
  return inParty() ? !isKidProfile() : nativeSocialOn();
}

export function onNativeReact(d: unknown): void {
  if (!nativeReactOn()) return;
  handleNativeReact(d, { react: (pos, emoji) => postReact({ pos, kind: 'emoji', body: emoji }) });
}

export function onNativeReply(d: unknown): void {
  if (!nativeSocialOn()) return;
  handleNativeReply(d, {
    messageOf: (id) => knownMessages(getSocialState()).find((m) => m.id === id),
    send: sendSocialMessage,
    error: (message: string) => ui().toast(message, 3500),
  } as NativeSocialHandlers);
}

export function onNativeReplyText(d: unknown): void {
  const room = inParty();
  if (room ? isKidProfile() : !nativeSocialOn()) return;
  const c = partyBridge.client;
  const eng = nativeEngineOf(S.P);
  handleNativeReplyText(d, {
    chat: room && c ? (text: string) => c.sendChat(text, eng ? eng.state().time : null) : null,
    messageOf: (id) => knownMessages(getSocialState()).find((m) => m.id === id),
    send: sendSocialMessage,
    error: (message: string) => ui().toast(message, 3500),
  } as NativeReplyTextHandlers);
}

let quietHidden: CinemaElement[] = [];
let socialUnsub: (() => void) | null = null;
let socialKey = '';
let cinemaSince: number | null = null;
let cinemaQuietEnd = false;
let chipPid = '';
const cinemaDraft: { duration: CinemaDuration; hidden: CinemaElement[] } = { duration: 'film', hidden: [] };

export const socialHidden = () => hiddenElements(getSocialState().cinema, Date.now(), quietHidden);
const antiSpoilerOn = () => { const pr = getSocialState().prefs; return pr ? pr.antiSpoiler : true; };

export function startSocialPlayback(p: PlayerSession, social: boolean): void {
  stopSocialPlayback(true);
  socialLive = !!social;
  nativeSeen = new Set(knownMessages(getSocialState()).map((m) => m.id));
  nativeSince = Date.now();
  ui().setSocialButtons({ cinema: social, share: shareVisible(p) });
  if (!social) return;
  const c0 = getSocialState().cinema;
  cinemaDraft.duration = 'film';
  cinemaDraft.hidden = menuSelection(c0.hidden);
  quietHidden = [];
  socialKey = '';
  cinemaSince = c0.active ? c0.since : null;
  socialUnsub = subscribeSocial(onSocialChange);
  const applyPolicy = (prefs: SocialState['prefs']) => {
    if (S.P !== p) return;
    const pol = startPolicy((prefs && prefs.playbackSocial) as Parameters<typeof startPolicy>[0]);
    quietHidden = pol.quiet;
    if (pol.cinema && !getSocialState().cinema.active) startCinema('always', cinemaDraft.hidden);
    onSocialChange(getSocialState());
  };
  const pr = getSocialState().prefs;
  if (pr) applyPolicy(pr); else { onSocialChange(getSocialState()); loadPrefs().then(applyPolicy, () => undefined); }
  syncNativeSocial(p);
}

export function stopSocialPlayback(silent?: boolean): void {
  if (socialUnsub) { socialUnsub(); socialUnsub = null; }
  socialLive = false;
  nativeSocialKey = '';
  nativeNotesSent = { nt: null, version: -1 };
  if (cinemaEndsOnTeardown(!!silent, getSocialState().cinema.active)) { cinemaQuietEnd = true; endCinema(); cinemaQuietEnd = false; }
  cinemaSince = null;
  quietHidden = [];
  socialKey = '';
  chipPid = '';
  ui().setSocialHidden(new Set());
  ui().setCinemaIndicator(null);
  ui().setCinemaActive(false);
  ui().closeCinemaMenu(false);
  ui().hideCinemaSummary();
  ui().setSocialButtons({ cinema: false, share: false });
}

function onSocialChange(st: SocialState): void {
  const p = S.P;
  if (!p) return;
  pushNativeMessages(p, st);
  syncNativeSocial(p);
  const c = st.cinema;
  if (c.active) cinemaSince = c.since;
  else if (cinemaSince !== null) {
    const since = cinemaSince;
    cinemaSince = null;
    if (!cinemaQuietEnd) showMissed(p, since);
  }
  const hidden = hiddenElements(c, Date.now(), quietHidden);
  const key = [...hidden].sort().join(',') + '|' + c.active + '|' + (hidden.has('bubbles') ? c.count : 0);
  if (key === socialKey) return;
  socialKey = key;
  ui().setSocialHidden(hidden);
  ui().setCinemaActive(c.active);
  ui().setCinemaIndicator(c.active ? (hidden.has('bubbles') ? c.count : 0) : null);
  setPresenceMedia(notesAllowed() && !hidden.has('myPresence') ? presenceMediaOf(p) : null);
  if (ui().isCinemaMenuOpen()) ui().renderCinemaMenu(cinemaModel());
}

function showMissed(p: PlayerSession, since: number): void {
  const media = noteMediaOf(p);
  if (!media) return;
  getMissed({ ...media, since }).then((sum) => {
    if (S.P !== p) return;
    if (sum.messages > 0 || sum.notes.length > 0) ui().showCinemaSummary(sum);
    else ui().toast(tr('Mode cinéma terminé, rien de manqué'), 3000);
  }).catch(() => { if (S.P === p) ui().toast(tr('Mode cinéma terminé'), 3000); });
}

function cinemaModel() {
  const c = getSocialState().cinema;
  const st = S.P && S.P.engine ? eng(S.P).state() : null;
  const left = st && Number.isFinite(st.duration) ? st.duration - st.time : 0;
  return {
    active: c.active,
    duration: c.active ? durationOf(c.until) : cinemaDraft.duration,
    hidden: c.active ? c.hidden : cinemaDraft.hidden,
    remaining: remainingLabel(left),
  };
}

export function toggleCinemaMenu() {
  if (!S.P || !S.P.view) return;
  if (ui().isCinemaMenuOpen()) ui().closeCinemaMenu(true); else ui().openCinemaMenu(cinemaModel());
}

export function onCinema(kind: string, v: unknown): void {
  const c = getSocialState().cinema;
  if (kind === 'switch') {
    if (v) startCinema(untilFor(cinemaDraft.duration, Date.now()), cinemaDraft.hidden);
    else endCinema();
  } else if (kind === 'duration') {
    if (!c.active) cinemaDraft.duration = v as CinemaDuration;
  } else if (kind === 'toggle') {
    const next = toggleElement(c.active ? c.hidden : cinemaDraft.hidden, v as CinemaElement);
    cinemaDraft.hidden = next;
    if (c.active) setCinemaHidden(next);
  }
  if (ui().isCinemaMenuOpen()) ui().renderCinemaMenu(cinemaModel());
}

export function socialTick(p: PlayerSession, st: { time: number; duration: number }): void {
  if (!p.notes) return;
  const c = getSocialState().cinema;
  if (c.active && filmEnded(c.until, st)) { endCinema(); return; }
  ui().setSocialTime(st.time, st.duration, antiSpoilerOn());
}

function roomMembers() {
  return partyBridge.isActive() && partyBridge.client ? partyBridge.client.participants || [] : null;
}

export function friendChipTick(p: PlayerSession, st: { time: number; duration: number }): void {
  syncNativeSocial(p);
  if (!p.notes) return;
  if (socialHidden().has('friendsPresence')) { ui().setFriendChip(null); chipPid = ''; return; }
  const peers = friendsWatching(getSocialState(), presenceMediaOf(p), Date.now(), st.duration, roomMembers());
  if (!peers.length) { ui().setFriendChip(null); chipPid = ''; return; }
  const f = peers[0];
  chipPid = f.pid;
  ui().setFriendChip({ name: f.name, initial: initialOf(f.name), color: f.color, pos: f.pos, more: peers.length - 1 });
}

export function catchUp() {
  if (!S.P || !S.P.view || !chipPid) return;
  const st = eng(S.P).state();
  const peer = friendsWatching(getSocialState(), presenceMediaOf(S.P), Date.now(), st.duration, roomMembers()).find((x) => x.pid === chipPid);
  if (!peer) { ui().toast(tr('Cet ami ne regarde plus'), 2500); return; }
  seekTo(peer.pos);
  ui().toast(tr('Calé sur {name}', { name: peer.name }), 2000);
}

function shareVisible(p: PlayerSession): boolean {
  return (socialLive && !!presenceMediaOf(p)) || canClip(p);
}

export function refreshShareButton(p: PlayerSession | null): void {
  if (!p || S.P !== p || !S.ui) return;
  ui().setSocialButtons({ cinema: socialLive, share: shareVisible(p) });
}

export function shareHere() {
  if (!S.P || !S.P.view) return;
  const social = socialLive && !!presenceMediaOf(S.P);
  if (canClip(S.P)) { openClip(social ? shareSocial : undefined); return; }
  if (social) shareSocial();
}

function shareSocial() {
  if (!S.P || !S.P.view) return;
  const m = presenceMediaOf(S.P);
  if (!m) return;
  const media: { type: string; tmdbId: number; title: string; poster?: string; backdrop?: string; season?: number; episode?: number } = { type: m.type, tmdbId: m.tmdbId, title: m.title };
  if (m.poster) media.poster = m.poster;
  if (typeof S.P.meta.backdrop === 'string' && S.P.meta.backdrop.startsWith('/')) media.backdrop = S.P.meta.backdrop;
  if (m.season != null) media.season = m.season;
  if (m.episode != null) media.episode = m.episode;
  const st = eng(S.P).state();
  openShareDialog({ media, pos: Math.round(st.time), duration: Number.isFinite(st.duration) && st.duration > 0 ? Math.floor(st.duration) : undefined });
}

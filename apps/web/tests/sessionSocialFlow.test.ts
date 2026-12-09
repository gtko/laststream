// Social pendant la lecture (sessionSocial) : notes et marqueurs, échecs d'envoi, mode cinéma et son résumé, puce « regarde aussi »,
// partage, pont natif. Session et interface fabriquées à la main ; les API et le store social sont simulés.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const fn = () => vi.fn();
  const ui: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const k of ['showNoteFlash', 'toast', 'setNotesAvailable', 'setHeat', 'setNoteMarkers', 'setFriendChip', 'openReact', 'closeCinemaMenu',
    'setSocialButtons', 'setSocialHidden', 'setCinemaIndicator', 'setCinemaActive', 'hideCinemaSummary', 'showCinemaSummary', 'renderCinemaMenu',
    'openCinemaMenu', 'setSocialTime']) ui[k] = fn();
  const menuOpen = vi.fn(() => false);
  ui.isCinemaMenuOpen = menuOpen;
  return {
    ui,
    menuOpen,
    state: {} as any,
    sub: { cb: null as null | ((s: unknown) => void) },
    removed: { cb: null as null | ((m: unknown, id: string) => void) },
    api: { getNotes: fn(), postNote: fn(), updateNote: fn(), deleteNote: fn(), getHeatmap: fn(), getMissed: fn() },
    store: { startCinema: fn(), endCinema: fn(), setCinemaHidden: fn(), sendMessage: fn(), loadPrefs: fn() },
    peers: { value: [] as any[] },
    clip: { value: false },
    openClip: fn(),
    openShare: fn(),
    seekTo: fn(),
    presence: fn(),
    resolveMedia: fn(),
    S: { P: null as any, ui: null as any, bubble: null },
  };
});
const { ui, api, store, S, menuOpen } = h;

vi.mock('../src/data/socialStore', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getState: () => h.state,
  subscribe: (cb: (s: unknown) => void) => { h.sub.cb = cb; return () => { h.sub.cb = null; }; },
  onNote: () => () => undefined,
  onNoteRemoved: (cb: (m: unknown, id: string) => void) => { h.removed.cb = cb; return () => { h.removed.cb = null; }; },
  startCinema: h.store.startCinema, endCinema: h.store.endCinema, setCinemaHidden: h.store.setCinemaHidden,
  sendMessage: h.store.sendMessage, loadPrefs: h.store.loadPrefs,
}));
vi.mock('../src/data/auth', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), isKidProfile: () => false }));
vi.mock('../src/data/socialV2Api', () => ({ getNotes: h.api.getNotes, postNote: h.api.postNote, updateNote: h.api.updateNote, deleteNote: h.api.deleteNote }));
vi.mock('../src/data/socialV3Api', () => ({ getHeatmap: h.api.getHeatmap, getMissed: h.api.getMissed }));
vi.mock('../src/relay/sourceUrl', () => ({ relayableUrl: (url: string | null) => url }));
vi.mock('../src/data/presenceV2', () => ({ setPresenceMedia: h.presence }));
vi.mock('../src/ui/socialHooks.js', () => ({ openShareDialog: h.openShare }));
vi.mock('../src/player/sessionActions.js', () => ({ seekTo: h.seekTo }));
vi.mock('../src/player/sessionClip', () => ({ canClip: () => h.clip.value, openClip: h.openClip }));
vi.mock('../src/player/sessionPlay', () => ({ resolveMedia: h.resolveMedia }));
vi.mock('../src/player/sessionTracks', () => ({ allSubtitleTracks: () => [{ id: 's1', lang: 'fr' }] }));
vi.mock('../src/player/sessionState', () => ({ S: h.S, notesAllowed: () => true }));
vi.mock('../src/player/messageBubble', () => ({ knownMessages: () => [{ id: 'm1', from: 'p-ami' }] }));
vi.mock('../src/player/nativeSocial', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  freshIncoming: () => [],
  watchingViewers: () => [],
  handleNativeReply: (_d: unknown, x: { messageOf: (id: string) => unknown; error: (m: string) => void }) => { x.messageOf('m1'); x.error('échec réponse'); return null; },
  handleNativeReplyText: (_d: unknown, x: { messageOf: (id: string) => unknown; error: (m: string) => void }) => { x.messageOf('m1'); x.error('échec texte'); return null; },
}));
vi.mock('../src/player/playbackSocial', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isTouchLayout: () => false,
  friendsWatching: () => h.peers.value,
}));

import {
  catchUp, deleteReaction, editReaction, friendChipTick, notesTick, onCinema, onNativeReply, onNativeReplyText, partyAdapter, postReact,
  presenceMediaOf, refreshNoteMarkers, refreshShareButton, shareHere, socialTick, startNotes, startSocialPlayback, stopNotes,
  stopSocialPlayback, toggleCinemaMenu,
} from '../src/player/sessionSocial';
import { partyBridge } from '../src/party/bridge';

const ME = { pid: 'p-me', handle: { name: 'Moi', tag: 'A1B2', full: 'Moi#A1B2' }, avatarColor: '#ff5a36' };
const cinema = (extra: Record<string, unknown> = {}) => ({ active: false, since: 0, until: null, count: 0, hidden: [], ...extra });
const LOU = { pid: 'p-ami', handle: { name: 'Lou', tag: 'B2C3', full: 'Lou#B2C3' }, avatarColor: '#7b5bf5' };
const note = (id: string, pos: number, author = ME) => ({ id, pos, kind: 'emoji', body: '🔥', createdAt: 1, author });
const flush = () => new Promise((r) => setTimeout(r, 0));

let time = 100;
const engine = (kind = 'html5') => ({
  kind, state: () => ({ time, duration: 7200 }), setSocial: vi.fn(), setNotes: vi.fn(), pushMessage: vi.fn(),
});
const player = (extra: Record<string, unknown> = {}) => ({
  addon: false, req: { id: '42', type: 'tv', name: 'Série' }, cur: { season: 2, episode: 3 }, view: { stream: {} },
  meta: { title: 'Série', poster: '/p.jpg', backdrop: '/b.jpg' }, imdb: 'tt1', notes: null, engine: engine(),
  mediaUrl: 'https://x/v.mp4', ...extra,
});

beforeEach(() => {
  time = 100;
  for (const f of Object.values(ui)) f.mockClear();
  menuOpen.mockReturnValue(false);
  for (const f of [...Object.values(api), ...Object.values(store), h.openClip, h.openShare, h.seekTo, h.presence]) f.mockReset();
  api.getNotes.mockResolvedValue({ notes: [] });
  api.getHeatmap.mockResolvedValue({ buckets: [1, 2, 3] });
  store.sendMessage.mockResolvedValue(undefined);
  store.loadPrefs.mockResolvedValue(null);
  h.state = { me: ME, status: 'visible', friends: [], household: [], prefs: null, cinema: cinema() };
  h.peers.value = [];
  h.clip.value = false;
  partyBridge.client = null;
  S.ui = ui;
  S.P = player();
});

afterEach(() => {
  stopSocialPlayback(true);
  if (S.P) stopNotes(S.P);
});

describe('salon et présence', () => {
  it('le salon lit le lien d’une source sans lancer la lecture, et le sous-titre texte choisi', async () => {
    h.resolveMedia.mockResolvedValue({ url: 'https://debrid/x.mkv' });
    S.P.subs = { selectedId: 's1', native: false, cues: [{ start: 0, end: 1, text: 'Bonjour' }] };
    const a = partyAdapter()!;
    await expect(a.resolveUrl!({ stream: {} } as never, new AbortController().signal)).resolves.toBe('https://debrid/x.mkv');
    expect(a.subtitle!()).toEqual({ lang: 'fr', cues: S.P.subs.cues });
    expect(partyAdapter(player({ addon: true }) as never)).toBeNull();
  });

  it('présence d’un épisode : saison, épisode, imdb et affiche TMDB', () => {
    expect(presenceMediaOf(S.P)).toEqual({ type: 'series', tmdbId: 42, title: 'Série', imdbId: 'tt1', poster: '/p.jpg', season: 2, episode: 3 });
    expect(presenceMediaOf(player({ addon: true }) as never)).toBeNull();
    expect(presenceMediaOf(player({ req: { id: 'abc', type: 'movie' } }) as never)).toBeNull();
  });
});

describe('notes de la lecture', () => {
  it('franchir une note l’affiche, les marqueurs ne se redessinent qu’au changement', async () => {
    api.getNotes.mockResolvedValue({ notes: [note('n1', 105, LOU)] });
    startNotes(S.P);
    await flush();
    expect(ui.setHeat).toHaveBeenCalled();
    notesTick(S.P, { time: 104.5 });
    notesTick(S.P, { time: 105.5 });
    expect(ui.showNoteFlash).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }));
    refreshNoteMarkers(S.P.notes, 7200);
    refreshNoteMarkers(S.P.notes, 7200);
    expect(ui.setNoteMarkers).toHaveBeenCalledTimes(1);
    h.removed.cb!({ type: 'series', tmdbId: 42, season: 2, episode: 3 }, 'n1');
    expect(S.P.notes.list).toEqual([]);
  });

  it('réaction refusée : la note provisoire disparaît et un toast explique (429 compris)', async () => {
    startNotes(S.P);
    api.postNote.mockRejectedValueOnce({ status: 429 });
    postReact({ pos: 12, kind: 'emoji', body: '🔥', also: 'p-ami' });
    expect(S.P.notes.list).toHaveLength(1);
    await flush();
    expect(S.P.notes.list).toHaveLength(0);
    expect(ui.toast).toHaveBeenCalledWith(expect.stringContaining('Trop de réactions'), 3500);
    expect(store.sendMessage).toHaveBeenCalled();
  });

  it('modification et suppression refusées : retour en arrière, ou retrait si la note n’existe plus', async () => {
    api.getNotes.mockResolvedValue({ notes: [note('n1', 10), note('n2', 20)] });
    startNotes(S.P);
    await flush();
    api.updateNote.mockRejectedValueOnce({ status: 500 });
    editReaction('n1', 'text', 'Wow');
    await flush();
    expect(S.P.notes.list.find((n: { id: string }) => n.id === 'n1').body).toBe('🔥');
    api.updateNote.mockRejectedValueOnce({ status: 404, code: 'note_not_found' });
    editReaction('n1', 'text', 'Wow');
    await flush();
    expect(S.P.notes.list.some((n: { id: string }) => n.id === 'n1')).toBe(false);
    api.deleteNote.mockRejectedValueOnce({ status: 500 });
    deleteReaction('n2');
    await flush();
    expect(S.P.notes.list.some((n: { id: string }) => n.id === 'n2')).toBe(true);
    api.deleteNote.mockRejectedValueOnce({ status: 404, code: 'note_not_found' });
    deleteReaction('n2');
    await flush();
    expect(S.P.notes.list).toEqual([]);
    expect(ui.toast).toHaveBeenCalledWith(expect.stringContaining('Réaction introuvable'), 3500);
  });
});

describe('mode cinéma', () => {
  it('les préférences « cinéma » lancent le mode ; sa fin montre le résumé de ce qui a été manqué', async () => {
    store.loadPrefs.mockResolvedValue({ playbackSocial: 'cinema' });
    startSocialPlayback(S.P, true);
    await flush();
    expect(store.startCinema).toHaveBeenCalledWith('always', expect.any(Array));
    expect(ui.setSocialButtons).toHaveBeenCalledWith({ cinema: true, share: true });
    h.state.cinema = cinema({ active: true, since: 50, hidden: ['bubbles'], count: 2 });
    menuOpen.mockReturnValue(true);
    h.sub.cb!(h.state);
    expect(ui.setCinemaIndicator).toHaveBeenLastCalledWith(2);
    expect(ui.renderCinemaMenu).toHaveBeenCalled();
    api.getMissed.mockResolvedValueOnce({ messages: 1, notes: [] });
    h.state.cinema = cinema();
    h.sub.cb!(h.state);
    await flush();
    expect(api.getMissed).toHaveBeenCalledWith(expect.objectContaining({ since: 50 }));
    expect(ui.showCinemaSummary).toHaveBeenCalled();
  });

  it('résumé vide ou en échec : un simple toast', async () => {
    h.state.prefs = { playbackSocial: 'messages' };
    h.state.cinema = cinema({ active: true, since: 5 });
    startSocialPlayback(S.P, true);
    api.getMissed.mockResolvedValueOnce({ messages: 0, notes: [] });
    h.state.cinema = cinema();
    h.sub.cb!(h.state);
    await flush();
    expect(ui.toast).toHaveBeenCalledWith(expect.stringContaining('rien de manqué'), 3000);
    h.state.cinema = cinema({ active: true, since: 6 });
    h.sub.cb!(h.state);
    api.getMissed.mockRejectedValueOnce(new Error('x'));
    h.state.cinema = cinema();
    h.sub.cb!(h.state);
    await flush();
    expect(ui.toast).toHaveBeenLastCalledWith('Mode cinéma terminé', 3000);
  });

  it('menu : ouverture, interrupteur, durée et cases', () => {
    toggleCinemaMenu();
    expect(ui.openCinemaMenu).toHaveBeenCalledWith(expect.objectContaining({ active: false, duration: 'film' }));
    menuOpen.mockReturnValue(true);
    toggleCinemaMenu();
    expect(ui.closeCinemaMenu).toHaveBeenCalledWith(true);
    onCinema('duration', '30m');
    onCinema('toggle', 'bubbles');
    onCinema('switch', true);
    expect(store.startCinema).toHaveBeenCalled();
    onCinema('switch', false);
    expect(store.endCinema).toHaveBeenCalled();
    h.state.cinema = cinema({ active: true, hidden: ['bubbles'] });
    onCinema('toggle', 'notes');
    expect(store.setCinemaHidden).toHaveBeenCalledWith(['bubbles', 'notes']);
    expect(ui.renderCinemaMenu).toHaveBeenCalled();
  });

  it('la fin du film lève le mode « jusqu’à la fin » ; sinon la position part à l’anti-spoiler', async () => {
    startNotes(S.P);
    socialTick(S.P, { time: 50, duration: 7200 });
    expect(ui.setSocialTime).toHaveBeenCalledWith(50, 7200, true);
    h.state.cinema = cinema({ active: true, until: 'film' });
    socialTick(S.P, { time: 7199.5, duration: 7200 });
    expect(store.endCinema).toHaveBeenCalled();
  });
});

describe('puce « regarde aussi » et partage', () => {
  it('affiche l’ami qui regarde, se cale sur lui, puis prévient quand il est parti', () => {
    startNotes(S.P);
    h.peers.value = [{ pid: 'p-ami', name: 'Lou', color: '#7b5bf5', pos: 900 }, { pid: 'p-2', name: 'Zoé', color: '#000', pos: 1 }];
    friendChipTick(S.P, { time: 100, duration: 7200 });
    expect(ui.setFriendChip).toHaveBeenLastCalledWith({ name: 'Lou', initial: 'L', color: '#7b5bf5', pos: 900, more: 1 });
    catchUp();
    expect(h.seekTo).toHaveBeenCalledWith(900);
    h.peers.value = [];
    catchUp();
    expect(ui.toast).toHaveBeenLastCalledWith('Cet ami ne regarde plus', 2500);
    friendChipTick(S.P, { time: 100, duration: 7200 });
    expect(ui.setFriendChip).toHaveBeenLastCalledWith(null);
  });

  it('partage : fenêtre sociale à la position courante, ou panneau de clip quand la source s’y prête', () => {
    startSocialPlayback(S.P, true);
    refreshShareButton(S.P);
    expect(ui.setSocialButtons).toHaveBeenLastCalledWith({ cinema: true, share: true });
    shareHere();
    expect(h.openShare).toHaveBeenCalledWith({
      media: { type: 'series', tmdbId: 42, title: 'Série', poster: '/p.jpg', backdrop: '/b.jpg', season: 2, episode: 3 }, pos: 100, duration: 7200,
    });
    h.clip.value = true;
    shareHere();
    expect(h.openClip).toHaveBeenCalledWith(expect.any(Function));
  });
});

describe('pont natif', () => {
  it('réponses du lecteur natif : l’échec passe en toast', () => {
    S.P = player({ engine: engine('native') });
    startSocialPlayback(S.P, true);
    expect(S.P.engine.setSocial).toHaveBeenCalled();
    onNativeReply({});
    expect(ui.toast).toHaveBeenCalledWith('échec réponse', 3500);
    onNativeReplyText({});
    expect(ui.toast).toHaveBeenCalledWith('échec texte', 3500);
  });
});

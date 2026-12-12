// Actions de l'utilisateur dans le lecteur (sessionActions) : boutons des panneaux, transport, plein écran et image dans l'image,
// sélecteur de sources, marquage de segments, touches, données des panneaux et contexte du feedback. Session et interface
// fabriquées à la main ; les modules voisins du lecteur sont simulés.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const calls: Record<string, ReturnType<typeof vi.fn>> = {};
  const base: Record<string, unknown> = {};
  /** Interface du lecteur : chaque méthode est un vi.fn créé à la demande ; root, video et panel sont de vraies valeurs. */
  const ui = new Proxy(base, {
    get: (t, k: string) => (k in t ? t[k] : (calls[k] ??= vi.fn())),
    set: (t, k: string, v) => { t[k] = v; return true; },
  });
  return {
    ui, base, calls,
    S: { P: null as any, ui: null as any, shell: null as any, shellFullscreen: false, shellPip: false, nativeEng: null as any, nativeMini: false, thumbs: { cancel: vi.fn() }, bubble: null },
    guest: { value: false },
    next: { value: null as null | { season: number; episode: number } },
    seg: { value: null as null | { kind: string; start: number; end: number } },
    action: { value: null as any },
    plan: { value: { secondaryId: null as string | null, toast: '' } },
    subs: { value: [] as Array<{ id: string; lang: string; label: string }> },
    postLt: vi.fn(),
    picker: vi.fn(),
    playView: vi.fn(),
    playBest: vi.fn(async () => undefined),
    closePlayer: vi.fn(),
    streamInstead: vi.fn(),
    ensureEpisodes: vi.fn(async () => undefined),
    continueWith: vi.fn(),
    choosePicture: vi.fn(async () => 'ok'),
    toggleDialog: vi.fn(),
    openFeedback: vi.fn(),
    minimize: vi.fn(() => true),
    tracks: {
      clearSecondary: vi.fn(), selectSubtitle: vi.fn(), selectSecondary: vi.fn(), saveSync: vi.fn(), finishAutoSync: vi.fn(),
      startAutoSync: vi.fn(), stopAutoSync: vi.fn(), ensureExternalSubs: vi.fn(), forceTranscoding: vi.fn(),
    },
    store: { watched: new Set<string>(), setWatched: vi.fn(async () => true) },
    skipFiller: { value: false },
  };
});
const { ui, base, calls, S } = h;

vi.mock('../src/player/sessionState', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  S: h.S,
  activeLangPrefs: () => ({ useMemory: true, learn: false, subLang: 'fr', audio: 'fr' }),
  audioPreference: () => ['fr'],
  headingFor: () => ['Série', 'S1 · É2'],
  langPrefsOf: () => ({}),
  originalLangOf: () => 'en',
  nextRef: () => h.next.value,
}));
vi.mock('../src/player/sessionTracks', () => ({
  ...h.tracks,
  allSubtitleTracks: () => h.subs.value,
  effectiveSubMode: () => 'auto',
  trackContext: () => ({ canSecondary: true }),
  transcodeAction: () => null,
}));
vi.mock('../src/player/sessionWho', () => ({
  closeWho: vi.fn(), isWhoOpen: () => false, openPerson: vi.fn(), playerCast: () => [{ name: 'A' }], toggleWho: vi.fn(async () => undefined),
  toggleWhoAuto: vi.fn(), whoAutoEnabled: () => true, whoAvailable: () => true, whoKey: () => false, whoBack: () => false,
}));
vi.mock('../src/player/sessionUi', () => ({ canMinimize: () => true, expandPlayer: vi.fn(), leavePlayer: vi.fn(), minimizePlayer: h.minimize, rememberVolume: vi.fn() }));
vi.mock('../src/player/sessionOpen', () => ({ chooseResume: vi.fn(), continueWith: h.continueWith, ensureEpisodes: h.ensureEpisodes }));
vi.mock('../src/player/session', () => ({ playBest: h.playBest }));
vi.mock('../src/player/sessionClose', () => ({ closePlayer: h.closePlayer }));
vi.mock('../src/player/sessionFailover', () => ({ streamInstead: h.streamInstead }));
vi.mock('../src/player/externalScreen', () => ({ externalAction: vi.fn() }));
vi.mock('../src/player/sessionCast', () => ({ castAction: vi.fn(), castSeekBy: vi.fn(), castTogglePlay: vi.fn(), endCasting: vi.fn(), isCasting: () => false }));
vi.mock('../src/player/sessionPlay', () => ({ AUDIO_MODE_LABEL: { app: 'App', unsupported: 'Non', error: 'Erreur', cors: 'CORS' }, playView: h.playView }));
vi.mock('../src/player/sessionSocial', () => ({ catchUp: vi.fn(), openReactHere: vi.fn(), shareHere: vi.fn(), toggleCinemaMenu: vi.fn() }));
vi.mock('../src/player/sessionClip', () => ({ clipOpen: () => false, closeClip: vi.fn() }));
vi.mock('../src/player/sessionPicture', () => ({
  choosePicture: h.choosePicture, closeCompare: vi.fn(), isComparing: () => false, openCompare: vi.fn(), pictureHtml: () => '<p></p>', picturePanel: () => ({}),
}));
vi.mock('../src/player/sessionThumbs', () => ({ cancelAddonThumb: vi.fn(), thumbSourceOf: () => ({ mode: 'none' }) }));
vi.mock('../src/player/sessionTick', () => ({ refreshUI: vi.fn(), saveProgress: vi.fn() }));
vi.mock('../src/player/chapterHub', () => ({ chapterKey: vi.fn(), chaptersOn: () => false, toggleChapters: vi.fn() }));
vi.mock('../src/player/sessionMarkers', () => ({ setOwnSegments: vi.fn() }));
vi.mock('../src/player/sessionDialog', () => ({ toggleDialog: h.toggleDialog }));
vi.mock('../src/player/audiolevel', () => ({ levelProbeSupported: () => ({ ok: true, reason: '' }) }));
vi.mock('../src/player/langAnnounce', () => ({ manualSubPlan: () => h.plan.value }));
vi.mock('../src/player/memory', () => ({ remember: vi.fn() }));
vi.mock('../src/player/shell', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), setShellFullscreen: vi.fn(), setShellPip: vi.fn() }));
vi.mock('../src/player/keys', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), keyToAction: () => h.action.value }));
vi.mock('../src/player/skip', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), activeSkip: () => h.seg.value }));
vi.mock('../src/data/lt', () => ({ postLt: h.postLt }));
vi.mock('../src/data/prefs', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), getSkipPref: () => h.skipFiller.value }));
vi.mock('../src/data/config', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), isConfigured: () => true }));
vi.mock('../src/data/userStore', () => ({
  userStore: {
    setWatched: h.store.setWatched,
    isWatched: (key: string, s: number, e: number) => h.store.watched.has(`${key}:${s}:${e}`),
    getProgress: () => ({ position: 30, duration: 60 }),
  },
}));
vi.mock('../src/sources/picker', () => ({ openSourcePicker: h.picker }));
vi.mock('../src/ui/partypanel.js', () => ({ togglePartyPanel: vi.fn() }));
vi.mock('../src/ui/feedback', () => ({ openFeedback: h.openFeedback }));
vi.mock('../src/party/bridge', () => ({ partyBridge: { guestLocked: () => h.guest.value } }));

import {
  markAllowed, notYetAiredMessage, onAction, onKey, panelData, playEpisode, playerBack, playerFeedbackContext, sendSegment, showSourcesPanel, streamEpisode,
} from '../src/player/sessionActions';
import { leavePlayer } from '../src/player/sessionUi';

const STYLE = { size: 100, color: '#fff', bg: 'none', edge: 'shadow', position: 'bottom', mode: 'auto' };
const engine = (kind = 'html', extra: Record<string, unknown> = {}) => ({
  kind,
  state: vi.fn(() => ({ time: 100, duration: 3600, paused: false, muted: false, volume: 0.5, rate: 1, cacheTime: 110, buffering: false })),
  seek: vi.fn(), play: vi.fn(), pause: vi.fn(), setMuted: vi.fn(), setVolume: vi.fn(), setRate: vi.fn(),
  audioTracks: vi.fn(() => [{ id: 'a1', lang: 'fr', label: 'Français', title: 'VF' }]),
  setAudioTrack: vi.fn(() => true),
  supportsPip: vi.fn(() => true), togglePip: vi.fn(async () => undefined),
  setNight: vi.fn(async () => 'unavailable'), nightState: () => 'off',
  ...extra,
});
const view = (index = 0) => ({
  index, web: 'direct', quality: '1080p', sourceType: 'WEB', codec: 'h264', hdr: [], bitrateLabel: '5 Mb/s', sizeLabel: '2 Go', durationLabel: '45 min',
  langs: [{ label: 'VF', verified: true }], provider: 'Prov', statusLabel: 'OK', origins: [{ name: 'Addon' }], audio: 'AAC', filename: 'f.mkv', releaseGroup: 'GRP', stream: {},
});
const session = (extra: Record<string, unknown> = {}) => ({
  token: Symbol('t'), addon: null, req: { type: 'tv', key: 'tv:1', id: '1', season: 1, episode: 2 }, cur: { season: 1, episode: 2 },
  view: view(), views: [view(), view(1)], pending: [], imdb: 'tt1', engine: engine(), watch: { reset: vi.fn() }, segments: [], ownSegments: [],
  subs: {
    style: { ...STYLE }, offset: 0, rate: 1, rateId: 'none', rateHint: '', styleOpen: false, loading: false, cues: [{ start: 0, end: 1, text: 'a' }], nativeCues: [],
    selectedId: 's1', secondaryId: null, native: false, sync: { state: 'idle', message: '', probe: { seconds: () => 40 } },
  },
  applier: { markManual: vi.fn(), manualSub: vi.fn(), manualSecondary: vi.fn() },
  episodes: new Map([[1, [{ episode: 1, aired: true, playable: true, overview: 'Ép. 1' }, { episode: 2, aired: true, playable: true, overview: 'Ép. 2' }, { episode: 3, aired: false, airDate: '2027-01-01' }]]]),
  seasons: [{ season: 1 }], meta: { title: 'Série', overview: 'Résumé', poster: '/p.jpg', backdrop: '/b.jpg', logo: '' },
  probeTracks: { audio: [{ label: 'AAC' }], height: 1080, width: 1920, videoCodec: 'h264' },
  choice: { label: 'Direct', engine: 'direct', reason: 'compatible', viaServer: false }, attempts: 0, model: { vote: 8.2 }, audioMode: 'app', audioNote: '',
  mediaUrl: 'https://x/v.mp4', debridVia: 'Debrid', conversion: 'none', opener: null, epQuery: '', epSearchOpen: false, tried: new Set(),
  ...extra,
});
const flush = () => new Promise((r) => setTimeout(r, 0));
const key = (k = 'x', target: EventTarget = document.body) => {
  const e = new KeyboardEvent('keydown', { key: k });
  Object.defineProperty(e, 'target', { value: target });
  return e;
};

beforeEach(() => {
  for (const f of Object.values(calls)) f.mockClear();
  for (const k of Object.keys(base)) delete base[k];
  const root = document.createElement('div');
  base.root = root;
  base.video = document.createElement('video');
  base.panel = null;
  base.isMarkOpen = () => false;
  base.isReactOpen = () => false;
  S.ui = ui;
  S.P = session();
  S.shell = null;
  S.nativeEng = null;
  S.nativeMini = false;
  h.guest.value = false;
  h.next.value = null;
  h.seg.value = null;
  h.action.value = null;
  h.plan.value = { secondaryId: null, toast: '' };
  h.subs.value = [{ id: 's1', lang: 'fr', label: 'Français' }, { id: 's2', lang: 'en', label: 'English' }];
  h.skipFiller.value = false;
  h.store.watched.clear();
  for (const f of [h.postLt, h.picker, h.playView, h.playBest, h.closePlayer, h.streamInstead, h.continueWith, h.toggleDialog, h.openFeedback, ...Object.values(h.tracks)]) f.mockClear();
  localStorage.clear();
});

afterEach(() => { vi.useRealTimers(); });

describe('transport, plein écran et image dans l’image', () => {
  it('reculer de 10 s saute, prévient et prévisualise ; le muet bascule', () => {
    onAction('back10');
    expect(S.P.engine.seek).toHaveBeenCalledWith(90);
    expect(S.P.watch.reset).toHaveBeenCalled();
    expect(calls.toast).toHaveBeenCalledWith('−10 s', 900);
    expect(calls.previewTime).toHaveBeenCalledWith(90);
    onAction('mute');
    expect(S.P.engine.setMuted).toHaveBeenCalledWith(true);
  });

  it('iPhone : sans API plein écran, la vidéo HTML passe au plein écran natif, sinon un conseil est donné une fois', async () => {
    const enter = vi.fn();
    (base.video as any).webkitEnterFullscreen = enter;
    onAction('fullscreen');
    await flush();
    expect(enter).toHaveBeenCalled();
    S.P.engine = engine('avplayer');
    onAction('fullscreen');
    onAction('fullscreen');
    await flush();
    expect(calls.toast).toHaveBeenCalledTimes(1);
  });

  it('plein écran refusé par le navigateur : un toast', async () => {
    (base.root as any).requestFullscreen = vi.fn(async () => { throw new Error('refus'); });
    onAction('fullscreen');
    await flush();
    expect(calls.toast).toHaveBeenCalledWith('Plein écran indisponible');
  });

  it('image dans l’image : indisponible, refusée, ou fenêtre de la coque avec mpv', async () => {
    S.P.engine.supportsPip.mockReturnValueOnce(false);
    onAction('pip');
    await flush();
    expect(calls.toast).toHaveBeenLastCalledWith('Image dans l’image indisponible ici');
    S.P.engine.togglePip.mockRejectedValueOnce(new Error('non'));
    onAction('pip');
    await flush();
    expect(calls.toast).toHaveBeenLastCalledWith('Image dans l’image refusée par le navigateur');
    const { setShellPip } = await import('../src/player/shell');
    S.shell = {};
    S.P.engine = engine('mpv');
    onAction('pip');
    expect(setShellPip).toHaveBeenCalledWith(S.shell, true);
  });
});

describe('sources et épisodes', () => {
  it('« Choisir moi-même » ouvre le sélecteur ; même source : focus, autre source : changement à la position lue', () => {
    onAction('choose-myself');
    expect(calls.mountPanel).toHaveBeenCalledWith('sources', 'Sources');
    const opts = h.picker.mock.calls[0]![2];
    S.P.view = view(0);
    opts.onPick(view(0), S.P.views);
    expect(calls.focusFirst).toHaveBeenCalled();
    opts.onPick(view(1), S.P.views);
    expect(h.playView).toHaveBeenCalledWith(expect.objectContaining({ index: 1 }), 100);
    expect(calls.toast).toHaveBeenCalledWith('Changement de source…');
  });

  it('titre d’addon sans source : le lecteur se ferme', () => {
    S.P = session({ addon: { videos: [] }, views: [] });
    showSourcesPanel();
    expect(h.closePlayer).toHaveBeenCalled();
    expect(calls.toast).toHaveBeenCalledWith('Aucune source trouvée pour ce titre', 3500);
  });

  it('épisode suivant : invité bloqué, dernier épisode, lecteur natif en vignette gardé', async () => {
    h.guest.value = true;
    await playEpisode(1, 3);
    expect(calls.toast).toHaveBeenCalledWith('Seul l’hôte du salon change d’épisode', 1800);
    h.guest.value = false;
    onAction('next');
    expect(calls.toast).toHaveBeenCalledWith('Dernier épisode');
    const native = { kind: 'native', closeNow: vi.fn(), pause: vi.fn(), play: vi.fn(), loadId: 1, isMini: vi.fn(async () => false), state: engine().state };
    S.P.engine = native;
    S.nativeEng = native;
    S.nativeMini = true;
    await playEpisode(1, 3);
    await flush();
    expect(native.pause).toHaveBeenCalled();
    expect(native.closeNow).toHaveBeenCalled();
    expect(h.playBest).toHaveBeenLastCalledWith(expect.objectContaining({ season: 1, episode: 3 }), null, { resume: 'none', notYetAired: '2027-01-01' });
  });

  it('numérotation des sources, marquage permis, date de diffusion', () => {
    expect(streamEpisode(S.P)).toEqual({ season: 1, episode: 2 });
    expect(streamEpisode(session({ streamEp: { of: '1:2', season: 2, episode: 5 } }) as never)).toEqual({ season: 2, episode: 5 });
    expect(markAllowed(S.P)).toBe(true);
    expect(notYetAiredMessage('2027-01-01')).toContain('2027');
  });

  it('épisodes : recherche, vus, saison vue, prochain non vu', async () => {
    onAction('epsearch', { q: '' });
    expect(calls.focusEpSearch).toHaveBeenCalledWith(false);
    onAction('ep-search');
    expect(S.P.epSearchOpen).toBe(true);
    onAction('ep-seen', { season: '1', episode: '1', seen: '1' });
    onAction('ep-season-seen', { season: '1' });
    await flush();
    expect(h.store.setWatched).toHaveBeenCalledWith('tv:1', [{ season: 1, episode: 1 }, { season: 1, episode: 2 }], true);
    expect(calls.toast).toHaveBeenCalledWith('Saison marquée comme vue');
    onAction('ep-next-unseen');
    await flush();
    expect(calls.revealEpisode).toHaveBeenCalledWith(1);
    h.store.watched.add('tv:1:1:1').add('tv:1:1:2').add('tv:1:1:3');
    onAction('ep-next-unseen');
    expect(calls.toast).toHaveBeenLastCalledWith('Tous les épisodes diffusés sont vus');
    onAction('season', { season: '1' });
    onAction('episode', { season: '1', episode: '1' });
    expect(h.ensureEpisodes).toHaveBeenCalledWith(1);
  });
});

describe('segments à passer', () => {
  it('passer, signaler une erreur, envoyer un segment et ses échecs', async () => {
    h.seg.value = { kind: 'intro', start: 90, end: 120 };
    onAction('skip');
    expect(S.P.engine.seek).toHaveBeenCalledWith(120);
    h.postLt.mockResolvedValue({});
    onAction('skip-wrong');
    await flush();
    expect(h.postLt).toHaveBeenCalledWith('skip/submit', expect.objectContaining({ type: 'series', imdbId: 'tt1', negative: true }));
    expect(calls.toast).toHaveBeenCalledWith('Merci, signalé : ce segment ne sera plus proposé');
    await expect(sendSegment('intro', 10, 50, false)).resolves.toBe(true);
    expect(calls.toast).toHaveBeenCalledWith('Merci, segment envoyé et utilisable tout de suite');
    h.postLt.mockRejectedValueOnce(new Error('x'));
    await expect(sendSegment('intro', 10, 50, false)).resolves.toBe(false);
    await expect(sendSegment('intro', 10, 11, false)).resolves.toBe(false);
    expect(calls.toast).toHaveBeenCalledWith('Segment invalide : il doit durer au moins 3 s');
  });
});

describe('boutons des panneaux', () => {
  it('audio, sous-titres et second sous-titre', () => {
    onAction('audio', { id: 'a1' });
    expect(S.P.engine.setAudioTrack).toHaveBeenCalledWith('a1');
    expect(calls.toast).toHaveBeenCalledWith(expect.stringContaining('Audio : Français'));
    S.P.engine.setAudioTrack.mockReturnValueOnce(false);
    onAction('audio', { id: 'a1' });
    expect(calls.toast).toHaveBeenLastCalledWith('Langue audio non modifiable avec cette source', 6000, null);
    h.plan.value = { secondaryId: 's1', toast: '' };
    onAction('sub', { id: 's2' });
    expect(h.tracks.selectSubtitle).toHaveBeenCalledWith('s2');
    expect(h.tracks.selectSecondary).toHaveBeenCalledWith('s1');
    h.plan.value = { secondaryId: null, toast: 'Plan' };
    onAction('sub', { id: '' });
    expect(calls.toast).toHaveBeenLastCalledWith('Plan', 4500);
    onAction('sub2', { id: 's1' });
    expect(S.P.applier.manualSecondary).toHaveBeenCalled();
  });

  it('décalage, vitesse, synchro automatique et style des sous-titres', () => {
    onAction('suboffset', { by: '0.5' });
    expect(S.P.subs.offset).toBe(0.5);
    onAction('subrate', { id: 'none' });
    onAction('suboffset-reset');
    expect(S.P.subs.offset).toBe(0);
    onAction('autosync-now');
    expect(h.tracks.finishAutoSync).toHaveBeenCalled();
    S.P.subs.sync.probe = null;
    onAction('autosync-now');
    expect(calls.toast).toHaveBeenLastCalledWith(expect.stringContaining('Encore un peu de lecture'));
    onAction('autosync-cancel');
    onAction('style-open', { open: '1' });
    expect(S.P.subs.styleOpen).toBe(true);
    onAction('substyle', { key: 'size', val: '120' });
    expect(S.P.subs.style.size).toBe(120);
    onAction('substep', { key: 'size', by: '10' });
    expect(S.P.subs.style.size).toBe(130);
    onAction('substyle', { key: 'mode', val: 'off' });
    expect(calls.refreshPanel).toHaveBeenCalled();
  });

  it('vitesse, mode nuit, image améliorée et réglages divers', async () => {
    onAction('rate', { rate: '1.5' });
    expect(S.P.engine.setRate).toHaveBeenCalledWith(1.5);
    onAction('night');
    await flush();
    expect(calls.toast).toHaveBeenCalledWith('Mode nuit indisponible pour cette source dans le navigateur', 4500);
    h.choosePicture.mockResolvedValueOnce('unavailable');
    onAction('picture', { val: 'film' });
    await flush();
    expect(calls.toast).toHaveBeenCalledWith('Image améliorée indisponible pour cette source', 4500);
    onAction('picture-compare');
    onAction('whoauto');
    onAction('thumbs');
    expect(S.thumbs.cancel).toHaveBeenCalled();
    onAction('aspect', { val: 'cover' });
    expect((base.video as HTMLVideoElement).style.objectFit).toBe('cover');
    onAction('miniexit');
    onAction('autopip');
    expect((base.video as any).autoPictureInPicture).toBe(true);
    onAction('info');
    expect(calls.togglePanel).toHaveBeenCalledWith('info');
    onAction('next-dismiss');
    onAction('end-dismiss');
    expect(S.P.nextDismissed && S.P.endDismissed).toBe(true);
    onAction('mark-open');
    expect(calls.openMark).toHaveBeenCalled();
  });
});

describe('données des panneaux', () => {
  it('pistes : audio, sous-titres et synchro possible', () => {
    const d = panelData('tracks') as any;
    expect(d.audio.groups.length).toBeGreaterThan(0);
    expect(d.subs.sync.canAuto).toBe(true);
    S.P.engine = engine('mpv');
    S.P.subs.native = true;
    S.P.subs.nativeCues = [{ start: 0, end: 1, text: 'a' }];
    expect((panelData('tracks') as any).subs.sync.reason).toContain('piste intégrée');
    S.P.engine = engine('native');
    expect((panelData('tracks') as any).subs.sync.reason).toBe('Indisponible avec ce lecteur.');
  });

  it('réglages, épisodes et informations', () => {
    const s = panelData('settings') as any;
    expect(s.source.some((r: [string, unknown]) => r[0] === 'Lecture')).toBe(true);
    expect(s.pipAvailable).toBe(true);
    const e = panelData('episodes') as any;
    expect(e.total).toBe(3);
    const i = panelData('info') as any;
    expect(i.rating).toBe('8.2 / 10');
    expect(i.rows.some((r: [string, string]) => r[0] === 'Son')).toBe(true);
    expect(panelData('autre')).toEqual({});
  });

  it('contexte du feedback : titre, épisode, position, source', () => {
    S.P.subs.offset = 1.5;
    const out = playerFeedbackContext() as Record<string, unknown>;
    expect(out['Épisode']).toBe('S1E2');
    expect(out.Position).toBe('100 s / 3600 s');
    expect(out['Sous-titres']).toContain('s1');
    expect(out.Fichier).toBe('f.mkv');
  });
});

describe('touches', () => {
  it('volume, muet, panneau, réduction et retour', () => {
    h.action.value = { type: 'volume', by: 0.1 };
    onKey(key());
    expect(S.P.engine.setVolume).toHaveBeenCalled();
    h.action.value = { type: 'mute' };
    onKey(key());
    expect(S.P.engine.setMuted).toHaveBeenLastCalledWith(true);
    h.action.value = { type: 'panel', name: 'tracks' };
    onKey(key());
    expect(calls.togglePanel).toHaveBeenCalledWith('tracks');
    h.minimize.mockReturnValueOnce(false);
    h.action.value = { type: 'mini' };
    onKey(key());
    expect(calls.toast).toHaveBeenCalledWith('Réduction indisponible ici');
    base.panel = 'tracks';
    h.action.value = { type: 'back' };
    onKey(key());
    expect(calls.closePanel).toHaveBeenCalled();
  });

  it('recherche dans les dialogues : indisponible en natif, chargée à la demande sinon ; feedback en pause', async () => {
    h.action.value = { type: 'dialog' };
    onKey(key());
    await vi.waitFor(() => expect(h.toggleDialog).toHaveBeenCalled());
    S.P.engine = engine('native');
    onKey(key());
    expect(calls.toast).toHaveBeenCalledWith('Recherche dans les dialogues indisponible avec ce lecteur');
    S.P.engine = engine();
    onAction('feedback');
    await vi.waitFor(() => expect(h.openFeedback).toHaveBeenCalled());
    expect(S.P.engine.pause).toHaveBeenCalled();
  });
});

describe('télécommande (mode TV)', () => {
  const rect = (el: Element, left: number, top: number, width = 40, height = 40) => {
    (el as HTMLElement).getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
  };
  /** Lecteur avec une barre de progression et deux boutons, commandes masquées. */
  function tvPlayer() {
    document.documentElement.dataset.device = 'tv';
    const root = base.root as HTMLElement;
    root.innerHTML = '<div class="lp-bottom"><div class="lp-seek" tabindex="0"></div><div class="lp-row"><button data-role="play">▶</button><button data-act="source">Sources</button></div></div>';
    document.body.append(root);
    rect(root.querySelector('.lp-seek')!, 0, 600, 1200, 10);
    rect(root.querySelector('[data-role="play"]')!, 0, 650);
    rect(root.querySelector('[data-act="source"]')!, 200, 650, 120);
    (ui as any).wake.mockImplementation(() => root.classList.add('is-ui'));
    (ui as any).hideControls.mockImplementation(() => root.classList.remove('is-ui'));
    return root;
  }
  afterEach(() => {
    delete document.documentElement.dataset.device;
    (base.root as HTMLElement).remove();
    calls.wake?.mockReset();
    calls.hideControls?.mockReset();
  });

  it('commandes masquées : droite les affiche seulement ; sur la barre, droite avance ; OK met en pause', () => {
    const root = tvPlayer();
    h.action.value = null;
    onKey(key('ArrowRight'));
    expect(S.P.engine.seek).not.toHaveBeenCalled();
    expect(document.activeElement?.getAttribute('data-role')).toBe('play');
    onKey(key('ArrowUp'));
    expect(document.activeElement?.classList.contains('lp-seek')).toBe(true);
    onKey(key('ArrowRight'));
    expect(S.P.engine.seek).toHaveBeenCalled();
    onKey(key('ArrowDown'));
    expect(document.activeElement?.getAttribute('data-role')).toBe('play');
    onKey(key('ArrowRight'));
    expect(document.activeElement?.getAttribute('data-act')).toBe('source');
    root.classList.remove('is-ui');
    (document.activeElement as HTMLElement).blur();
    onKey(key('Enter'));
    expect(S.P.engine.pause).toHaveBeenCalled();
    expect(document.activeElement?.getAttribute('data-role')).toBe('play');
    root.classList.remove('is-ui');
    (document.activeElement as HTMLElement).blur();
    onKey(key('ArrowUp'));
    expect(root.classList.contains('is-ui')).toBe(true);
  });

  it('une carte qui attend une réponse (reprise) prend la sélection à la première touche', () => {
    const root = tvPlayer();
    root.insertAdjacentHTML('beforeend', '<div class="lp-resume"><button data-act="resume">Reprendre</button></div>');
    rect(root.querySelector('[data-act="resume"]')!, 500, 400, 160);
    h.action.value = null;
    onKey(key('Enter'));
    expect(document.activeElement?.getAttribute('data-act')).toBe('resume');
    expect(S.P.engine.pause).not.toHaveBeenCalled();
  });

  it('Retour : panneau, puis commandes, puis le lecteur ; le Retour d’Android fait de même', () => {
    const root = tvPlayer();
    root.classList.add('is-ui');
    base.panel = 'tracks';
    h.action.value = { type: 'back' };
    onKey(key('Escape'));
    expect(calls.closePanel).toHaveBeenCalled();
    base.panel = null;
    onKey(key('Escape'));
    expect(calls.hideControls).toHaveBeenCalled();
    expect(root.classList.contains('is-ui')).toBe(false);
    onKey(key('Escape'));
    expect(leavePlayer).toHaveBeenCalled();
    root.classList.add('is-ui');
    playerBack({ system: true });
    expect(calls.hideControls).toHaveBeenCalledTimes(2);
  });

  it('téléphone Android : Retour ferme le panneau, sinon quitte (sans étape plein écran)', () => {
    vi.mocked(leavePlayer).mockClear();
    S.shell = {}; S.shellFullscreen = true;
    base.panel = 'tracks';
    playerBack({ system: true });
    expect(calls.closePanel).toHaveBeenCalled();
    base.panel = null;
    playerBack({ system: true });
    expect(leavePlayer).toHaveBeenCalled();
    S.shellFullscreen = false;
  });
});

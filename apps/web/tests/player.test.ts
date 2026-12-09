import { afterEach, describe, expect, it } from 'vitest';
import { canPlayProbe, chooseEngine, detectCaps, guessWebPlayable } from '../src/player/engine';
import { attemptsAfterStable, failoverOrder, SlowLinkWatch, StallWatch } from '../src/player/failover';
import { keyToAction, SEEK_STEP, stepVolume } from '../src/player/keys';
import { bufferedEnd, formatClock, isWatched, nextEpisode, resumeDecision, shouldSave } from '../src/player/progress';
import { hlsMasterUrl, probeUrl, proxyUrl, setShellServerAddress, serverBase, subtitlesVttUrl } from '../src/player/server';
import { loadfileArgs, mpvAudioTracks, mpvSubtitleTracks, mpvVersionAtLeast, isShellEnvironment } from '../src/player/shell';
import { activeSkip, autoSkipEnabled, buildSubmission, chapterMarks, creditsStart, movieEndRow, nextEpisodeCard, normalizeSkip, skipLabel } from '../src/player/skip';
import { activeCue, cueHtml, normalizeSubStyle, offsetLabel, parseAss, parseCues, parseSubtitles, stepOffset } from '../src/player/subs';
import { normalizeExternal, mergeExternal, openSubtitlesUrl } from '../src/player/extsubs';
import { audioTrackLabel, normalizeLang, parseProbe, pickDefaultAudio, pickDefaultSubtitle, type AudioTrack, type SubtitleTrack } from '../src/player/tracks';
import { toSourceViews } from '../src/sources/info';

const caps = { formats: ['mp4', 'matroska,webm'], videoCodecs: ['h264', 'vp9'], audioCodecs: ['aac', 'opus'], maxAudioChannels: 2 };
const probe = (streams: Array<Record<string, unknown>>, format = 'mov,mp4,m4a,3gp,3g2,mj2') => ({ format: { name: format, duration: 7200 }, streams: streams as never });

describe('choix du moteur', () => {
  const base = { shell: false, serverUp: true, probe: null, caps, notWebReady: false, name: 'film.mp4' };

  it('mp4 h264/aac : lecture directe', () => {
    const p = probe([{ track: 'video', codec: 'h264' }, { track: 'audio', codec: 'aac', channels: 2 }]);
    expect(chooseEngine({ ...base, probe: p }).engine).toBe('direct');
  });

  it('HEVC, audio DTS, 6 canaux, deux pistes ou sous-titres embarqués : HLS via le serveur', () => {
    expect(canPlayProbe(probe([{ track: 'video', codec: 'hevc' }, { track: 'audio', codec: 'aac', channels: 2 }]), caps)).toBe(false);
    expect(canPlayProbe(probe([{ track: 'video', codec: 'h264' }, { track: 'audio', codec: 'dts', channels: 6 }]), caps)).toBe(false);
    expect(canPlayProbe(probe([{ track: 'video', codec: 'h264' }, { track: 'audio', codec: 'aac', channels: 6 }]), caps)).toBe(false);
    expect(canPlayProbe(probe([{ track: 'video', codec: 'h264' }, { track: 'audio', codec: 'aac', channels: 2 }, { track: 'audio', codec: 'opus', channels: 2 }]), caps)).toBe(false);
    expect(canPlayProbe(probe([{ track: 'video', codec: 'h264' }, { track: 'audio', codec: 'aac', channels: 2 }, { track: 'subtitle', codec: 'subrip' }]), caps)).toBe(false);
    const c = chooseEngine({ ...base, probe: probe([{ track: 'video', codec: 'hevc' }, { track: 'audio', codec: 'aac', channels: 2 }]) });
    expect(c.engine).toBe('hls');
    expect(c.viaServer).toBe(true);
  });

  it('conteneur non pris en charge (avi) : HLS', () => {
    expect(canPlayProbe(probe([{ track: 'video', codec: 'h264' }, { track: 'audio', codec: 'aac', channels: 2 }], 'avi'), caps)).toBe(false);
  });

  it('sans probe : extension et indice de l’addon', () => {
    expect(guessWebPlayable('a.mp4?x=1', false)).toBe(true);
    expect(guessWebPlayable('a.mp4', true)).toBe(false);
    expect(guessWebPlayable('a.mkv', false)).toBe(false);
    expect(chooseEngine({ ...base, name: 'a.mkv' }).engine).toBe('hls');
    expect(chooseEngine({ ...base, name: 'a.mkv', serverUp: false }).engine).toBe('direct');
  });

  it('plus de voie torrent : le serveur de streaming ne sert que le transcodage HLS d un lien HTTPS', () => {
    const hls = chooseEngine({ ...base, name: 'x.mkv' });
    expect(hls.engine).toBe('hls');
    expect(hls.label).not.toMatch(/torrent/i);
    const direct = chooseEngine({ ...base, name: 'x.mp4' });
    expect(direct).toMatchObject({ engine: 'direct', viaServer: false });
    expect(chooseEngine({ ...base, shell: true }).viaServer).toBe(false);
    expect(chooseEngine({ ...base, native: true }).viaServer).toBe(false);
  });

  it('coque Windows : mpv, quel que soit le fichier', () => {
    expect(chooseEngine({ ...base, shell: true, name: 'a.mkv', notWebReady: true }).engine).toBe('mpv');
  });

  it('transcodage forcé', () => {
    const p = probe([{ track: 'video', codec: 'h264' }, { track: 'audio', codec: 'aac', channels: 2 }]);
    expect(chooseEngine({ ...base, probe: p, forceTranscoding: true }).engine).toBe('hls');
  });

  it('capacités du navigateur d’après canPlayType', () => {
    const c = detectCaps((m) => (/avc1|mp4a|vp9/.test(m) ? 'probably' : ''), { chromium: true, maxChannels: 2 });
    expect(c.videoCodecs).toEqual(['h264', 'vp9']);
    expect(c.audioCodecs).toEqual(['aac']);
    expect(c.formats).toContain('matroska,webm');
  });
});

describe('serveur de streaming : URL', () => {
  afterEach(() => { setShellServerAddress(''); localStorage.clear(); });

  it('adresse : réglage, puis coque, puis 127.0.0.1:11470', () => {
    expect(serverBase()).toBe('http://127.0.0.1:11470');
    setShellServerAddress('http://192.168.1.5:11470/');
    expect(serverBase()).toBe('http://192.168.1.5:11470');
    localStorage.setItem('laststream.streamingServer', 'http://nas:11470');
    expect(serverBase()).toBe('http://nas:11470');
  });

  it('probe, master HLS, sous-titres, proxy', () => {
    const b = 'http://127.0.0.1:11470';
    expect(probeUrl(b, 'http://x/a b.mkv')).toBe(b + '/hlsv2/probe?mediaURL=http%3A%2F%2Fx%2Fa+b.mkv');
    const u = new URL(hlsMasterUrl(b, 'abc', 'http://x/a.mkv', { videoCodecs: ['h264'], audioCodecs: ['aac', 'opus'], maxAudioChannels: 2 }));
    expect(u.pathname).toBe('/hlsv2/abc/master.m3u8');
    expect(u.searchParams.get('mediaURL')).toBe('http://x/a.mkv');
    expect(u.searchParams.getAll('audioCodecs')).toEqual(['aac', 'opus']);
    expect(u.searchParams.get('maxAudioChannels')).toBe('2');
    expect(subtitlesVttUrl(b, 'http://s/x.srt')).toBe(b + '/subtitles.vtt?from=http%3A%2F%2Fs%2Fx.srt');
    expect(proxyUrl(b, 'https://h.example/v/a.mp4?t=1', { referer: 'r' })).toBe(b + '/proxy/d=https%3A%2F%2Fh.example&h=referer%3Ar/v/a.mp4?t=1');
  });
});

describe('pistes audio et sous-titres', () => {
  it('normalise les langues et les libelle', () => {
    expect(['fre', 'fra', 'fr-FR', 'French', 'FR'].map(normalizeLang)).toEqual(['fr', 'fr', 'fr', 'fr', 'fr']);
    expect(normalizeLang('eng')).toBe('en');
    expect(normalizeLang('und')).toBe('');
    expect(audioTrackLabel({ lang: 'fr', codec: 'eac3', channels: 6 })).toBe('Français · Dolby Digital+ 5.1');
    expect(audioTrackLabel({ lang: 'en', title: 'Commentary', codec: 'aac', channels: 2 })).toBe('Anglais (Commentary) · AAC Stéréo');
  });

  const tracks = parseProbe(probe([
    { id: 0, track: 'video', codec: 'h264', width: 1920, height: 1080 },
    { id: 1, track: 'audio', codec: 'eac3', channels: 6, lang: 'eng' },
    { id: 2, track: 'audio', codec: 'ac3', channels: 6, lang: 'fre' },
    { id: 3, track: 'audio', codec: 'aac', channels: 2, lang: 'fre' },
    { id: 4, track: 'subtitle', codec: 'subrip', lang: 'fre' },
    { id: 5, track: 'subtitle', codec: 'subrip', lang: 'fre', title: 'Forced' },
    { id: 6, track: 'subtitle', codec: 'hdmv_pgs_subtitle', lang: 'eng' },
  ]));

  it('lit le probe', () => {
    expect(tracks.audio).toHaveLength(3);
    expect(tracks.subtitles).toHaveLength(3);
    expect(tracks.subtitles[2]!.renderable).toBe(false);
    expect(tracks.subtitles[1]!.forced).toBe(true);
    expect(tracks.durationSec).toBe(7200);
    expect(tracks.height).toBe(1080);
  });

  it('audio par défaut : langue préférée, la plus riche en canaux', () => {
    expect(pickDefaultAudio(tracks.audio, ['fr'])).toBe(1);
    expect(pickDefaultAudio(tracks.audio, ['en'])).toBe(0);
    expect(pickDefaultAudio(tracks.audio, ['de'])).toBe(0);
    expect(pickDefaultAudio([] as AudioTrack[], ['fr'])).toBe(-1);
  });

  it('sous-titres par défaut selon le mode et la langue de l’audio', () => {
    // Audio français + mode auto : seulement les « forcés ».
    expect(pickDefaultSubtitle(tracks.subtitles, 'fr', 'fr', 'auto')).toBe(1);
    // Audio anglais : sous-titres français complets.
    expect(pickDefaultSubtitle(tracks.subtitles, 'fr', 'en', 'auto')).toBe(0);
    expect(pickDefaultSubtitle(tracks.subtitles, 'fr', 'fr', 'always')).toBe(0);
    expect(pickDefaultSubtitle(tracks.subtitles, 'fr', 'en', 'off')).toBe(-1);
    expect(pickDefaultSubtitle(tracks.subtitles, 'de', 'en', 'auto')).toBe(-1);
    // Les pistes image (PGS) ne sont jamais choisies.
    expect(pickDefaultSubtitle([tracks.subtitles[2]] as SubtitleTrack[], 'en', 'fr', 'auto')).toBe(-1);
  });
});

describe('sous-titres : lecture et affichage', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,500\nBonjour <i>tout</i> le monde\n\n2\n00:00:05,000 --> 00:00:06,000\nDeuxième\nligne\n';

  it('SRT / WebVTT', () => {
    const cues = parseCues(srt);
    expect(cues).toEqual([{ start: 1, end: 3.5, text: 'Bonjour <i>tout</i> le monde' }, { start: 5, end: 6, text: 'Deuxième\nligne' }]);
    const vtt = parseCues('WEBVTT\n\n00:01.000 --> 00:02.000 align:start\nHello\n');
    expect(vtt).toEqual([{ start: 1, end: 2, text: 'Hello' }]);
    expect(parseSubtitles(srt, 'x.srt')).toHaveLength(2);
  });

  it('ASS : texte nettoyé', () => {
    const ass = '[Script Info]\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\i1}Salut, toi\\Nça va{\\i0}\n';
    expect(parseAss(ass)).toEqual([{ start: 1, end: 2.5, text: 'Salut, toi\nça va' }]);
    expect(parseSubtitles(ass)).toHaveLength(1);
  });

  it('cue active avec décalage de synchronisation', () => {
    const cues = parseCues(srt);
    expect(activeCue(cues, 2)?.text).toContain('Bonjour');
    expect(activeCue(cues, 4)).toBeNull();
    expect(activeCue(cues, 5.5)?.text).toContain('Deuxième');
    // Sous-titres retardés de 2 s : la première cue apparaît à 3 s.
    expect(activeCue(cues, 2, 2)).toBeNull();
    expect(activeCue(cues, 3.5, 2)?.text).toContain('Bonjour');
    // Avancés de 1 s.
    expect(activeCue(cues, 0.5, -1)?.text).toContain('Bonjour');
  });

  it('HTML échappé : seules <i>, <b>, <u> survivent', () => {
    expect(cueHtml('a <i>b</i> <script>x</script>\nc')).toBe('a <i>b</i> x<br>c');
    expect(cueHtml('<b>1</b> & 2')).toBe('<b>1</b> &amp; 2');
  });

  it('décalage par pas de 0,1 s, borné, et réglages normalisés', () => {
    expect(stepOffset(0, 0.1)).toBe(0.1);
    expect(stepOffset(0.3, -0.5)).toBe(-0.2);
    expect(stepOffset(59.9, 0.5)).toBe(60);
    expect(offsetLabel(0.5)).toBe('+0,5 s');
    expect(offsetLabel(-1)).toBe('-1,0 s');
    expect(normalizeSubStyle({ size: 999, position: -3, background: 'box', color: 'yellow', mode: 'always' })).toEqual({ size: 200, position: 2, background: 'box', color: 'yellow', mode: 'always', font: 'sans', edge: 'bottom', karaoke: 'sweep', speakers: 'on' });
    expect(normalizeSubStyle(null).mode).toBe('auto');
    expect(normalizeSubStyle({ karaoke: 'off' }).karaoke).toBe('off');
  });

  it('sous-titres externes : normalisation, fusion, OpenSubtitles', () => {
    const a = normalizeExternal({ subtitles: [{ id: '1', url: 'https://s/1.srt', lang: 'fre' }, { id: '2', url: 'ftp://bad', lang: 'fre' }, { url: 'https://s/2.srt', lang: 'eng' }] }, 'lastAddon');
    expect(a.map((t) => [t.lang, t.origin])).toEqual([['fr', 'external'], ['en', 'external']]);
    const b = normalizeExternal({ subtitles: [{ id: 'x', url: 'https://s/1.srt', lang: 'fre' }, { id: 'y', url: 'https://s/3.srt', lang: 'fre' }] }, 'OpenSubtitles');
    const merged = mergeExternal([a, b], 'fr');
    expect(merged.map((t) => t.url)).toEqual(['https://s/1.srt', 'https://s/3.srt', 'https://s/2.srt']);
    expect(merged[0]!.label).toBe('Français 1');
    expect(merged[1]!.label).toBe('Français 2');
    expect(openSubtitlesUrl({ type: 'series', id: 'tt1:1:2', hash: 'abc', size: 10 })).toBe('https://opensubtitles-v3.strem.io/subtitles/series/tt1%3A1%3A2/videoHash=abc&videoSize=10.json');
    expect(normalizeExternal(null, 'x')).toEqual([]);
  });
});

describe('segments de saut', () => {
  const segs = normalizeSkip({ segments: [
    { kind: 'credits', start: 2400, end: 2500, source: 'introdb' },
    { kind: 'intro', start: 60, end: 150, source: 'introdb' },
    { kind: 'recap', start: 2, end: 3, source: 'x' },
    { kind: 'nope', start: 1, end: 100 },
  ] });

  it('ignore les segments invalides et trie', () => {
    expect(segs.map((s) => s.kind)).toEqual(['intro', 'credits']);
    expect(normalizeSkip(null)).toEqual([]);
  });

  it('segment à proposer, repères de chapitres', () => {
    expect(activeSkip(segs, 59.9)?.kind).toBe('intro');
    expect(activeSkip(segs, 100)?.kind).toBe('intro');
    expect(activeSkip(segs, 149.5)).toBeNull();
    expect(activeSkip(segs, 200)).toBeNull();
    expect(chapterMarks(segs, 3000)[0]).toEqual({ kind: 'intro', from: 0.02, to: 0.05 });
  });

  it('carte épisode suivant dès le générique, compte à rebours selon le réglage', () => {
    expect(nextEpisodeCard(segs, 2000, 2600, true, true).show).toBe(false);
    // Proposée dès le générique, compte à rebours seulement dans les 10 dernières secondes.
    expect(nextEpisodeCard(segs, 2400, 2600, true, true)).toEqual({ show: true, countdown: null, ratio: 0 });
    expect(nextEpisodeCard(segs, 2589, 2600, true, true).countdown).toBe(null);
    expect(nextEpisodeCard(segs, 2590, 2600, true, true)).toEqual({ show: true, countdown: 10, ratio: 1 });
    expect(nextEpisodeCard(segs, 2596.5, 2600, true, true)).toEqual({ show: true, countdown: 4, ratio: 0.4 });
    expect(nextEpisodeCard(segs, 2600, 2600, true, true).countdown).toBe(0);
    expect(nextEpisodeCard(segs, 2410, 2600, true, false)).toEqual({ show: true, countdown: null, ratio: 0 });
    expect(nextEpisodeCard(segs, 2410, 2600, false, true).show).toBe(false);
    // Scène post-générique : la carte s'affiche mais le compte à rebours attend la fin de la scène.
    const withPost = [...segs, { kind: 'postcredits' as const, start: 2500, end: 2560 }];
    expect(nextEpisodeCard(withPost, 2450, 2600, true, true)).toEqual({ show: true, countdown: null, ratio: 0 });
    expect(nextEpisodeCard(withPost, 2562, 2600, true, true).countdown).toBe(null);
    expect(nextEpisodeCard(withPost, 2592, 2600, true, true).countdown).toBe(8);
    expect(movieEndRow(segs, 2399, 2600)).toBe(false);
    expect(movieEndRow(segs, 2401, 2600)).toBe(true);
    expect(creditsStart([], 3000)).toBe(2975);
    expect(creditsStart([], 20)).toBeNull();
  });

  it('générique retenu seulement s’il est fiable et dans les derniers 15 % (4 min au plus)', () => {
    const D = 1436; // épisode de 24 min
    const credits = (start: number, extra: Record<string, unknown> = {}) => normalizeSkip({ segments: [{ kind: 'credits', start, end: start + 90, ...extra }] });
    expect(creditsStart(credits(1338), D)).toBe(1338);
    // « mixed-ed » aberrant à 224 s : ignoré, retour aux 25 dernières secondes.
    expect(creditsStart(credits(224), D)).toBe(D - 25);
    expect(creditsStart(credits(1338, { inferred: true }), D)).toBe(D - 25);
    expect(creditsStart(credits(1338, { confidence: 0.4 }), D)).toBe(D - 25);
    expect(creditsStart(credits(1338, { confidence: 0.8 }), D)).toBe(1338);
    // Film de 2 h : fenêtre de 4 min, pas 15 % (18 min).
    expect(creditsStart(credits(6000), 7200)).toBe(7175);
    expect(creditsStart(credits(6990), 7200)).toBe(6990);
    expect(nextEpisodeCard(credits(224), 300, D, true, true).show).toBe(false);
    expect(nextEpisodeCard([], D - 30, D, true, true).show).toBe(false);
    expect(nextEpisodeCard([], D - 24, D, true, true).show).toBe(true);
  });

  it('repère sûr ou posé à la main : générique long accepté (30 %, 12 min au plus)', () => {
    const D = 2535; // épisode de 42 min, générique illustré de 8 min
    const credits = (extra: Record<string, unknown> = {}) => [{ kind: 'credits' as const, start: 2055, end: D, ...extra }];
    expect(creditsStart(credits({ confidence: 0.8 }), D)).toBe(D - 25);
    expect(creditsStart(credits({ confidence: 0.95 }), D)).toBe(2055);
    expect(creditsStart(credits({ own: true }), D)).toBe(2055);
    // Même sûr, un générique à mi-épisode reste écarté.
    expect(creditsStart([{ kind: 'credits', start: 1300, end: D, own: true }], D)).toBe(D - 25);
  });

  it('la barre ne grise pas un générique que le lecteur écarte', () => {
    const D = 2535;
    // Générique annoncé 11 min avant la fin par une base externe : ni carte, ni repère sur la barre.
    expect(chapterMarks([{ kind: 'credits', start: 1850, end: D }], D)).toEqual([]);
    expect(chapterMarks([{ kind: 'credits', start: 2400, end: D, inferred: true }], D)).toEqual([]);
    expect(chapterMarks([{ kind: 'credits', start: 2400, end: D }], D)).toHaveLength(1);
    expect(chapterMarks([{ kind: 'intro', start: 60, end: 120, confidence: 0.3 }], D)).toEqual([]);
  });

  it('jamais pendant une intro ou un récap', () => {
    const segs = normalizeSkip({ segments: [{ kind: 'intro', start: 1400, end: 1420 }, { kind: 'credits', start: 1380, end: 1430 }] });
    expect(nextEpisodeCard(segs, 1410, 1436, true, false).show).toBe(false);
    expect(nextEpisodeCard(segs, 1425, 1436, true, false).show).toBe(true);
  });

  it('segments déduits : bouton « ? », jamais de saut automatique', () => {
    const segs = normalizeSkip({ segments: [{ kind: 'intro', start: 10, end: 60, inferred: true }] });
    expect(segs[0]!.inferred).toBe(true);
    expect(skipLabel(segs[0]!)).toBe('Passer l’intro ?');
    expect(skipLabel({ kind: 'intro' })).toBe('Passer l’intro');
    expect(autoSkipEnabled('intro', () => true, true)).toBe(false);
    expect(autoSkipEnabled('intro', () => true)).toBe(true);
  });

  it('envoi d’un segment : validé et arrondi', () => {
    const t = { type: 'series' as const, imdbId: 'tt1', season: 1, episode: 3 };
    expect(buildSubmission(t, 'intro', 0.04, 31.26, 1400)).toEqual({ ...t, kind: 'intro', start: 0, end: 31.3, duration: 1400 });
    expect(buildSubmission(t, 'intro', 10, 11, 1400)).toBeNull();
    expect(buildSubmission(t, 'intro', 50, 20, 1400)).toBeNull();
    expect(buildSubmission({ ...t, imdbId: '' }, 'intro', 0, 30, 1400)).toBeNull();
    expect(buildSubmission(t, 'recap', 5, 9000, 1400)?.end).toBe(1400);
    expect(buildSubmission(t, 'intro', 5, 40, 1400, true)?.negative).toBe(true);
  });
});

describe('progression', () => {
  it('cadence d’enregistrement : toutes les 10 s, immédiat sur demande, jamais sans durée', () => {
    expect(shouldSave(10_000, 0, false, 100)).toBe(true);
    expect(shouldSave(9_999, 0, false, 100)).toBe(false);
    expect(shouldSave(1, 0, true, 100)).toBe(true);
    expect(shouldSave(99_999, 0, true, 0)).toBe(false);
  });

  it('vu à 90 %', () => {
    expect(isWatched(899, 1000)).toBe(false);
    expect(isWatched(900, 1000)).toBe(true);
    expect(isWatched(1, 0)).toBe(false);
  });

  it('reprise : proposée entre 2 % et 95 %, avec au moins 30 s', () => {
    expect(resumeDecision({ position: 1394, duration: 6000 })).toEqual({ prompt: true, position: 1394 });
    expect(resumeDecision({ position: 20, duration: 600 }).prompt).toBe(false);
    expect(resumeDecision({ position: 5900, duration: 6000 }).prompt).toBe(false);
    expect(resumeDecision({ position: 10, duration: 6000 }).prompt).toBe(false);
    expect(resumeDecision(null).prompt).toBe(false);
  });

  it('horloge, tampon et épisode suivant', () => {
    expect(formatClock(1394)).toBe('23:14');
    expect(formatClock(3723)).toBe('1:02:03');
    expect(formatClock(-4)).toBe('0:00');
    expect(bufferedEnd([[0, 10], [20, 40]], 25)).toBe(40);
    expect(bufferedEnd([[0, 10]], 50)).toBe(50);
    const seasons = [{ season: 0, count: 3 }, { season: 1, count: 2 }, { season: 2, count: 3 }];
    expect(nextEpisode(seasons, { season: 1, episode: 1 })).toEqual({ season: 1, episode: 2 });
    expect(nextEpisode(seasons, { season: 1, episode: 2 })).toEqual({ season: 2, episode: 1 });
    expect(nextEpisode(seasons, { season: 2, episode: 3 })).toBeNull();
  });
});

describe('failover', () => {
  const mk = (over: Record<string, unknown>) => ({ url: 'https://x/' + Math.random(), laststream: { resolution: '1080p', height: 1080, source: 'WEB-DL', codec: 'AVC', hdr: [], languages: ['fr'], cached: true, score: 50, estBitrateKbps: 5000, ...over } });
  const views = toSourceViews([
    mk({ score: 90 }), // 0 : en cours
    mk({ score: 80, languages: ['en'] }), // 1 : autre langue
    mk({ score: 70 }), // 2 : même copie
    mk({ score: 60, resolution: '720p' }), // 3 : même langue, autre qualité
  ] as never);

  it('copies équivalentes d’abord, puis même langue, puis le reste ; jamais une source déjà essayée', () => {
    expect(failoverOrder(views, views[0]!, new Set([0])).map((v) => v.index)).toEqual([2, 3, 1]);
    expect(failoverOrder(views, views[0]!, new Set([0, 2])).map((v) => v.index)).toEqual([3, 1]);
    expect(failoverOrder(views, views[0]!, new Set([0, 1, 2, 3]))).toEqual([]);
  });

  it('bloquée plus de 15 s en lecture : bascule ; en pause ou en recherche : jamais', () => {
    const w = new StallWatch(0);
    expect(w.tick(1000, 1, false)).toBe('ok');
    expect(w.tick(2000, 2, false)).toBe('ok');
    expect(w.tick(16_000, 2, false)).toBe('ok'); // 14 s sans progrès
    expect(w.tick(17_100, 2, false)).toBe('stalled');
    const p = new StallWatch(0);
    p.tick(1000, 5, false);
    expect(p.tick(60_000, 5, true)).toBe('ok');
    expect(p.tick(70_000, 5, false)).toBe('ok'); // la mesure repart après la pause
  });

  it('démarrage trop long', () => {
    const w = new StallWatch(0, 15_000, 45_000);
    expect(w.tick(40_000, 0, false)).toBe('ok');
    expect(w.tick(46_000, 0, false)).toBe('startup-timeout');
  });

  it('un retour en arrière (recherche) compte comme une progression', () => {
    const w = new StallWatch(0);
    w.tick(1000, 100, false);
    expect(w.tick(2000, 40, false)).toBe('ok');
    expect(w.tick(10_000, 45, false)).toBe('ok');
  });

  it('un cache qui progresse repousse le blocage (tampon mpv ou HTML5 qui se remplit)', () => {
    const w = new StallWatch(0);
    w.tick(1000, 10, false, 10);
    expect(w.tick(5000, 10, false, 20)).toBe('ok');
    expect(w.tick(20_000, 10, false, 40)).toBe('ok'); // position figée depuis 19 s, mais le cache avance
    expect(w.tick(40_000, 10, false, 40)).toBe('stalled'); // cache figé depuis 20 s
  });

  it('cache connu mais figé : blocage à 15 s, comme sans cache', () => {
    const w = new StallWatch(0);
    w.tick(1000, 10, false, 50);
    expect(w.tick(16_000, 10, false, 50)).toBe('ok');
    expect(w.tick(16_500, 10, false, 50)).toBe('stalled');
  });

  it('plafond dur : position figée plus de 60 s bascule, même si le cache avance', () => {
    const w = new StallWatch(0);
    w.tick(1000, 10, false, 10);
    for (let t = 6000; t <= 60_000; t += 6000) expect(w.tick(t, 10, false, t)).toBe('ok');
    expect(w.tick(61_100, 10, false, 99_999)).toBe('stalled');
  });

  it('reset remet aussi le suivi du cache à zéro', () => {
    const w = new StallWatch(0);
    w.tick(1000, 10, false, 10);
    w.reset(40_000);
    expect(w.tick(54_000, 10, false, 10)).toBe('ok');
    expect(w.tick(55_100, 10, false, 10)).toBe('stalled');
  });

  it('lecture stable : durée depuis la dernière interruption du progrès ; une pause ne l’interrompt pas', () => {
    const w = new StallWatch(0);
    expect(w.stableFor(5000)).toBe(0);
    w.tick(1000, 1, false);
    w.tick(2000, 2, false);
    expect(w.stableFor(5000)).toBe(4000);
    w.tick(3000, 2, false); // position figée à ce relevé : interruption
    expect(w.stableFor(3000)).toBe(0);
    w.tick(4000, 3, false);
    expect(w.tick(10_000, 3, true)).toBe('ok'); // pause
    expect(w.stableFor(10_000)).toBe(6000);
  });
});

describe('lien lent : réouverture (SlowLinkWatch)', () => {
  /** Relevés à 1 Hz de `from` à `to` (secondes), tampon actif ou non, cache inconnu, lecture à 10 s. */
  const feed = (w: SlowLinkWatch, from: number, to: number, buffering: boolean): ('ok' | 'reopen')[] => {
    const out: ('ok' | 'reopen')[] = [];
    for (let s = from; s <= to; s++) out.push(w.tick(s * 1000, 10, buffering, false, null));
    return out;
  };

  it('3 épisodes de tampon (au moins 2 relevés chacun) dans la fenêtre : réouverture', () => {
    const w = new SlowLinkWatch();
    w.reset(0);
    expect(feed(w, 61, 62, true)).toEqual(['ok', 'ok']);
    expect(feed(w, 63, 69, false)).not.toContain('reopen');
    expect(feed(w, 70, 71, true)).toEqual(['ok', 'ok']);
    expect(feed(w, 72, 79, false)).not.toContain('reopen');
    expect(feed(w, 80, 81, true)).toEqual(['ok', 'reopen']);
  });

  it('20 s de tampon cumulés dans la fenêtre : réouverture, même en un seul épisode', () => {
    const w = new SlowLinkWatch();
    w.reset(0);
    expect(feed(w, 61, 80, true)).not.toContain('reopen'); // 19 s
    expect(feed(w, 81, 81, true)).toEqual(['reopen']); // 20 s
  });

  it('un relevé de tampon isolé ne compte pas, ni comme épisode ni comme durée', () => {
    const w = new SlowLinkWatch();
    w.reset(0);
    for (let s = 61; s <= 120; s++) expect(w.tick(s * 1000, 10, s % 2 === 1, false, null)).toBe('ok');
  });

  it('démarrage : 60 s ignorées, le tampon de cette période ne compte pas', () => {
    const w = new SlowLinkWatch();
    w.reset(0);
    expect(feed(w, 1, 59, true)).not.toContain('reopen'); // tampon continu, mais ignoré
    expect(feed(w, 60, 62, true)).toEqual(['ok', 'ok', 'ok']);
  });

  it('recherche : 10 s ignorées, les épisodes de cette période ne comptent pas', () => {
    const w = new SlowLinkWatch();
    w.reset(0);
    w.seeked(100_000);
    expect(feed(w, 100, 101, true)).toEqual(['ok', 'ok']);
    expect(feed(w, 102, 102, false)).toEqual(['ok']);
    expect(feed(w, 103, 104, true)).toEqual(['ok', 'ok']);
    expect(feed(w, 105, 105, false)).toEqual(['ok']);
    expect(feed(w, 106, 107, true)).toEqual(['ok', 'ok']);
    expect(feed(w, 108, 109, false)).toEqual(['ok', 'ok']);
    expect(feed(w, 110, 111, true)).toEqual(['ok', 'ok']); // 1er épisode compté
    expect(feed(w, 112, 119, false)).not.toContain('reopen');
    expect(feed(w, 120, 121, true)).toEqual(['ok', 'ok']); // 2e
    expect(feed(w, 122, 129, false)).not.toContain('reopen');
    expect(feed(w, 130, 131, true)).toEqual(['ok', 'reopen']); // 3e
  });

  it('pause ou fin (idle) : rien ne compte, même avec du tampon', () => {
    const w = new SlowLinkWatch();
    w.reset(0);
    for (let s = 61; s <= 120; s++) expect(w.tick(s * 1000, 10, true, true, null)).toBe('ok');
    expect(feed(w, 121, 122, true)).toEqual(['ok', 'ok']); // un seul épisode depuis la reprise
  });

  it('deux réouvertures séparées d’au moins 90 s', () => {
    const w = new SlowLinkWatch();
    w.reset(0);
    expect(feed(w, 61, 62, true)).toEqual(['ok', 'ok']);
    expect(feed(w, 63, 69, false)).not.toContain('reopen');
    expect(feed(w, 70, 71, true)).toEqual(['ok', 'ok']);
    expect(feed(w, 72, 79, false)).not.toContain('reopen');
    expect(feed(w, 80, 81, true)).toEqual(['ok', 'reopen']); // 1re à 81 s, sur 3 épisodes
    w.reset(81_000);
    expect(feed(w, 142, 143, true)).toEqual(['ok', 'ok']);
    expect(feed(w, 144, 149, false)).not.toContain('reopen');
    expect(feed(w, 150, 151, true)).toEqual(['ok', 'ok']);
    expect(feed(w, 152, 157, false)).not.toContain('reopen');
    expect(feed(w, 158, 159, true)).toEqual(['ok', 'ok']); // 3 épisodes, mais délai de 90 s
    expect(feed(w, 160, 171, false)).toEqual([...Array(11).fill('ok'), 'reopen']); // 2e à 171 s = 81 s + 90 s
  });

  describe('critère préventif (réserve courte et cache qui n’avance pas)', () => {
    it('réserve de 1 s, cache figé : réouverture 60 s après la première mesure (à 61 s)', () => {
      const w = new SlowLinkWatch();
      w.reset(0);
      for (let s = 60; s <= 120; s++) expect(w.tick(s * 1000, 10, false, false, 11)).toBe('ok');
      expect(w.tick(121_000, 10, false, false, 11)).toBe('reopen');
    });

    it('réserve de 3 s pile : pas suspect', () => {
      const w = new SlowLinkWatch();
      w.reset(0);
      for (let s = 60; s <= 200; s++) expect(w.tick(s * 1000, 10, false, false, 13)).toBe('ok');
    });

    it('réserve courte mais cache qui avance au rythme normal : pas suspect', () => {
      const w = new SlowLinkWatch();
      w.reset(0);
      for (let s = 60; s <= 200; s++) expect(w.tick(s * 1000, s, false, false, s + 2)).toBe('ok');
    });

    it('cache inconnu (null) : critère ignoré', () => {
      const w = new SlowLinkWatch();
      w.reset(0);
      for (let s = 60; s <= 200; s++) expect(w.tick(s * 1000, 10, false, false, null)).toBe('ok');
    });

    it('cache à 0 (VLC intégré, sans demuxer-cache-time) : 10 min de lecture fluide sans réouverture (LAST-510)', () => {
      const w = new SlowLinkWatch();
      w.reset(0);
      for (let s = 1; s <= 600; s++) expect(w.tick(s * 1000, s, false, false, 0)).toBe('ok');
    });

    it('cache à 0 : les mises en tampon répétées rouvrent toujours (LAST-510)', () => {
      const w = new SlowLinkWatch();
      w.reset(0);
      const run = (from: number, to: number, buf: boolean) => { const o: string[] = []; for (let s = from; s <= to; s++) o.push(w.tick(s * 1000, 10, buf, false, 0)); return o; };
      run(61, 62, true);
      run(63, 69, false);
      run(70, 71, true);
      run(72, 79, false);
      expect(run(80, 81, true)).toEqual(['ok', 'reopen']);
    });
  });

  it('épisodes plus vieux que 5 min oubliés', () => {
    const w = new SlowLinkWatch();
    w.reset(0);
    expect(feed(w, 61, 62, true)).toEqual(['ok', 'ok']); // A
    expect(feed(w, 63, 69, false)).not.toContain('reopen');
    expect(feed(w, 70, 71, true)).toEqual(['ok', 'ok']); // B
    expect(feed(w, 72, 72, false)).toEqual(['ok']);
    expect(feed(w, 400, 401, true)).toEqual(['ok', 'ok']); // A et B ont plus de 5 min : oubliés, C seul
    expect(feed(w, 402, 409, false)).not.toContain('reopen');
    expect(feed(w, 410, 411, true)).toEqual(['ok', 'ok']); // C et D
    expect(feed(w, 412, 419, false)).not.toContain('reopen');
    expect(feed(w, 420, 421, true)).toEqual(['ok', 'reopen']); // C, D et E
  });
});

describe('essais après une lecture stable', () => {
  it('remis à zéro seulement après 2 min de lecture stable, avec un essai et la vue courante seule essayée', () => {
    expect(attemptsAfterStable(3, 4, 119_999)).toBeNull();
    expect(attemptsAfterStable(0, 4, 500_000)).toBeNull();
    expect(attemptsAfterStable(3, 4, 120_000)).toEqual({ attempts: 0, tried: new Set([4]) });
  });
});

describe('clavier', () => {
  const ctx = { panelOpen: false, typing: false };

  it('raccourcis du lecteur', () => {
    expect(keyToAction(' ', ctx)).toEqual({ type: 'toggle-play' });
    expect(keyToAction('ArrowLeft', ctx)).toEqual({ type: 'seek', by: -SEEK_STEP });
    expect(keyToAction('ArrowRight', ctx, { shift: true })).toEqual({ type: 'seek', by: 3 * SEEK_STEP });
    expect(keyToAction('ArrowUp', ctx)).toEqual({ type: 'volume', by: 0.05 });
    expect(keyToAction('ArrowDown', ctx)).toEqual({ type: 'volume', by: -0.05 });
    expect(keyToAction('f', ctx)).toEqual({ type: 'fullscreen' });
    expect(keyToAction('M', ctx)).toEqual({ type: 'mute' });
    expect(keyToAction('s', ctx)).toEqual({ type: 'skip' });
    expect(keyToAction('p', ctx)).toEqual({ type: 'pip' });
    expect(keyToAction('c', ctx)).toEqual({ type: 'panel', name: 'subtitles' });
    expect(keyToAction('a', ctx)).toEqual({ type: 'panel', name: 'audio' });
    expect(keyToAction('n', ctx)).toEqual({ type: 'next' });
    expect(keyToAction('Escape', ctx)).toEqual({ type: 'back' });
    expect(keyToAction('x', ctx)).toBeNull();
  });

  it('touches média des télécommandes (TV LG)', () => {
    expect(keyToAction('MediaPlay', ctx)).toEqual({ type: 'play' });
    expect(keyToAction('MediaPause', ctx)).toEqual({ type: 'pause' });
    expect(keyToAction('MediaFastForward', ctx)).toEqual({ type: 'seek', by: 3 * SEEK_STEP });
    expect(keyToAction('MediaRewind', ctx)).toEqual({ type: 'seek', by: -3 * SEEK_STEP });
    expect(keyToAction('MediaStop', ctx)).toEqual({ type: 'back' });
  });

  it('les combinaisons du navigateur et les champs de saisie ne sont pas détournés', () => {
    expect(keyToAction('f', ctx, { ctrl: true })).toBeNull();
    expect(keyToAction('f', { ...ctx, typing: true })).toBeNull();
    expect(keyToAction('Escape', { ...ctx, typing: true })).toEqual({ type: 'back' });
    // Espace met en pause même quand un bouton du lecteur a le focus (il ne réduit plus l'écran par erreur).
    expect(keyToAction(' ', ctx)).toEqual({ type: 'toggle-play' });
  });

  it('panneau ouvert : les flèches le parcourent', () => {
    const open = { ...ctx, panelOpen: true };
    expect(keyToAction('ArrowDown', open)).toEqual({ type: 'nav', dir: 'down' });
    expect(keyToAction('ArrowUp', open)).toEqual({ type: 'nav', dir: 'up' });
    expect(keyToAction('Escape', open)).toEqual({ type: 'back' });
    expect(keyToAction('f', open)).toEqual({ type: 'fullscreen' });
  });

  it('volume borné par pas de 5 %', () => {
    expect(stepVolume(0.98, 0.05)).toBe(1);
    expect(stepVolume(0.02, -0.05)).toBe(0);
    expect(stepVolume(0.5, 0.05)).toBe(0.55);
  });
});

describe('coque Windows (mpv)', () => {
  it('détection du transport Qt', () => {
    expect(isShellEnvironment({})).toBe(false);
    expect(isShellEnvironment({ qt: { webChannelTransport: {} } })).toBe(true);
  });

  it('pistes mpv converties', () => {
    const list = [
      { id: 1, type: 'video' },
      { id: 1, type: 'audio', lang: 'fre', codec: 'eac3', 'audio-channels': 6, selected: true },
      { id: 2, type: 'audio', lang: 'eng', codec: 'aac', 'audio-channels': 2 },
      { id: 3, type: 'sub', lang: 'fre', codec: 'subrip', selected: true },
    ];
    const audio = mpvAudioTracks(list);
    expect(audio.map((t) => [t.id, t.lang, t.selected])).toEqual([['1', 'fr', true], ['2', 'en', false]]);
    expect(audio[0]!.label).toBe('Français · Dolby Digital+ 5.1');
    expect(mpvSubtitleTracks(list)[0]).toMatchObject({ id: '3', lang: 'fr', selected: true });
  });

  it('syntaxe de loadfile selon la version de mpv', () => {
    expect(mpvVersionAtLeast('0.39.0', '0.39')).toBe(true);
    expect(mpvVersionAtLeast('0.38.0', '0.39')).toBe(false);
    expect(mpvVersionAtLeast('mpv 1.0', '0.39')).toBe(true);
    expect(loadfileArgs('u', 0, true)).toEqual(['u']);
    expect(loadfileArgs('u', 30, true)).toEqual(['u', 'replace', '-1', 'start=+30']);
    expect(loadfileArgs('u', 30, false)).toEqual(['u', 'replace', 'start=+30']);
  });
});

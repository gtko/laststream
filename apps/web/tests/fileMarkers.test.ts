// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ByteSource, type FetchRange } from '../src/thumbs';
import { readMkvChapters } from '../src/thumbs/mkvChapters';
import { classifyChapterTitle, embyChapterSegments, FILE_CONFIDENCE, jellyfinSegments, mergeSegments, plexSegments, segmentsFromChapters } from '../src/player/fileMarkers';
import { chapterCandidate } from '../src/player/fileMarkersLoad';
import { activeSkip, autoSkipEnabled } from '../src/player/skip';
import { toNativeSegments } from '../src/player/native';

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

function served(file: Uint8Array): { fetchRange: FetchRange; log: [number, number][] } {
  const log: [number, number][] = [];
  const fetchRange: FetchRange = async (start, end) => {
    log.push([start, end]);
    if (start >= file.length) return { data: new Uint8Array(0), total: file.length };
    return { data: file.slice(start, Math.min(end + 1, file.length)), total: file.length };
  };
  return { fetchRange, log };
}

async function chaptersOf(file: Uint8Array): Promise<{ chapters: Awaited<ReturnType<typeof readMkvChapters>>; requests: number }> {
  const s = served(file);
  const src = new ByteSource(s.fetchRange, { headBytes: 64 * 1024 });
  await src.open();
  return { chapters: await readMkvChapters(src), requests: s.log.length };
}

describe('chapitres MKV lus par plages', () => {
  it('lit les chapitres nommés (titre UTF-8, début, fin) en une requête', async () => {
    const { chapters, requests } = await chaptersOf(fixture('chapters.mkv'));
    expect(chapters.map((c) => c.title)).toEqual(['Cold open', 'Générique d\'ouverture', 'Chapitre 2', 'End Credits']);
    expect(chapters[1]).toMatchObject({ start: 2, end: 12 });
    expect(requests).toBe(1);
  });

  it('donne une intro et un générique, pas le cold open ni « Chapitre 2 »', async () => {
    const { chapters } = await chaptersOf(fixture('chapters.mkv'));
    expect(segmentsFromChapters(chapters, 30)).toEqual([
      { kind: 'intro', start: 2, end: 12, confidence: FILE_CONFIDENCE },
      { kind: 'credits', start: 24, end: 30, confidence: FILE_CONFIDENCE },
    ]);
  });

  it('chapitres placés après les Clusters : retrouvés par le SeekHead', async () => {
    const size = (n: number): number[] => [0x01, ...[0, 0, 0, 0, 0, 0, 0].map((_, i) => Math.floor(n / 256 ** (6 - i)) % 256)];
    const el = (id: number[], body: number[]): number[] => [...id, ...size(body.length), ...body];
    const u = (n: number, bytes: number): number[] => Array.from({ length: bytes }, (_, i) => Math.floor(n / 256 ** (bytes - 1 - i)) % 256);
    const text = (t: string): number[] => [...new TextEncoder().encode(t)];
    const atom = (start: number, end: number, title: string): number[] => el([0xb6], [
      ...el([0x91], u(start * 1e9, 8)), ...el([0x92], u(end * 1e9, 8)), ...el([0x80], el([0x85], text(title))),
    ]);
    const chapters = el([0x10, 0x43, 0xa7, 0x70], el([0x45, 0xb9], [...atom(0, 90, 'Opening'), ...atom(90, 1300, 'Part A')]));
    const cluster = el([0x1f, 0x43, 0xb6, 0x75], new Array(200_000).fill(0));
    const seekHeadLen = 4 + 8 + (2 + 8 + 2 + 8 + 4 + 2 + 8 + 8);
    const seekHead = el([0x11, 0x4d, 0x9b, 0x74], el([0x4d, 0xbb], [...el([0x53, 0xab], [0x10, 0x43, 0xa7, 0x70]), ...el([0x53, 0xac], u(seekHeadLen + cluster.length, 8))]));
    expect(seekHead.length).toBe(seekHeadLen);
    const segment = el([0x18, 0x53, 0x80, 0x67], [...seekHead, ...cluster, ...chapters]);
    const file = new Uint8Array([...el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], text('matroska'))), ...segment]);
    const { chapters: found } = await chaptersOf(file);
    expect(found.map((c) => [c.title, c.start, c.end])).toEqual([['Opening', 0, 90], ['Part A', 90, 1300]]);
  });

  it('fichier sans chapitres ou pas Matroska : aucun', async () => {
    expect((await chaptersOf(fixture('h264.mkv'))).chapters).toEqual([]);
    expect((await chaptersOf(fixture('h264.mp4'))).chapters).toEqual([]);
  });
});

describe('titres de chapitres', () => {
  it.each([
    ['Opening', 'intro'], ['OP', 'intro'], ['Générique de début', 'intro'], ['オープニング', 'intro'],
    ['Ending', 'credits'], ['ED 2', 'credits'], ['Générique de fin', 'credits'],
    ['Previously on', 'recap'], ['Précédemment', 'recap'], ['Preview', 'preview'], ['Générique', 'bare'],
    ['Chapter 3', undefined], ['Prologue', undefined], ['', undefined],
  ])('%s → %s', (title, kind) => expect(classifyChapterTitle(title)).toBe(kind));

  it('« Générique » seul : intro au début, générique de fin après la moitié ; segment trop court ignoré', () => {
    const segs = segmentsFromChapters([
      { start: 0, end: 60, title: 'Générique' }, { start: 60, end: 1300, title: 'Partie 1' },
      { start: 1300, end: null, title: 'Générique' }, { start: 100, end: 103, title: 'Recap' },
    ], 1400);
    expect(segs.map((s) => [s.kind, s.start, s.end])).toEqual([['intro', 0, 60], ['credits', 1300, 1400]]);
  });
});

describe('repères des serveurs de médias', () => {
  it('Plex : marqueurs intro / générique (ms), le premier générique seulement', () => {
    const meta = { MediaContainer: { Metadata: [{ Marker: [
      { type: 'intro', startTimeOffset: 30_000, endTimeOffset: 85_000 },
      { type: 'credits', startTimeOffset: 1_250_000, endTimeOffset: 1_300_000, final: false },
      { type: 'credits', startTimeOffset: 1_340_000, endTimeOffset: 1_380_000, final: true },
      { type: 'commercial', startTimeOffset: 0, endTimeOffset: 10_000 },
    ] }] } };
    expect(plexSegments(meta, 1380).map((s) => [s.kind, s.start, s.end])).toEqual([['intro', 30, 85], ['credits', 1250, 1300]]);
  });

  it('Plex sans marqueurs : chapitres nommés', () => {
    const meta = { MediaContainer: { Metadata: [{ Chapter: [{ tag: 'Intro', startTimeOffset: 0, endTimeOffset: 40_000 }, { tag: 'Act 1', startTimeOffset: 40_000, endTimeOffset: 900_000 }] }] } };
    expect(plexSegments(meta, 1200).map((s) => s.kind)).toEqual(['intro']);
  });

  it('Jellyfin : MediaSegments (ticks de 100 ns), types inconnus ignorés', () => {
    const data = { Items: [
      { Type: 'Intro', StartTicks: 300_000_000, EndTicks: 900_000_000 },
      { Type: 'Outro', StartTicks: 12_000_000_000, EndTicks: 12_600_000_000 },
      { Type: 'Commercial', StartTicks: 0, EndTicks: 100_000_000 },
    ] };
    expect(jellyfinSegments(data).map((s) => [s.kind, s.start, s.end])).toEqual([['intro', 30, 90], ['credits', 1200, 1260]]);
  });

  it('Emby : marqueurs IntroStart / IntroEnd / CreditsStart', () => {
    const item = { Chapters: [
      { StartPositionTicks: 0, Name: 'Chapitre 1', MarkerType: 'Chapter' },
      { StartPositionTicks: 150_000_000, MarkerType: 'IntroStart' },
      { StartPositionTicks: 750_000_000, MarkerType: 'IntroEnd' },
      { StartPositionTicks: 13_000_000_000, MarkerType: 'CreditsStart' },
    ] };
    expect(embyChapterSegments(item, 1350).map((s) => [s.kind, s.start, s.end])).toEqual([['intro', 15, 75], ['credits', 1300, 1350]]);
  });
});

describe('fusion et seuils de confiance', () => {
  it('les repères du fichier remplacent ceux des bases pour le même type, les autres restent', () => {
    const own = [{ kind: 'intro' as const, start: 10, end: 70, confidence: 0.95 }];
    const db = [{ kind: 'intro' as const, start: 12, end: 68 }, { kind: 'recap' as const, start: 0, end: 9 }];
    expect(mergeSegments(own, db)).toEqual([db[1], own[0]]);
  });

  it('pas de bouton pour une intro peu sûre ; saut automatique seulement au-dessus de 0,7', () => {
    expect(activeSkip([{ kind: 'intro', start: 0, end: 60, confidence: 0.3 }], 10)).toBeNull();
    expect(activeSkip([{ kind: 'intro', start: 0, end: 60, confidence: 0.6 }], 10)).not.toBeNull();
    expect(activeSkip([{ kind: 'intro', start: 0, end: 60 }], 10)).not.toBeNull();
    const on = () => true;
    expect(autoSkipEnabled('intro', on, false, 0.6)).toBe(false);
    expect(autoSkipEnabled('intro', on, false, 0.95)).toBe(true);
    expect(autoSkipEnabled('intro', on, false)).toBe(true);
  });

  it('lecteur natif : mêmes règles (intro peu sûre retirée, générique gardé)', () => {
    const out = toNativeSegments([{ kind: 'intro', start: 0, end: 60, confidence: 0.3 }, { kind: 'credits', start: 1200, end: 1260, confidence: 0.3 }]);
    expect(out.map((s) => s.kind)).toEqual(['credits']);
  });

  it('seules les adresses http non HLS / MP4 sont lues par plages', () => {
    expect(chapterCandidate('https://h.example/dl/abc/Serie.S01E01.mkv')).toBe(true);
    expect(chapterCandidate('http://127.0.0.1:11470/abcd/0')).toBe(true);
    expect(chapterCandidate('https://h.example/x/index.m3u8')).toBe(false);
    expect(chapterCandidate('https://h.example/film.mp4?t=1')).toBe(false);
    expect(chapterCandidate('blob:https://app/123')).toBe(false);
  });
});

/* Chapitres d'un Matroska (MKV / WebM) lus par plages d'octets : l'en-tête du Segment, puis l'élément Chapters (trouvé avant
 * le premier Cluster ou par le SeekHead). Sert aux boutons « Passer l'intro / le générique » quand le fichier nomme ses chapitres. */

import { type ByteSource, Cursor } from './bytes';
import { elements, readId, readSize, uint } from './mkv';

const ID = {
  EBML: 0x1a45dfa3, Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
  Cluster: 0x1f43b675, Chapters: 0x1043a770, EditionEntry: 0x45b9, EditionFlagHidden: 0x45bd, EditionFlagDefault: 0x45db,
  EditionFlagOrdered: 0x45dd, ChapterAtom: 0xb6, ChapterTimeStart: 0x91, ChapterTimeEnd: 0x92, ChapterFlagHidden: 0x98,
  ChapterFlagEnabled: 0x4598, ChapterDisplay: 0x80, ChapString: 0x85,
} as const;

/** Les chapitres tiennent en quelques Ko ; au-delà, le fichier est ignoré. */
const MAX_CHAPTERS_BYTES = 1024 * 1024;
const MAX_SEEKHEAD_BYTES = 64 * 1024;

export interface FileChapter {
  /** Secondes depuis le début du fichier. */
  start: number;
  /** Fin en secondes, ou null si le fichier ne la donne pas (le chapitre court jusqu'au suivant). */
  end: number | null;
  title: string;
}

const utf8 = (b: Uint8Array): string => new TextDecoder('utf-8', { fatal: false }).decode(b).replace(/\0+$/, '');

/** Chapitres de l'édition par défaut (sinon la première visible) ; les éditions ordonnées (montage virtuel) sont ignorées. */
function parseChapters(b: Uint8Array): FileChapter[] {
  const editions: Array<{ isDefault: boolean; chapters: FileChapter[] }> = [];
  for (const root of elements(b, 0, b.length)) {
    if (root.id !== ID.Chapters) continue;
    for (const ed of elements(b, root.data, root.end)) {
      if (ed.id !== ID.EditionEntry) continue;
      let hidden = false, isDefault = false, ordered = false;
      const chapters: FileChapter[] = [];
      for (const f of elements(b, ed.data, ed.end)) {
        if (f.id === ID.EditionFlagHidden) hidden = uint(b, f.data, f.end) === 1;
        else if (f.id === ID.EditionFlagDefault) isDefault = uint(b, f.data, f.end) === 1;
        else if (f.id === ID.EditionFlagOrdered) ordered = uint(b, f.data, f.end) === 1;
        else if (f.id === ID.ChapterAtom) {
          let start = -1, end: number | null = null, title = '', on = true;
          for (const g of elements(b, f.data, f.end)) {
            if (g.id === ID.ChapterTimeStart) start = uint(b, g.data, g.end) / 1e9;
            else if (g.id === ID.ChapterTimeEnd) end = uint(b, g.data, g.end) / 1e9;
            else if (g.id === ID.ChapterFlagHidden && uint(b, g.data, g.end) === 1) on = false;
            else if (g.id === ID.ChapterFlagEnabled && uint(b, g.data, g.end) === 0) on = false;
            else if (g.id === ID.ChapterDisplay && title === '') {
              for (const h of elements(b, g.data, g.end)) if (h.id === ID.ChapString) { title = utf8(b.subarray(h.data, h.end)); break; }
            }
          }
          if (on && start >= 0) chapters.push({ start, end: end !== null && end > start ? end : null, title });
        }
      }
      if (!hidden && !ordered && chapters.length) editions.push({ isDefault, chapters });
    }
  }
  const pick = editions.find((e) => e.isDefault) ?? editions[0];
  if (!pick) return [];
  const list = [...pick.chapters].sort((x, y) => x.start - y.start);
  // Fin absente : début du chapitre suivant.
  return list.map((c, i) => ({ ...c, end: c.end ?? (list[i + 1] ? list[i + 1].start : null) }));
}

/** Chapitres d'un MKV / WebM ; [] si le fichier n'en a pas ou n'est pas un Matroska. */
export async function readMkvChapters(src: ByteSource, signal?: AbortSignal): Promise<FileChapter[]> {
  const cursor = new Cursor(src, 64 * 1024);
  const head = await cursor.bytes(0, 64, signal);
  const ebml = readId(head, 0);
  if (ebml === null || ebml.id !== ID.EBML) return [];
  const ebmlSize = readSize(head, ebml.len);
  if (ebmlSize === null || ebmlSize.value < 0) return [];
  const segAt = ebml.len + ebmlSize.len + ebmlSize.value;
  const segHead = await cursor.bytes(segAt, 16, signal);
  const seg = readId(segHead, 0);
  const segSize = seg === null ? null : readSize(segHead, seg.len);
  if (seg === null || seg.id !== ID.Segment || segSize === null) return [];
  const segmentData = segAt + seg.len + segSize.len;
  const fileSize = src.size ?? Number.MAX_SAFE_INTEGER;
  const segmentEnd = segSize.value < 0 ? fileSize : Math.min(fileSize, segmentData + segSize.value);

  const header = async (at: number): Promise<{ id: number; data: number; size: number } | null> => {
    const h = await cursor.bytes(at, 12, signal);
    const id = readId(h, 0);
    const sz = id === null ? null : readSize(h, id.len);
    return id === null || sz === null ? null : { id: id.id, data: at + id.len + sz.len, size: sz.value };
  };
  /** Élément entier (en-tête compris), ou null s'il est trop gros ou tronqué. */
  const whole = async (at: number, h: { data: number; size: number }, max: number): Promise<Uint8Array | null> => {
    if (h.size < 0 || h.size > max) return null;
    const len = h.data - at + h.size;
    const b = await cursor.bytes(at, len, signal);
    return b.length === len ? b : null;
  };

  let chaptersAt = -1;
  const seekTargets: number[] = [];
  let off = segmentData;
  for (let guard = 0; guard < 64 && off < segmentEnd; guard += 1) {
    const h = await header(off);
    if (h === null || h.id === ID.Cluster || h.size < 0) break;
    if (h.id === ID.Chapters) { chaptersAt = off; break; }
    if (h.id === ID.SeekHead) {
      const b = await whole(off, h, MAX_SEEKHEAD_BYTES);
      if (b !== null) {
        for (const sh of elements(b, 0, b.length)) {
          for (const s of elements(b, sh.data, sh.end)) {
            if (s.id !== ID.Seek) continue;
            let sid = 0, pos = -1;
            for (const f of elements(b, s.data, s.end)) {
              if (f.id === ID.SeekID) sid = uint(b, f.data, f.end);
              else if (f.id === ID.SeekPosition) pos = uint(b, f.data, f.end);
            }
            if (sid === ID.Chapters && pos >= 0) seekTargets.push(segmentData + pos);
          }
        }
      }
    }
    off = h.data + h.size;
  }
  if (chaptersAt < 0 && seekTargets.length) chaptersAt = seekTargets[0];
  if (chaptersAt < 0) return [];
  const h = await header(chaptersAt);
  if (h === null || h.id !== ID.Chapters) return [];
  const b = await whole(chaptersAt, h, MAX_CHAPTERS_BYTES);
  return b === null ? [] : parseChapters(b);
}

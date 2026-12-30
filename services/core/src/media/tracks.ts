export interface AudioTrack {
  lang: string;
  codec: string;
  channels?: number;
  atmos?: boolean;
  name?: string;
}

export interface SubtitleTrack {
  lang: string;
  name?: string;
}

const ISO_639_2_TO_1: ReadonlyMap<string, string> = new Map(
  (
    'aar:aa abk:ab afr:af alb:sq sqi:sq amh:am ara:ar arm:hy hye:hy aze:az baq:eu eus:eu bel:be ben:bn ' +
    'bos:bs bre:br bul:bg bur:my mya:my cat:ca chi:zh zho:zh cze:cs ces:cs dan:da dut:nl nld:nl eng:en ' +
    'epo:eo est:et fin:fi fre:fr fra:fr geo:ka kat:ka ger:de deu:de gle:ga glg:gl gre:el ell:el heb:he ' +
    'hin:hi hrv:hr hun:hu ice:is isl:is ind:id ita:it jpn:ja kaz:kk khm:km kor:ko lao:lo lat:la lav:lv ' +
    'lit:lt mac:mk mkd:mk mal:ml may:ms msa:ms mon:mn nob:nb nor:no nno:nn per:fa fas:fa pan:pa pol:pl ' +
    'por:pt rum:ro ron:ro rus:ru slo:sk slk:sk slv:sl spa:es srp:sr swa:sw swe:sv tam:ta tel:te tgl:tl ' +
    'tha:th tur:tr ukr:uk urd:ur vie:vi wel:cy cym:cy yid:yi'
  )
    .split(' ')
    .map((pair): [string, string] => {
      const [iso2 = '', iso1 = ''] = pair.split(':');
      return [iso2, iso1];
    }),
);

export function toIso639_1(code: string): string {
  const lower = code.trim().toLowerCase();
  if (lower.length === 2) return lower;
  return ISO_639_2_TO_1.get(lower) ?? lower;
}

export function normalizeLanguageTag(tag: string | null | undefined): string {
  const primary = (tag ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? '';
  if (!/^[a-z]{2,3}$/.test(primary)) return 'und';
  return toIso639_1(primary);
}

export function mkvCodecName(codecId: string, name?: string): string {
  const id = codecId.toUpperCase();
  if (id.startsWith('A_AAC')) return 'AAC';
  if (id.startsWith('A_AC3')) return 'AC3';
  if (id === 'A_EAC3') return 'EAC3';
  if (id === 'A_AC4') return 'AC4';
  if (id.startsWith('A_DTS')) return /dts[- ]?hd|\bma\b|\bhra\b/i.test(name ?? '') ? 'DTS-HD' : 'DTS';
  if (id === 'A_TRUEHD' || id === 'A_MLP') return 'TrueHD';
  if (id === 'A_OPUS') return 'Opus';
  if (id === 'A_FLAC') return 'FLAC';
  if (id.startsWith('A_MPEG/L3')) return 'MP3';
  if (id.startsWith('A_MPEG/L2')) return 'MP2';
  if (id.startsWith('A_VORBIS')) return 'Vorbis';
  if (id.startsWith('A_PCM')) return 'PCM';
  if (id === 'A_ALAC') return 'ALAC';
  return codecId;
}

export function mp4CodecName(fourcc: string): string {
  switch (fourcc) {
    case 'mp4a':
      return 'AAC';
    case 'ac-3':
      return 'AC3';
    case 'ec-3':
      return 'EAC3';
    case 'ac-4':
      return 'AC4';
    case 'dtsc':
    case 'dtse':
      return 'DTS';
    case 'dtsh':
    case 'dtsl':
      return 'DTS-HD';
    case 'mlpa':
      return 'TrueHD';
    case 'Opus':
    case 'opus':
      return 'Opus';
    case 'fLaC':
      return 'FLAC';
    case '.mp3':
      return 'MP3';
    case 'alac':
      return 'ALAC';
    case 'sowt':
    case 'twos':
    case 'in24':
    case 'in32':
    case 'fl32':
    case 'fl64':
    case 'lpcm':
      return 'PCM';
    default:
      return fourcc.trim();
  }
}

export function detectAtmos(codec: string, name?: string): boolean | undefined {
  if (codec !== 'EAC3' && codec !== 'TrueHD') return undefined;
  return /atmos|\bjoc\b/i.test(name ?? '');
}

export interface AudioTrackInput {
  language: string | null | undefined;
  codec: string;
  channels?: number;
  name?: string;
  atmos?: boolean;
}

export function buildAudioTrack(input: AudioTrackInput): AudioTrack {
  const track: AudioTrack = { lang: normalizeLanguageTag(input.language), codec: input.codec };
  if (input.channels !== undefined) track.channels = input.channels;
  if (input.atmos !== undefined) track.atmos = input.atmos;
  const name = input.name?.trim();
  if (name) track.name = name;
  return track;
}

import { t } from '../i18n';
const TEXT_AGES: Record<string, number> = {
  U: 0, TP: 0, ALL: 0, AL: 0, AT: 0, 'TOUS PUBLICS': 0, 'TOUT PUBLIC': 0, KT: 0, KIJKWIJZER: 0,
  G: 0, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 7, 'TV-Y7-FV': 7, PG: 8, 'TV-PG': 8, 'PG-13': 13, 'TV-14': 14, '14A': 14,
  '18A': 18, R: 17, 'NC-17': 18, 'TV-MA': 18, X: 18, A: 18,
};

export function certAge(cert: string | null | undefined): number | null {
  const c = String(cert ?? '').trim().toUpperCase().replace(/^[-+]/, '');
  if (!c) return null;
  if (/^\d{1,2}\+?$/.test(c)) return Number(c.replace('+', ''));
  const m = /^(?:FSK|BBFC|ESRB)[ -]?(\d{1,2})$/.exec(c);
  if (m) return Number(m[1]);
  return TEXT_AGES[c] ?? null;
}

export function kidAllows(cert: string | null | undefined, maxAge: number): boolean {
  const age = certAge(cert);
  return age !== null && age <= maxAge;
}

const KID_GENRES: readonly number[] = [16, 10751, 10762];

export const kidGenreOk = (ids: readonly number[] | null | undefined): boolean =>
  !!ids && ids.some((g) => KID_GENRES.includes(g));

const CERT_LTE: Record<string, Array<[number, string]>> = {
  FR: [[0, 'U'], [10, '10'], [12, '12'], [16, '16'], [18, '18']],
  CH: [[0, '0'], [10, '10'], [12, '12'], [16, '16'], [18, '18']],
  BE: [[0, 'AL'], [10, '9'], [12, '12'], [16, '16'], [18, '16']],
  LU: [[0, '0'], [10, '6'], [12, '12'], [16, '16'], [18, '18']],
  CA: [[0, 'G'], [10, 'PG'], [12, 'PG'], [16, '14A'], [18, '18A']],
};

export function certLteFor(region: string, maxAge: number): string | null {
  const table = CERT_LTE[region.toUpperCase()];
  if (!table) return null;
  return (table.find(([age]) => maxAge <= age) ?? table[table.length - 1])?.[1] ?? null;
}

export const KID_SECTIONS: ReadonlyArray<readonly [string, string]> = [
  ['dessins', t('Dessins animés')],
  ['famille', t('Films en famille')],
  ['series', t('Séries jeunesse')],
  ['disney', t('Classiques Disney et Pixar')],
  ['anime', t('Animés pour les jeunes')],
  ['nouveautes', t('Nouveautés jeunesse')],
  ['plateformes', t('Plateformes (Disney+, Netflix)')],
  ['tv', t('TV jeunesse')],
];

export function sectionAllowed(allowed: readonly string[] | null | undefined, id: string): boolean {
  if (!allowed || allowed.length === 0) return id !== 'tv';
  return allowed.includes(id);
}

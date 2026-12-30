import { pad2 } from './format';
import { intlLocale } from '../i18n';

export interface EpgProgram {
  channelId: string;
  start: number;
  stop: number;
  title: string;
  desc?: string;
  icon?: string;
  category?: string;
}

export interface GuideChannel {
  epgId: string;
  playId: string | null;
  name: string;
  logo: string;
  num: number | null;
}

export interface Airing {
  channel: GuideChannel;
  start: number;
  stop: number;
  title: string;
  desc: string;
  icon: string;
  category: string;
}

export interface SeedShow {
  name: string;
  aliases?: string[];
  streaming?: string;
}

export const SEED_SHOWS: SeedShow[] = [
  { name: 'La France a un incroyable talent', aliases: ['Incroyable talent', 'La France a un incroyable talent la finale'] },
  { name: 'LOL : qui rit, sort !', aliases: ['LOL qui rit sort', 'LOL'], streaming: 'Prime Video' },
  { name: 'Koh-Lanta', aliases: ['Koh Lanta'] },
  { name: 'The Voice', aliases: ['The Voice la plus belle voix', 'The Voice Kids'] },
  { name: 'Quotidien' },
  { name: 'Top Chef' },
  { name: 'Fort Boyard' },
  { name: 'Les Reines du shopping' },
  { name: 'Danse avec les stars' },
  { name: 'Les 12 coups de midi' },
  { name: 'Questions pour un champion' },
  { name: 'N’oubliez pas les paroles' },
  { name: 'Burger Quiz' },
  { name: 'Tout le monde veut prendre sa place' },
  { name: 'Le Meilleur Pâtissier' },
  { name: 'Cauchemar en cuisine' },
  { name: 'L’amour est dans le pré' },
  { name: 'Mask Singer' },
  { name: 'Star Academy' },
  { name: 'Pékin Express' },
  { name: 'Les Marseillais' },
  { name: 'Touche pas à mon poste', aliases: ['TPMP'] },
  { name: 'C à vous' },
  { name: 'On n’est pas couché' },
  { name: 'Zone interdite' },
  { name: 'Capital' },
  { name: 'Secrets d’histoire' },
  { name: 'Vendredi tout est permis' },
  { name: 'Slam' },
  { name: 'Des chiffres et des lettres' },
  { name: 'Les Grosses Têtes' },
  { name: 'Le Grand Bêtisier', aliases: ['Bêtisier'] },
  { name: 'Rendez-vous en terre inconnue' },
  { name: 'Bienvenue chez nous' },
  { name: 'Les Anges' },
];

const ARTICLES = new Set(['le', 'la', 'les', 'l', 'un', 'une', 'the', 'des']);

export function foldText(s: unknown): string {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function titleKey(s: unknown): string {
  const words = foldText(s).split(' ').filter(Boolean);
  while (words.length > 1 && ARTICLES.has(words[0] ?? '')) words.shift();
  return words.join(' ');
}

function splitProgram(raw: string): { full: string; head: string } {
  let t = String(raw ?? '');
  t = t.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');
  t = t.replace(/\b(?:s|saison|season)\s*\d+\s*(?:e|ep|episode|épisode)?\s*\d*\b/gi, ' ');
  t = t.replace(/\b(?:épisode|episode|ep\.?)\s*\d+(?:\s*\/\s*\d+)?/gi, ' ');
  t = t.replace(/\b(?:inédit|inedit|rediffusion|replay|en direct)\b/gi, ' ');
  return { full: t, head: t.split(/\s[:\-–—]\s|:\s|\s[-–—]\s/)[0] ?? t };
}

export function programKeys(raw: string): string[] {
  const { full, head } = splitProgram(raw);
  return [...new Set([titleKey(full), titleKey(head)].filter(Boolean))];
}

const GENERIC_HEADS = new Set(['documentaire', 'magazine', 'divertissement', 'meteo', 'programmes de la nuit', 'journal', 'reportage', 'emission', 'speciale', 'inedit', 'film', 'serie', 'jeu']);

function showPart(raw: string): string {
  const { full, head } = splitProgram(raw);
  return GENERIC_HEADS.has(titleKey(head)) ? full : head;
}

const tidy = (s: string): string => s.replace(/\s+/g, ' ').replace(/[\s:\-–—]+$/, '').trim();

export function showKey(raw: string): string {
  return titleKey(showPart(raw)) || titleKey(splitProgram(raw).full);
}

export function showName(raw: string): string {
  return tidy(showPart(raw)) || tidy(splitProgram(raw).full);
}

export const epgIdOf = (key: string): string => 'epg:' + key.replace(/ /g, '-');

const SHOW_CATEGORY = /\b(?:divertissement|jeux?|magazine|documentaire|talk|reality|varietes?|emissions?|game|dating)\b|realite/;
const FICTION_CATEGORY = /\b(?:series?|telefilm|films?|cinema|animation|anime|dessin|jeunesse|enfants|clips?)\b/;

export function isShowCategory(cat: string | null | undefined): boolean {
  const c = foldText(cat);
  if (!SHOW_CATEGORY.test(c)) return false;
  return /\bmagazine/.test(c) || !FICTION_CATEGORY.test(c);
}

function distance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 2;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) ? 1 : 2;
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  return long.slice(i + 1) === short.slice(i) ? 1 : 2;
}

export function titleMatches(program: string, show: string, aliases: readonly string[] = []): boolean {
  const progs = programKeys(program);
  if (!progs.length) return false;
  const names = [show, ...aliases].map(titleKey).filter(Boolean);
  return names.some((n) => progs.some((p) => {
    if (p === n) return true;
    if (n.length < 5) return false;
    if (p.startsWith(n + ' ')) return true;
    return n.length >= 10 && p.length >= 10 && distance(p, n) <= 1;
  }));
}

export function airingsFor(
  show: { name: string; aliases?: readonly string[] },
  programs: readonly EpgProgram[],
  channelOf: (p: EpgProgram) => GuideChannel | undefined,
  now: number,
): Airing[] {
  const out: Airing[] = [];
  programs.forEach((p) => {
    if (p.stop <= now || !titleMatches(p.title, show.name, show.aliases)) return;
    const channel = channelOf(p);
    if (channel) out.push({ channel, start: p.start, stop: p.stop, title: p.title, desc: p.desc ?? '', icon: p.icon ?? '', category: p.category ?? '' });
  });
  return out.sort((a, b) => a.start - b.start || (a.channel.num ?? 99) - (b.channel.num ?? 99));
}

export const hhmm = (sec: number): string => { const d = new Date(sec * 1000); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
export const localDate = (sec: number): string => { const d = new Date(sec * 1000); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };

export function dayLabel(sec: number, nowSec: number): string {
  const d = localDate(sec);
  const today = localDate(nowSec);
  if (d === today) return 'Aujourd’hui';
  if (d === localDate(nowSec + 86400)) return 'Demain';
  return new Date(sec * 1000).toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
}

export const isLiveNow = (a: { start: number; stop: number }, now: number): boolean => a.start <= now && now < a.stop;
export const progressPct = (a: { start: number; stop: number }, now: number): number => Math.max(0, Math.min(100, Math.round(((now - a.start) / Math.max(1, a.stop - a.start)) * 100)));

const NEWS_NUMS = new Set([13, 15, 16, 26, 27]);
const FILLER = /^(no data|m[ée]t[ée]o|publicit|programmes? de la nuit|t[ée]l[ée]-?achat|bande-annonce|ma[iî]tre|le (?:19|20)h|jt|journal|info|flash)/i;

export function primeTime(
  programs: readonly EpgProgram[],
  channelOf: (p: EpgProgram) => GuideChannel | undefined,
  date: string,
): Airing[] {
  const best = new Map<string, { a: Airing; overlap: number }>();
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  const from = new Date(y, m - 1, d, 20, 45).getTime() / 1000;
  const to = new Date(y, m - 1, d, 22, 45).getTime() / 1000;
  programs.forEach((p) => {
    if (localDate(p.start) !== date && localDate(p.stop - 1) !== date) return;
    if (FILLER.test(p.title.trim())) return;
    const channel = channelOf(p);
    if (!channel || (channel.num != null && NEWS_NUMS.has(channel.num))) return;
    const overlap = Math.min(p.stop, to) - Math.max(p.start, from);
    if (overlap < 20 * 60) return;
    const cur = best.get(channel.epgId);
    if (!cur || overlap > cur.overlap) best.set(channel.epgId, { a: { channel, start: p.start, stop: p.stop, title: p.title, desc: p.desc ?? '', icon: p.icon ?? '', category: p.category ?? '' }, overlap });
  });
  return [...best.values()].map((x) => x.a).sort((a, b) => (a.channel.num ?? 99) - (b.channel.num ?? 99) || a.start - b.start);
}

export function matchKnown<T extends { name: string; aliases?: readonly string[] }>(title: string, known: readonly T[]): T | null {
  return known.find((k) => titleMatches(title, k.name, k.aliases)) ?? null;
}


export function seedFor(name: string): SeedShow | null {
  return SEED_SHOWS.find((s) => titleMatches(name, s.name, s.aliases)) ?? null;
}

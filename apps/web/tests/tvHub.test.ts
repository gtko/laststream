// Espace TV (#/tele) : programme en cours de chaque chaîne, programme mis en avant, deuxième partie de soirée.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

type Prog = { channelId: string; start: number; stop: number; title: string; icon?: string; category?: string };
type Ch = { epgId: string; playId: string | null; name: string; logo: string; num: number | null };
let nowOnChannels: (g: { channels: Ch[]; programs: Prog[] }, now: number) => Array<{ channel: Ch; cur: Prog; next: Prog | null }>;
let pickHero: (items: Array<{ channel: Ch; cur: Prog; next: Prog | null }>, now: number) => { channel: Ch; cur: Prog } | null;
let secondPart: (g: { channels: Ch[]; programs: Prog[] }, prime: Array<{ channel: Ch; stop: number }>, date: string) => Array<{ channel: Ch; title: string }>;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  ({ nowOnChannels, pickHero, secondPart } = await import('../src/ui/tvHub.js'));
});

const ch = (n: number, playId: string | null = 'c' + n): Ch => ({ epgId: 'e' + n, playId, name: 'Chaîne ' + n, logo: '', num: n });
const at = (h: number, m = 0) => new Date(2026, 11, 7, h, m).getTime() / 1000;
const p = (n: number, h1: number, m1: number, h2: number, m2: number, title: string, extra: Partial<Prog> = {}): Prog =>
  ({ channelId: 'e' + n, start: at(h1, m1), stop: at(h2, m2), title, ...extra });

describe('nowOnChannels', () => {
  it('donne le programme en cours et le suivant, dans l’ordre des chaînes ; une chaîne sans programme en cours est écartée', () => {
    const g = {
      channels: [ch(1), ch(2), ch(3)],
      programs: [p(2, 21, 0, 22, 0, 'B suite'), p(1, 20, 50, 22, 30, 'A'), p(1, 22, 30, 23, 30, 'A suite'), p(2, 20, 0, 21, 0, 'B'), p(3, 22, 0, 23, 0, 'C plus tard')],
    };
    const out = nowOnChannels(g, at(20, 55));
    expect(out.map((x) => [x.channel.num, x.cur.title, x.next?.title ?? null])).toEqual([[1, 'A', 'A suite'], [2, 'B', 'B suite']]);
  });
});

describe('pickHero', () => {
  it('préfère un film ou une série avec image et au moins 20 min à voir, sur les premiers numéros', () => {
    const now = at(21, 0);
    const items = [
      { channel: ch(1), cur: p(1, 20, 0, 21, 10, 'Bientôt fini', { icon: 'https://x/a.jpg', category: 'Film' }), next: null },
      { channel: ch(2), cur: p(2, 20, 55, 23, 0, 'Magazine', { icon: 'https://x/b.jpg', category: 'Magazine' }), next: null },
      { channel: ch(3), cur: p(3, 20, 55, 23, 0, 'Le film', { icon: 'https://x/c.jpg', category: 'Film' }), next: null },
    ];
    expect(pickHero(items, now)?.cur.title).toBe('Le film');
  });

  it('se rabat sur une chaîne lisible quand aucun programme n’a d’image', () => {
    const now = at(21, 0);
    const items = [
      { channel: ch(1, null), cur: p(1, 20, 0, 22, 0, 'Sans lecture'), next: null },
      { channel: ch(2), cur: p(2, 20, 0, 22, 0, 'Lisible'), next: null },
    ];
    expect(pickHero(items, now)?.cur.title).toBe('Lisible');
    expect(pickHero([], now)).toBeNull();
  });
});

describe('secondPart', () => {
  it('le premier programme qui suit la première partie de soirée, avant 0 h 45, d’au moins 15 min', () => {
    const g = {
      channels: [ch(1), ch(2)],
      programs: [p(1, 22, 40, 22, 45, 'Météo'), p(1, 22, 45, 23, 50, 'Débat'), p(2, 22, 50, 23, 40, 'Pas de prime')],
    };
    const prime = [{ channel: ch(1), stop: at(22, 40) }];
    expect(secondPart(g, prime, '2026-12-07').map((x) => [x.channel.num, x.title])).toEqual([[1, 'Débat']]);
  });
});

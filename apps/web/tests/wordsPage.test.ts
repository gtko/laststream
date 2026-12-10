// Page « Mon carnet de mots » (#/mots) ouverte par le routeur : carnet vide, liste (réécoute, retrait), séance de révision
// (retourner la carte, se noter, « À revoir » remet la carte en fin de séance, écran de fin puis retour au carnet).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WordCard } from '../src/karaoke/notebook';

const store = vi.hoisted(() => ({ cards: [] as unknown[] }));
vi.mock('../src/karaoke/notebook', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/karaoke/notebook')>();
  return {
    ...actual,
    listCards: vi.fn(async () => store.cards.slice()),
    putCard: vi.fn(async (c: { id: string }) => { store.cards = store.cards.map((x) => ((x as { id: string }).id === c.id ? c : x)); return c.id; }),
    deleteCard: vi.fn(async (id: string) => { store.cards = store.cards.filter((x) => (x as { id: string }).id !== id); return undefined; }),
  };
});

const started: number[] = [];
class FakeAudioContext {
  destination = {};
  resume = async () => undefined;
  createBuffer = (_ch: number, len: number) => ({ getChannelData: () => new Float32Array(len) });
  createBufferSource = () => ({ buffer: null, connect: () => undefined, start: () => { started.push(1); }, stop: () => undefined });
}

const NOW = Date.now();
const card = (over: Partial<WordCard>): WordCard => ({
  id: 'w1', word: 'élan', lang: 'fr', sentence: 'Quel Élan, vraiment !', sentenceTr: 'What momentum!', senses: ['mouvement vif'],
  title: 'Film libre', mediaKey: 'tt1', time: 12, added: NOW - 1000, due: NOW - 1, interval: 0, ease: 2.5, reps: 0, lapses: 0,
  ...over,
} as WordCard);

let router: typeof import('../src/ui/router.js');
const detail = () => document.getElementById('detail') as HTMLElement;
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setTimeout(r, 0)); };
const click = (sel: string) => { (detail().querySelector(sel) as HTMLElement).click(); };

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  vi.stubGlobal('AudioContext', FakeAudioContext);
  window.scrollTo = () => undefined;
  router = await import('../src/ui/router.js');
});

/** Ouvre #/mots par le routeur (vue chargée à la demande). */
async function openWords() {
  location.hash = '#/mots';
  router.route();
  // Vue chargée à la demande : sous charge (suite complète avec couverture), l'import peut dépasser quelques tours de boucle.
  await vi.waitFor(() => { if (!detail().querySelector('.words-page .words-empty, .words-page .words-item, .words-page .words-card')) throw new Error('carnet pas encore affiché'); }, { timeout: 5000 });
  await settle();
}

beforeEach(() => { started.length = 0; });

describe('carnet de mots', () => {
  it('carnet vide : message d’aide', async () => {
    store.cards = [];
    await openWords();
    expect(detail().querySelector('.words-empty')).not.toBeNull();
  });

  it('liste : mot mis en valeur dans la réplique, réécoute de l’extrait, retrait du carnet', async () => {
    store.cards = [card({ clip: new Int16Array([0, 16384, -16384]) }), card({ id: 'w2', word: 'calme', sentence: 'Tout est calme.', due: NOW + 86400e3, added: NOW - 5000, title: '' })];
    await openWords();
    expect(detail().querySelectorAll('.words-item')).toHaveLength(2);
    expect(detail().querySelector('.words-quote mark')!.textContent).toBe('Élan,');
    click('.words-item[data-id="w1"] [data-words-play]');
    expect(started).toHaveLength(1);
    click('.words-item[data-id="w2"] [data-words-del]');
    await settle();
    expect(detail().querySelectorAll('.words-item')).toHaveLength(1);
  });

  it('révision : retourner, « À revoir » remet la carte en fin de séance, « Bien » la termine', async () => {
    store.cards = [card({ clip: new Int16Array([1, 2]) })];
    await openWords();
    click('[data-words-start]');
    expect(detail().querySelector('.words-card-word')!.textContent).toBe('élan');
    expect(started).toHaveLength(1);
    click('[data-words-flip]');
    expect(detail().querySelectorAll('[data-grade]')).toHaveLength(4);
    expect(detail().querySelector('.words-tr')!.textContent).toBe('What momentum!');
    click('[data-grade="0"]');
    await settle();
    expect(detail().querySelector('.words-progress')!.textContent).toBe('1 / 1');
    click('[data-words-flip]');
    click('[data-grade="2"]');
    await settle();
    expect(detail().querySelector('.words-done')).not.toBeNull();
    click('[data-words-back]');
    await settle();
    expect(detail().querySelector('.words-list')).not.toBeNull();
  });

  it('carte sans définition ni extrait : message à la place des sens', async () => {
    store.cards = [card({ senses: [], sentenceTr: '', title: '' })];
    await openWords();
    click('[data-words-start]');
    click('[data-words-flip]');
    expect(detail().querySelector('.words-back .row-msg')).not.toBeNull();
    expect(started).toHaveLength(0);
  });
});

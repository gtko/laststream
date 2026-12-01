// Rangée « Recommandé pour toi par l'IA » : complétée par les tendances quand il reste peu de titres visibles (moins de vide).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const shell = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
document.body.innerHTML = shell.slice(shell.indexOf('<body>') + 6, shell.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');

const { renderAI } = await import('../src/ui/home.js');
const { state } = await import('../src/ui/state.js');
const { register, toItem } = await import('../src/ui/catalog.js');

const item = (id: number) => register(toItem({ id, title: 'Film ' + id, poster_path: '/p' + id + '.jpg', release_date: '2001-01-01' }, 'movie'));

describe('rangée IA de l’accueil', () => {
  it('une seule recommandation : complétée jusqu’à 8 titres par les tendances, sans doublon', () => {
    document.getElementById('ai-slot')?.remove();
    document.body.insertAdjacentHTML('beforeend', '<div id="ai-slot"></div>');
    const reco = Object.assign(item(1), { reason: 'Parce que tu as aimé X' });
    state.data = { rows: { start: [item(1), ...Array.from({ length: 12 }, (_, i) => item(100 + i))] } } as never;
    state.ai = { status: 'ready', items: [reco] } as never;
    renderAI();
    const keys = [...document.querySelectorAll('#ai [data-tile]')].map((e) => (e as HTMLElement).dataset.tile);
    expect(keys).toHaveLength(8);
    expect(keys[0]).toBe('movie:1');
    expect(new Set(keys).size).toBe(8);
    expect(document.querySelectorAll('#ai .card-why')).toHaveLength(1); // seule la vraie reco porte une raison
  });
});

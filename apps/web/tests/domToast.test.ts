// Éléments fixes de la page et messages brefs (ui/dom) : message simple, bouton d'action, erreur notée avec « Signaler ».
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const fb = vi.hoisted(() => ({ available: false, noted: [] as unknown[] }));
vi.mock('../src/data/feedback', () => ({
  feedbackAvailable: () => fb.available,
  noteError: (e: unknown) => { fb.noted.push(e); return 'err-1'; },
}));

let dom: typeof import('../src/ui/dom');
const toastEl = () => document.getElementById('toast') as HTMLElement;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  dom = await import('../src/ui/dom');
});

describe('messages brefs', () => {
  it('éléments fixes trouvés dans la page', () => {
    expect(dom.detailEl.id).toBe('detail');
    expect(dom.modalBox.classList.contains('modal')).toBe(true);
  });

  it('message simple puis bouton d’action qui ferme le message', () => {
    vi.useFakeTimers();
    dom.toast('Copié');
    expect(toastEl().textContent).toBe('Copié');
    expect(toastEl().classList.contains('is-on')).toBe(true);
    vi.advanceTimersByTime(2500);
    expect(toastEl().classList.contains('is-on')).toBe(false);
    const run = vi.fn();
    dom.toast('Retiré', { action: { label: 'Annuler', run }, ms: 5000 });
    (toastEl().querySelector('.toast-action') as HTMLButtonElement).click();
    expect(run).toHaveBeenCalledOnce();
    expect(toastEl().classList.contains('is-on')).toBe(false);
    vi.useRealTimers();
  });

  it('erreur : notée, bouton « Signaler » seulement si le feedback est disponible', () => {
    dom.toastError('Échec', new Error('réseau'), 'listes');
    expect(fb.noted.at(-1)).toMatchObject({ where: 'listes', title: 'Échec', message: 'réseau' });
    expect(toastEl().querySelector('.toast-action')).toBeNull();
    fb.available = true;
    dom.toastError('Échec', 'texte');
    expect(fb.noted.at(-1)).toMatchObject({ where: 'app', message: 'texte' });
    expect(toastEl().querySelector('.toast-action')).not.toBeNull();
    dom.toastError('Échec', 42);
    expect(fb.noted.at(-1)).toMatchObject({ message: '' });
  });
});

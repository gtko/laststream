// Panneaux des Réglages en HTML pur : Lecture, Langues, Cet appareil, scènes sensibles.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { setResolutionCap } from '../src/data/prefs';

let P: typeof import('../src/ui/settingsPanels');

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  P = await import('../src/ui/settingsPanels');
});

const dom = (html: string) => { const w = document.createElement('div'); w.innerHTML = html; return w; };
const labels = (w: Element, sel: string) => Array.from(w.querySelectorAll(sel + ' .set-row-l')).map((e) => e.textContent);

beforeEach(() => localStorage.clear());

describe('Lecture', () => {
  it('l’essentiel d’abord : séries, lancement, qualité ; le reste sous « Plus de réglages »', () => {
    setResolutionCap('720p');
    const w = dom(P.playbackPanel());
    expect(w.firstElementChild!.matches('[data-set-preview="playback"]')).toBe(true);
    const main = Array.from(w.children).filter((c) => c.matches('.set-card')).flatMap((c) => labels(c, ':scope'));
    expect(main).toEqual(['Passer l’intro', 'Passer le récapitulatif', 'Enchaîner l’épisode suivant', 'Rappel tard le soir', 'Quand j’appuie sur Lire', 'Qualité']);
    expect(w.querySelector('[data-set-seg="quality"] [aria-checked="true"]')!.getAttribute('data-val')).toBe('eco');
    expect(w.querySelector('[data-seg-desc="quality"]')!.textContent).toBe('Jusqu’en 720p');
    const more = w.querySelector('.set-more-c') as HTMLElement;
    expect(more.hidden).toBe(true);
    expect(labels(more, ':scope')).toEqual(expect.arrayContaining(['Résolution maximale', 'Débit de ma connexion', 'Taille de la mémoire tampon', 'Masquer les spoilers']));
    expect((more.querySelector('[data-set-pref="max-resolution"]') as HTMLSelectElement).value).toBe('720p');
    expect(more.querySelector('#set-cap-msg')!.textContent).toBe('Plafond : 720p.');
  });

  it('textes d’état', () => {
    expect(P.startDesc(true)).toBe('Avec la meilleure source, sans passer par la liste.');
    expect(P.startDesc(false)).toBe('La liste des sources s’ouvre d’abord.');
    expect(P.capStatus('1080p')).toContain('Plafond :');
    expect(P.msgP('x', 'a<b')).toBe('<p class="set-msg" id="x" role="status">a&lt;b</p>');
    expect(P.msgP('x')).toContain('></p>');
  });
});

describe('Langues', () => {
  it('audio, sous-titres, langue de l’application et pays ; apprentissage et règles repliés', () => {
    const w = dom(P.audioPanel());
    expect(w.firstElementChild!.matches('[data-set-preview="audio"]')).toBe(true);
    const main = Array.from(w.children).filter((c) => c.matches('.set-card')).flatMap((c) => labels(c, ':scope'));
    expect(main).toEqual(['Langue audio principale', 'Langue audio secondaire', 'Sous-titres hors langue principale', 'Langue des sous-titres', 'Langue de l’interface', 'Pays']);
    const more = w.querySelector('.set-more-c') as HTMLElement;
    expect(labels(more, ':scope')).toEqual(expect.arrayContaining(['Mode apprentissage', 'Langue apprise', 'Langue']));
    expect((w.querySelector('[data-set-pref="uilang"]') as HTMLSelectElement).value).toBe('auto');
  });
});

describe('Cet appareil', () => {
  it('lecteur et données de l’appareil ; pas de lecteur externe préféré hors iPhone', () => {
    const w = dom(P.devicePanel());
    expect(w.querySelector('[data-player-card] [data-set-pref="external-player"]')).not.toBeNull();
    expect(w.querySelector('[data-player-pref]')).toBeNull();
    expect(w.querySelector('.set-more-c [data-set-clear]')).not.toBeNull();
    expect(w.querySelector('.set-more-c')!.textContent).toContain('Données de cet appareil');
    expect(P.showPreferredPlayer('web')).toBe(false);
    expect(dom(P.preferredCardHTML()).querySelector('[data-set-pref="external-preferred"]')).not.toBeNull();
    expect(P.ENGINE_CHOICES.map(([c]) => c)).toEqual(['auto', 'mpv', 'libvlc']);
  });
});

describe('Scènes sensibles', () => {
  it('une catégorie par interrupteur, tout désactivé par défaut, et le mode de masquage', () => {
    const w = dom(P.sensitiveCard());
    const sw = Array.from(w.querySelectorAll('[role="switch"]'));
    expect(sw.map((s) => s.getAttribute('data-set-pref'))).toEqual(['sensitive-nudity', 'sensitive-suggestive', 'sensitive-blood', 'sensitive-monster']);
    expect(sw.every((s) => s.getAttribute('aria-checked') === 'false')).toBe(true);
    expect((w.querySelector('[data-set-pref="sensitive-mode"]') as HTMLSelectElement).value).toBe('blur');
  });
});

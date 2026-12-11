// Bande-annonce à la télécommande (mode TV) : touches, barre posée sous la vidéo, commandes envoyées à YouTube.
import { afterEach, describe, expect, it } from 'vitest';
import { attachTrailerRemote, trailerKey, tvTrailerParams } from '../src/ui/trailerRemote';

describe('touches de la bande-annonce', () => {
  it('OK met en pause / relance, sauf sur ✕ (qui ferme)', () => {
    expect(trailerKey('Enter', 'play')).toEqual({ type: 'toggle' });
    expect(trailerKey('Enter', 'none')).toEqual({ type: 'toggle' });
    expect(trailerKey('Enter', 'close')).toBeNull();
    expect(trailerKey('MediaPlayPause', 'close')).toEqual({ type: 'toggle' });
  });

  it('les flèches passent d’un bouton à l’autre ; sur la barre, gauche / droite font ±10 s', () => {
    expect(trailerKey('ArrowRight', 'play')).toEqual({ type: 'focus', to: 'seek' });
    expect(trailerKey('ArrowLeft', 'seek')).toEqual({ type: 'seek', by: -10 });
    expect(trailerKey('ArrowRight', 'seek')).toEqual({ type: 'seek', by: 10 });
    expect(trailerKey('ArrowUp', 'seek')).toEqual({ type: 'focus', to: 'close' });
    expect(trailerKey('ArrowDown', 'close')).toEqual({ type: 'focus', to: 'play' });
    expect(trailerKey('ArrowDown', 'seek')).toEqual({ type: 'focus', to: 'seek' });
    expect(trailerKey('ArrowLeft', 'play')).toEqual({ type: 'focus', to: 'play' });
    expect(trailerKey('ArrowLeft', 'none')).toEqual({ type: 'focus', to: 'play' });
    expect(trailerKey('Escape', 'play')).toBeNull();
  });
});

describe('barre de télécommande', () => {
  afterEach(() => { delete document.documentElement.dataset.device; document.body.replaceChildren(); });

  function setup() {
    const box = document.createElement('div');
    const iframe = document.createElement('iframe');
    const close = document.createElement('button');
    box.append(iframe);
    document.body.append(close, box);
    const sent: string[] = [];
    const win = { postMessage: (m: string) => sent.push(JSON.parse(m).func ?? JSON.parse(m).event) };
    Object.defineProperty(iframe, 'contentWindow', { value: win });
    return { box, iframe, close, sent, win };
  }
  const press = (key: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

  it('hors mode TV : rien ne change', () => {
    const { box, iframe, close } = setup();
    expect(tvTrailerParams()).toBe('');
    attachTrailerRemote(box, iframe, close)();
    expect(box.querySelector('.tr-bar')).toBeNull();
  });

  it('mode TV : sélection sur Lecture, pause, avance sur la barre, ✕ par le haut, arrêt propre', () => {
    document.documentElement.dataset.device = 'tv';
    expect(tvTrailerParams()).toBe('&controls=0');
    const { box, iframe, close, sent, win } = setup();
    const stop = attachTrailerRemote(box, iframe, close);
    expect(iframe.tabIndex).toBe(-1);
    // YouTube annonce la lecture : 20 s sur 100.
    window.dispatchEvent(new MessageEvent('message', { origin: 'https://www.youtube-nocookie.com', source: win as never, data: JSON.stringify({ info: { playerState: 1, currentTime: 20, duration: 100 } }) }));
    expect(box.querySelector('.tr-time')?.textContent).toContain('/ 1:40');
    expect(document.activeElement?.className).toBe('tr-play');
    press('Enter');
    expect(sent).toContain('pauseVideo');
    (box.querySelector('.tr-play') as HTMLElement).click();
    expect(sent).toContain('playVideo');
    press('ArrowRight');
    expect(document.activeElement?.className).toBe('tr-seek');
    press('ArrowRight');
    expect(sent).toContain('seekTo');
    press('ArrowUp');
    expect(document.activeElement).toBe(close);
    stop();
    expect(box.querySelector('.tr-bar')).toBeNull();
    sent.length = 0;
    press('Enter');
    expect(sent).toEqual([]);
  });
});

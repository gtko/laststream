// Panneau Audio et sous-titres : pistes groupées, sous-titres, traduction dessous et synchronisation.
import { describe, expect, it } from 'vitest';
import { tracksHtml, type TracksPanel } from '../src/player/panels';
import { DEFAULT_SUB_STYLE } from '../src/player/subs';

const data = (over: Partial<TracksPanel['subs']> = {}): TracksPanel => ({
  audio: {
    groups: [{ name: 'Français', items: [
      { track: { id: 1, selected: true }, label: 'Français 5.1', detail: 'AC3', badges: ['VF'], chips: [] },
      { track: { id: 2 }, label: 'Français stéréo', detail: 'AAC', chips: [] },
    ] }],
    note: '', canTranscode: true,
  },
  subs: {
    sync: { canAuto: true, state: 'collecting', seconds: 5, target: 20 },
    offset: 0, rate: '1', style: DEFAULT_SUB_STYLE, selectedId: 's1',
    sections: [{ title: 'Intégrés', groups: [{ name: 'Anglais', items: [
      { track: { id: 's1', renderable: true }, label: 'English', chips: ['Synchronisé avec ce fichier'] },
      { track: { id: 's2', renderable: false }, label: 'PGS', unsupported: 'Format image', chips: [] },
    ] }] }],
    second: [{ id: 'fr', label: 'Français' }], secondaryId: 'fr',
    ...over,
  },
});

describe('tracksHtml', () => {
  it('liste les pistes audio groupées, la piste choisie cochée, et le transcodage', () => {
    const host = document.createElement('div');
    host.innerHTML = tracksHtml(data());
    const audio = host.querySelectorAll('[data-col="audio"] .lp-opt');
    expect(audio.length).toBe(2);
    expect(audio[0]!.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('[data-col="audio"] .lp-badges')!.textContent).toBe('VF');
    expect(host.querySelector('[data-act="force-hls"]')).not.toBeNull();
  });

  it('sous-titres : pastille de synchro, piste illisible désactivée, traduction dessous', () => {
    const host = document.createElement('div');
    host.innerHTML = tracksHtml(data());
    expect(host.querySelector('.lp-tag.is-sync')).not.toBeNull();
    const pgs = host.querySelector('[data-act="sub"][data-id="s2"]') as HTMLButtonElement;
    expect(pgs.disabled).toBe(true);
    expect(pgs.textContent).toContain('Format image');
    expect(host.querySelector('[data-act="sub2"][data-id="fr"]')!.getAttribute('aria-checked')).toBe('true');
    expect(host.querySelector('.lp-bar i')!.getAttribute('style')).toContain('25%');
  });

  it('aucune piste audio ni sous-titre : messages vides', () => {
    const d = data({ sections: [], second: [], sync: { canAuto: false, state: 'idle', seconds: 0, target: 0 } });
    d.audio = { groups: [], note: 'Piste unique' };
    const html = tracksHtml(d);
    expect(html).toContain('Piste unique');
    expect(html).toContain('lp-empty');
  });
});

// Mode apprentissage sur mpv : quand le texte des sous-titres arrive après le choix du second, la page prend le relais
// (traduction en petit sous la langue apprise) au lieu de laisser mpv l'afficher en haut de l'image.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

let mpvSubTexts: (p: never) => readonly string[] | null;
beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  ({ mpvSubTexts } = await import('../src/player/sessionTracks'));
});

function setup(info: Record<string, string> = {}, swapped = false) {
  const sent: Array<[string, unknown]> = [];
  const engine = {
    kind: 'mpv', p: {} as Record<string, unknown>, mpvDual: false, ipc: { info, send: (e: string, a: unknown) => sent.push([e, a]) },
    setSubtitleTrack: (id: string) => sent.push(['sid', id]), setSecondarySubtitleTrack: (id: string) => sent.push(['sid2', id]),
  };
  const subs = { secondaryId: '3', selectedId: 'x:en', native: false, native2: true, swapped };
  return { sent, engine, p: { engine, subs } };
}

describe('mpv : traduction dessinée par la page', () => {
  it('reste à mpv tant que la coque n’a envoyé aucun texte', () => {
    const { p, sent } = setup();
    expect(mpvSubTexts(p as never)).toBeNull();
    expect(sent).toEqual([]);
  });

  it('prend le relais dès le premier texte du second sous-titre (premier dessiné par la page)', () => {
    const { p, engine, sent } = setup();
    engine.p['secondary-sub-text'] = 'Les profits tirés';
    expect(mpvSubTexts(p as never)).toEqual(['', 'Les profits tirés']);
    expect(sent).toEqual([['mpv-set-prop', ['sub-visibility', false]], ['mpv-set-prop', ['secondary-sub-visibility', false]]]);
  });

  it('capacité annoncée par la coque : relais immédiat, et l’échange des pistes est défait', () => {
    const { p, sent } = setup({ subtitleText: 'true' }, true);
    p.subs.native = true;
    expect(mpvSubTexts(p as never)).toEqual(['', '']);
    expect(sent.slice(0, 2)).toEqual([['sid', 'x:en'], ['sid2', '3']]);
    expect(p.subs.swapped).toBe(false);
  });
});

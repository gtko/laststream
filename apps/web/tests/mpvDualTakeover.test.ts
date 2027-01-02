import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

let mpvSubTexts: (p: never) => readonly string[] | null;
let textSubsFirst: typeof import('../src/player/sessionTracks').textSubsFirst;
beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  ({ mpvSubTexts, textSubsFirst } = await import('../src/player/sessionTracks'));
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

describe('vidéo envoyée directement à l’écran', () => {
  function direct(directOut: boolean, native: boolean) {
    const { p, engine, sent } = setup({ subtitleText: 'true' });
    Object.assign(engine, { directOut, p: { 'sub-text': 'Bonjour' } });
    Object.assign(p.subs, { secondaryId: null, native, native2: false });
    return { p, sent };
  }

  it('la page dessine le sous-titre intégré choisi, sans rien changer dans mpv', () => {
    const { p, sent } = direct(true, true);
    expect(mpvSubTexts(p as never)).toEqual(['Bonjour', '']);
    expect(sent).toEqual([]);
  });

  it('sortie par la puce graphique ou sous-titre externe : mpv ou la page comme avant', () => {
    expect(mpvSubTexts(direct(false, true).p as never)).toBeNull();
    expect(mpvSubTexts(direct(true, false).p as never)).toBeNull();
  });

  it('à langue égale, un sous-titre texte passe avant une image', () => {
    const list = [{ id: '1', codec: 'hdmv_pgs_subtitle' }, { id: '2', codec: 'subrip' }, { id: '3', codec: 'ass' }];
    expect(textSubsFirst(list as never).map((t) => t.id)).toEqual(['2', '3', '1']);
  });
});

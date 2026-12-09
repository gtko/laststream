import { describe, expect, it } from 'vitest';
import { BoxError, type BoxTransport } from '../src/data/tvBox';
import { BOX_CANDIDATES, detectBoxes, guideFromHeader, readIptv, readIptvInput } from '../src/data/tvDetect';

const M3U = '#EXTM3U x-tvg-url="http://epg.example/guide.xml.gz,http://other.example/b.xml"\n#EXTINF:-1 tvg-id="tf1.fr" group-title="Généralistes",TF1\nhttp://iptv.example/1.ts\n#EXTINF:-1,France 2\nhttp://iptv.example/2.ts\n';
const transport = (body: string, status = 200): BoxTransport & { urls: string[] } => {
  const urls: string[] = [];
  const hop = async (req: { url: string }) => { urls.push(req.url); return { status, headers: {}, body: new TextEncoder().encode(body) }; };
  return { native: hop, fetchHttp: hop, urls };
};

describe('detectBoxes', () => {
  it('interroge les box connues, garde ce qui répond et dit pourquoi le reste manque', async () => {
    expect(BOX_CANDIDATES.map((c) => c.id)).toEqual(['freebox', 'hdhomerun', 'fritzbox']);
    const found = await detectBoxes(async (c) => {
      if (c.id === 'freebox') return [{ id: 'box:1' } as never];
      if (c.id === 'hdhomerun') throw new BoxError('web_unavailable');
      throw new BoxError('unreachable');
    });
    expect(found).toEqual([
      { id: 'freebox', channels: [{ id: 'box:1' }] },
      { id: 'hdhomerun', channels: [], missing: 'web' },
      { id: 'fritzbox', channels: [], missing: 'none' },
    ]);
  });
});

describe('readIptvInput', () => {
  it('reconnaît un compte Xtream (get.php) et en déduit la playlist complète et le guide', () => {
    expect(readIptvInput(' http://srv.example:8080/get.php?username=bob&password=p%40ss ')).toEqual({
      kind: 'xtream',
      url: 'http://srv.example:8080/get.php?username=bob&password=p%40ss&type=m3u_plus&output=ts',
      guideUrl: 'http://srv.example:8080/xmltv.php?username=bob&password=p%40ss',
    });
  });
  it('garde le type et la sortie choisis, et accepte player_api.php', () => {
    expect(readIptvInput('https://srv.example/get.php?username=a&password=b&type=m3u&output=m3u8').url).toBe('https://srv.example/get.php?username=a&password=b&type=m3u&output=m3u8');
    expect(readIptvInput('https://srv.example/sub/player_api.php?username=a&password=b')).toMatchObject({ kind: 'xtream', url: 'https://srv.example/sub/get.php?username=a&password=b&type=m3u_plus&output=ts' });
  });
  it('un lien M3U simple reste tel quel ; le reste est refusé', () => {
    expect(readIptvInput('http://iptv.example/list.m3u')).toEqual({ kind: 'm3u', url: 'http://iptv.example/list.m3u', guideUrl: '' });
    expect(readIptvInput('http://srv.example/get.php?username=a')).toMatchObject({ kind: 'm3u' });
    expect(readIptvInput('pas une adresse').kind).toBe('invalid');
    expect(readIptvInput('ftp://x.example/a.m3u').kind).toBe('invalid');
  });
});

describe('guideFromHeader', () => {
  it('lit x-tvg-url ou url-tvg (premier lien), sinon rien', () => {
    expect(guideFromHeader(M3U)).toBe('http://epg.example/guide.xml.gz');
    expect(guideFromHeader('﻿#EXTM3U url-tvg="https://e.example/g.xml"\n')).toBe('https://e.example/g.xml');
    expect(guideFromHeader('#EXTM3U\n#EXTINF:-1 x-tvg-url="http://no.example"')).toBe('');
    expect(guideFromHeader('#EXTM3U x-tvg-url="javascript:alert(1)"')).toBe('');
  });
});

describe('readIptv', () => {
  it('lit la playlist et retrouve le guide de son en-tête', async () => {
    const tr = transport(M3U);
    const out = await readIptv(readIptvInput('http://iptv.example/list.m3u'), 'pl1', tr);
    expect(out.channels.map((c) => c.name)).toEqual(['TF1', 'France 2']);
    expect(out.guideUrl).toBe('http://epg.example/guide.xml.gz');
    expect(tr.urls).toEqual(['http://iptv.example/list.m3u']);
  });
  it('compte Xtream : le guide du compte passe avant celui de l’en-tête', async () => {
    const out = await readIptv(readIptvInput('http://srv.example/get.php?username=a&password=b'), 'pl2', transport(M3U));
    expect(out.guideUrl).toBe('http://srv.example/xmltv.php?username=a&password=b');
  });
  it('refuse une entrée invalide et une réponse qui n’est pas une playlist', async () => {
    await expect(readIptv(readIptvInput('nope'), 'x', transport(M3U))).rejects.toMatchObject({ code: 'invalid_url' });
    await expect(readIptv(readIptvInput('http://a.example/l.m3u'), 'x', transport('<html>'))).rejects.toMatchObject({ code: 'not_m3u' });
  });
});

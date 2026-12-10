// Accessoires des vidéos des « Premiers pas » (record.mjs) : curseur visible, faux serveur Jellyfin, film de démonstration.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Curseur dessiné dans la page (la vidéo de Playwright n'en montre aucun) : flèche blanche qui suit la souris, onde au clic.
 * Script d'initialisation, sérialisé tel quel dans chaque page.
 */
export const CURSOR_SCRIPT = `(() => {
  const install = () => {
    if (document.getElementById('__onb_cursor')) return;
    const style = document.createElement('style');
    style.textContent = '#__onb_cursor{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transition:transform .05s linear;filter:drop-shadow(0 2px 4px rgba(0,0,0,.55))}' +
      '.__onb_click{position:fixed;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #ff5a36;z-index:2147483646;pointer-events:none;animation:__onb_ripple .6s ease-out forwards}' +
      '@keyframes __onb_ripple{from{transform:scale(.3);opacity:1}to{transform:scale(1.4);opacity:0}}';
    document.documentElement.appendChild(style);
    const c = document.createElement('div');
    c.id = '__onb_cursor';
    c.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2.5l15.5 9.2-6.6 1.5 3.7 7.2-3 1.5-3.7-7.2L5 19.6z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>';
    c.style.transform = 'translate(640px,360px)';
    document.documentElement.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'; }, true);
    addEventListener('mousedown', (e) => {
      const r = document.createElement('div');
      r.className = '__onb_click';
      r.style.left = e.clientX + 'px';
      r.style.top = e.clientY + 'px';
      document.documentElement.appendChild(r);
      setTimeout(() => r.remove(), 700);
    }, true);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', install); else install();
})();`;

const MOVIES = [
  ['Le Dernier Phare', 2019, 1001], ['Nuit Blanche à Lisbonne', 2021, 1002], ['Les Âmes du Nord', 2016, 1003], ['Orbite', 2022, 1004],
  ['Le Grand Saut', 2018, 1005], ['Mirage', 2020, 1006], ['La Maison des Brumes', 2015, 1007], ['Cavale', 2023, 1008],
];

const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(body) });

/** Faux serveur Jellyfin sur http://jellyfin.maison:8096 : informations publiques, connexion, quelques films. */
export function jellyfinMock(route, url) {
  if (url.hostname !== 'jellyfin.maison') return false;
  if (route.request().method() === 'OPTIONS') {
    route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST' } });
    return true;
  }
  if (url.pathname.endsWith('/System/Info/Public')) json(route, { ServerName: 'Jellyfin du salon', Version: '10.11.0', Id: 'srv1' });
  else if (url.pathname.endsWith('/Users/AuthenticateByName')) json(route, { AccessToken: 'jeton-demo', User: { Id: 'u1', Name: 'alex' } });
  else if (/\/Items$/.test(url.pathname)) {
    json(route, {
      TotalRecordCount: MOVIES.length,
      Items: MOVIES.map(([name, year, id]) => ({
        Id: 'm' + id, Name: name, Type: 'Movie', ProductionYear: year, ProviderIds: { Tmdb: String(id) },
        MediaSources: [{ Id: 's' + id, Protocol: 'File', Path: '/films/' + name + '.mkv', Container: 'mkv', Size: 4e9, RunTimeTicks: 6e10, MediaStreams: [{ Type: 'Video', Codec: 'h264', Height: 1080 }, { Type: 'Audio', Codec: 'aac', Channels: 2, Language: 'fre', IsDefault: true }] }],
      })),
    });
  } else json(route, {});
  return true;
}

/**
 * Film de démonstration (lecture en mode démo) : 40 s de dégradés colorés en mouvement, avec un titre, en VP9/Opus
 * (lisible par le Chromium de Playwright). Généré une fois par ffmpeg ; null sans ffmpeg.
 */
export function makeFilmClip(dir) {
  const out = join(dir, 'film.webm');
  if (existsSync(out)) return out;
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'gradients=s=1280x720:r=25:d=40:c0=0x1b1035:c1=0xff5a36:c2=0x19c3a6:c3=0x0c0b11:nb_colors=4:speed=0.02:type=radial',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', '40', '-c:v', 'libvpx-vp9', '-b:v', '900k', '-c:a', 'libopus', '-shortest', out], { encoding: 'utf8' });
  return r.status === 0 ? out : null;
}

/** Sous-titres du film de démonstration, dans la langue de la vidéo. */
export function subtitleMock(lang) {
  const text = lang === 'fr' ? 'Bon film sur Laststream !' : 'Enjoy the movie on Laststream!';
  return (route, url) => {
    if (!/^\/demo\/media\/.+\.srt$/.test(url.pathname)) return false;
    route.fulfill({ status: 200, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: `1\n00:00:00,500 --> 00:00:40,000\n${text}\n` });
    return true;
  };
}

// TV en direct dans la coque Windows : la page (et donc la fenêtre) ne devient transparente qu'à la première image de mpv.
// Avant, elle l'était dès « Connexion à la chaîne… » et l'on voyait le bureau derrière l'application.
import { afterEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (a: unknown) => void>();
const ipc = { send: vi.fn(), on: (e: string, fn: (a: unknown) => void) => { handlers.set(e, fn); } };

vi.mock('../src/player/shell', async (orig) => ({
  ...(await orig<typeof import('../src/player/shell')>()),
  connectShell: async () => ipc,
  isShellEnvironment: () => true,
}));

const { startExternal, stopExternal } = await import('../src/ui/tvExternal');
// Moteur mpv chargé à la demande par tvExternal (hors démarrage) : déjà en mémoire ici, il arrive dans le même tour.
await import('../src/player/engines');

afterEach(() => { stopExternal(); document.body.innerHTML = ''; });

const tick = () => new Promise((r) => setTimeout(r, 0));
const prop = (name: string, data: unknown) => handlers.get('mpv-prop-change')!({ name, data });
const ready = (loadId: number, r: boolean) => handlers.get('mpv-event-video-ready')!({ loadId, ready: r });

function build() {
  document.body.innerHTML = '<div id="app">accueil</div><div id="player" style="background:#000"><video></video></div>';
  return { app: document.getElementById('app')!, player: document.getElementById('player')!, video: document.querySelector('video')! };
}

describe('TV en direct via mpv : pas de transparence avant la première image', () => {
  it('reste opaque pendant la connexion, s’efface à l’image, puis restaure tout à l’arrêt', async () => {
    const { app, player, video } = build();
    const starting = startExternal('mpv', 'http://127.0.0.1/lt/tv/hls?x', { title: 'M6', container: player });
    await tick(); // le moteur mpv est créé une fois la coque jointe
    prop('mpv-version', 'mpv 0.39.0');
    await starting;
    ready(1, false);
    ready(2, false);
    prop('video-params', { w: 1920, h: 1080 });
    // Connexion à la chaîne : rien n'est transparent, rien n'est masqué.
    expect(player.style.background).toBe('rgb(0, 0, 0)');
    expect(document.body.style.background).toBe('');
    expect(document.documentElement.style.background).toBe('');
    expect(app.style.visibility).toBe('');
    expect(video.style.visibility).toBe('');
    ready(2, true);
    expect(player.style.background).toBe('transparent');
    expect(document.documentElement.style.background).toBe('transparent');
    expect(app.style.visibility).toBe('hidden');
    expect(video.style.visibility).toBe('hidden');
    stopExternal();
    expect(player.style.background).toBe('rgb(0, 0, 0)');
    expect(document.documentElement.style.background).toBe('');
    expect(app.style.visibility).toBe('');
    expect(video.style.visibility).toBe('');
  });

  it('zapping : la page redevient opaque pendant la connexion à la chaîne suivante', async () => {
    const { player } = build();
    const first = startExternal('mpv', 'http://127.0.0.1/a', { title: 'A', container: player });
    await tick();
    prop('mpv-version', 'mpv 0.39.0');
    await first;
    ready(1, false); ready(2, false); prop('video-params', { w: 1, h: 1 }); ready(2, true);
    expect(player.style.background).toBe('transparent');
    await startExternal('mpv', 'http://127.0.0.1/b', { title: 'B', container: player });
    expect(player.style.background).toBe('rgb(0, 0, 0)');
    expect(document.documentElement.style.background).toBe('');
  });
});

describe('garde-fou : un seul endroit rend la page transparente', () => {
  it('seul MpvEngine (engines.ts) pose un fond transparent, à la première image ; tvExternal ne fait que suivre (onClear)', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const root = join(__dirname, '../src');
    const files: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((n) => { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|js)$/.test(n)) files.push(p); });
    walk(root);
    // Tout code qui met `background` à 'transparent' (style inline ou save(..., 'background', 'transparent')) rend la fenêtre
    // de l'application transparente dans la coque : le bureau apparaît tant que mpv n'a rien dessiné.
    const offenders = files.filter((f) => /background['"]?\s*[,=:]\s*(on \? )?'transparent'/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(root.length + 1).replace(/\\/g, '/'));
    expect(offenders.sort()).toEqual(['player/engines.ts', 'ui/tvExternal.ts']);
    // Et tvExternal n'applique sa transparence que depuis onClear, jamais directement avant mpv.load.
    const tv = readFileSync(join(root, 'ui/tvExternal.ts'), 'utf8');
    expect(tv.match(/setTvTransparent\(true/g)).toBeNull();
  });
});

describe('preuve d’image (frameProof)', () => {
  it('la lecture doit avancer d’au moins 1 s, hors attente du tampon', async () => {
    const { playbackMoved } = await import('../src/player/frameProof');
    expect(playbackMoved(10, 10.5, false)).toBe(false);
    expect(playbackMoved(10, 11, false)).toBe(true);
    expect(playbackMoved(10, 12, true)).toBe(false);
  });

  it('contrôle après le délai puis chaque seconde ; annulable', async () => {
    vi.useFakeTimers();
    try {
      const { watchFrameProof, FRAME_FALLBACK_MS } = await import('../src/player/frameProof');
      let moved = false;
      const onProof = vi.fn();
      watchFrameProof(() => moved, () => false, onProof);
      vi.advanceTimersByTime(FRAME_FALLBACK_MS + 5000);
      expect(onProof).not.toHaveBeenCalled();
      moved = true;
      vi.advanceTimersByTime(1000);
      expect(onProof).toHaveBeenCalledTimes(1);
      const other = vi.fn();
      const cancel = watchFrameProof(() => true, () => false, other);
      cancel();
      vi.advanceTimersByTime(FRAME_FALLBACK_MS * 2);
      expect(other).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

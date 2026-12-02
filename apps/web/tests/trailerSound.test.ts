import { beforeAll, describe, expect, it, vi } from 'vitest';

// dom.js lit le squelette de l'application à l'import : on le pose avant de charger le module.
let ambientSrc: typeof import('../src/ui/preview.js').ambientSrc;
let paintSound: typeof import('../src/ui/preview.js').paintSound;
let setPreviewSound: typeof import('../src/ui/preview.js').setPreviewSound;
let noCaptions: typeof import('../src/ui/preview.js').noCaptions;
let ICON: typeof import('../src/ui/icons.js').ICON;
beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div><div id="detail"></div><div id="toast"></div>'
    + '<div id="modal" hidden><div class="modal"><div id="modal-body"></div><button id="modal-close"></button></div></div>';
  ({ ambientSrc, noCaptions, paintSound, setPreviewSound } = await import('../src/ui/preview.js'));
  ({ ICON } = await import('../src/ui/icons.js'));
});

/** Sérialisation DOM d'une icône (le navigateur écrit `<path></path>` là où le modèle écrit `<path/>`). */
const dom = (html: string) => {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d.innerHTML;
};

describe('bouton son de l’aperçu : même rendu que sur la fiche', () => {
  it('muet : haut-parleur barré, « Activer le son » ; son actif : haut-parleur, « Couper le son »', () => {
    const btn = document.createElement('button');
    paintSound(btn, true);
    expect(btn.innerHTML).toBe(dom(ICON.mute));
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(btn.getAttribute('aria-label')).toBe('Activer le son');
    expect(btn.dataset.tip).toBe('Activer le son');
    paintSound(btn, false);
    expect(btn.innerHTML).toBe(dom(ICON.sound));
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(btn.getAttribute('aria-label')).toBe('Couper le son');
    expect(btn.textContent).not.toContain('Son');
  });
});

describe('aperçu muet : jamais de sous-titres à l’arrivée', () => {
  it('ni VF ni VO : cc_load_policy=0, pas de hl ni de cc_lang_pref', () => {
    for (const src of [ambientSrc('abc'), ambientSrc('abc', false)]) {
      expect(src).toContain('cc_load_policy=0');
      expect(src).not.toContain('cc_load_policy=1');
      expect(src).not.toContain('hl=');
      expect(src).not.toContain('cc_lang_pref');
    }
  });
});

/** Iframe factice : `postMessage` reçoit les commandes IFrame API, décodées ici. */
function fakeFrame() {
  const posted: Array<{ func: string; args: unknown[] }> = [];
  const postMessage = vi.fn((msg: string) => posted.push(JSON.parse(msg)));
  const iframe = document.createElement('iframe');
  Object.defineProperty(iframe, 'contentWindow', { value: { postMessage } });
  return { iframe, posted };
}

describe('son de l’aperçu : jamais de sous-titres (LAST-1716)', () => {
  it('VF comme VO : le son retire le module sous-titres, ne le charge jamais', () => {
    for (const vo of [false, true]) {
      const { iframe, posted } = fakeFrame();
      setPreviewSound(iframe, true, vo);
      setPreviewSound(iframe, false, vo);
      expect(posted.map((c) => c.func)).toEqual(['unMute', 'unloadModule', 'mute', 'unloadModule']);
      expect(posted.every((c) => c.func !== 'loadModule' && c.func !== 'setOption')).toBe(true);
    }
  });

  it('noCaptions : module retiré à chaque lecture, écoute arrêtée quand l’iframe quitte la page', () => {
    const { iframe, posted } = fakeFrame();
    document.body.appendChild(iframe);
    const win = (iframe as HTMLIFrameElement).contentWindow;
    const send = (data: unknown) => window.dispatchEvent(new MessageEvent('message', { origin: 'https://www.youtube-nocookie.com', source: win, data: JSON.stringify(data) }));
    noCaptions(iframe);
    expect(posted.filter((c) => c.func).length).toBe(0); // l'abonnement « listening » n'est pas une commande
    send({ event: 'infoDelivery', info: { playerState: 1 } });
    send({ event: 'infoDelivery', info: { playerState: 2 } });
    send({ event: 'infoDelivery', info: { playerState: 1 } });
    expect(posted.filter((c) => c.func).map((c) => c.func)).toEqual(['unloadModule', 'unloadModule']);
    iframe.remove();
    send({ event: 'infoDelivery', info: { playerState: 1 } });
    expect(posted.filter((c) => c.func).length).toBe(2);
  });

  it('noCaptions(once) : seulement au premier lancement, les sous-titres activés à la main restent', () => {
    const { iframe, posted } = fakeFrame();
    document.body.appendChild(iframe);
    const win = (iframe as HTMLIFrameElement).contentWindow;
    const send = (data: unknown) => window.dispatchEvent(new MessageEvent('message', { origin: 'https://www.youtube-nocookie.com', source: win, data: JSON.stringify(data) }));
    const stop = noCaptions(iframe, true);
    send({ event: 'infoDelivery', info: { playerState: 1 } });
    send({ event: 'infoDelivery', info: { playerState: 1 } });
    expect(posted.filter((c) => c.func).length).toBe(1);
    stop();
    iframe.remove();
  });
});

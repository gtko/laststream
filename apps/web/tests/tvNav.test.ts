// Navigation à la télécommande en mode TV : choix de l'élément (fonctions pures), centrage, prise des flèches, bascule du mode.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { centeredScroll, pageScroll, pickEntry, pickNext, rememberInRow, revealCentered, spatialMove, REMOTE_SKIP } from '../src/remote/spatial';
import { onTvArrow, startTvNav } from '../src/ui/tvNav';
import { glideTo } from '../src/remote/glide';

vi.mock('../src/player/sessionLoader', () => ({ isPlayerFull: () => false }));
vi.mock('../src/remote/glide', () => ({ glideTo: vi.fn() }));
vi.mock('../src/ui/tvRail', () => ({ mountTvRail: vi.fn(), openTvRail: vi.fn() }));

const box = (left: number, top: number, width = 100, height = 60) => ({ left, top, width, height });

afterEach(() => {
  document.body.replaceChildren();
  delete document.documentElement.dataset.device;
  vi.restoreAllMocks();
});

describe('choix de la cible', () => {
  it('bas : une voisine un peu plus haute de la même rangée (nom sur deux lignes) n’est pas « dessous »', () => {
    const from = { left: 0, top: 0, width: 150, height: 180 };
    const taller = { left: 170, top: 0, width: 150, height: 210 };
    const below = { left: 0, top: 300, width: 300, height: 120 };
    expect(pickNext(from, [taller, below], 'down')).toBe(1);
    expect(pickNext({ ...taller }, [from, { left: 0, top: -300, width: 150, height: 48 }], 'up')).toBe(1);
  });

  it('bas : la rangée la plus proche d’abord, même si une rangée plus loin est mieux alignée', () => {
    const from = box(0, 0, 400, 200);
    // Pastilles juste dessous mais décalées à droite, rangée d'affiches bien alignée mais plus bas.
    const pills = box(520, 260, 80, 40);
    const farRow = box(0, 700, 300, 300);
    expect(pickNext(from, [farRow, pills], 'down')).toBe(1);
  });

  it('haut : une ligne de pastilles ne s’étend pas à la rangée de dessus, même proche et mieux alignée', () => {
    const from = box(1000, 290, 180, 270);
    const pills = box(300, 190, 340, 42); // filtres « Sorties de la semaine », à gauche
    const tiles = box(900, -20, 420, 155); // rangée du dessus, 155 px plus haut, bien alignée
    expect(pickNext(from, [tiles, pills], 'up')).toBe(1);
  });

  it('bas : dans la ligne la plus proche, l’élément le mieux aligné', () => {
    const from = box(300, 0);
    const line = [box(0, 200), box(280, 230), box(600, 200)];
    expect(pickNext(from, line, 'down')).toBe(1);
  });

  it('entrée dans une rangée : l’affiche entière la plus proche de la colonne d’où l’on vient, jamais de dérive', () => {
    const items = [box(-200, 0), box(260, 0), box(40, 0), box(1400, 0)];
    expect(pickEntry(items, { left: 0, right: 1280 }, 90)).toBe(2); // juste dessous
    expect(pickEntry(items, { left: 0, right: 1280 }, 300)).toBe(1);
    expect(pickEntry(items, { left: 0, right: 1280 }, 1300)).toBe(1); // l'affiche coupée à droite ne compte qu'en dernier
    expect(pickEntry([box(0, 0), box(200, 0)], { left: 0, right: 1280 }, 150)).toBe(0); // à égalité : la plus à gauche
    expect(pickEntry([box(1400, 0), box(1600, 0)], { left: 0, right: 1280 }, 0)).toBe(0); // rien d'entier : la plus proche
    expect(pickEntry([], { left: 0, right: 1280 }, 0)).toBe(-1);
  });
});

describe('centrage', () => {
  it('centre l’élément dans la zone, borné au début et à la fin', () => {
    expect(centeredScroll({ scroll: 0, start: 900, size: 200, view: 1000, max: 5000 })).toBe(500);
    expect(centeredScroll({ scroll: 0, start: 100, size: 200, view: 1000, max: 5000 })).toBe(0);
    expect(centeredScroll({ scroll: 0, start: 4900, size: 200, view: 1000, max: 4000 })).toBe(4000);
  });

  it('tient compte de la barre du haut fixe', () => {
    // Zone visible de 80 à 720 : centre à 400.
    expect(centeredScroll({ scroll: 1000, start: 600, size: 200, view: 720, max: 9000, inset: 80 })).toBe(1300);
  });

  it('page : un élément du premier écran ramène tout en haut (bandeau entier)', () => {
    expect(pageScroll({ scroll: 300, start: 280, size: 50, view: 720, max: 5000 })).toBe(0);
    expect(pageScroll({ scroll: 0, start: 900, size: 200, view: 720, max: 5000 })).toBe(640);
  });

  it('les commandes pensées pour la souris sont sautées', () => {
    const sum = document.createElement('div');
    sum.className = 'score-sum';
    sum.innerHTML = '<button class="link-btn ss-more">Détail</button>';
    expect(sum.firstElementChild!.matches(REMOTE_SKIP)).toBe(true);
    const soon = document.createElement('div');
    soon.className = 'soon-item';
    soon.innerHTML = '<button class="soon-card">Épisode</button><button class="soon-bell">Suivi</button>';
    expect(soon.lastElementChild!.matches(REMOTE_SKIP)).toBe(true);
    expect(soon.firstElementChild!.matches(REMOTE_SKIP)).toBe(false);
    for (const cls of ['t-more', 't-remove', 'hero-arrow', 'hero-dot', 'row-arrow', 'hb-more', 'up-bell', 'sc-seg']) {
      const b = document.createElement('button');
      b.className = cls;
      expect(b.matches(REMOTE_SKIP)).toBe(true);
    }
    const more = document.createElement('button');
    more.className = 'row-link ct-more';
    expect(more.matches(REMOTE_SKIP)).toBe(false);
  });
});

function layout(): HTMLButtonElement[] {
  const list = [0, 1, 2].map((i) => {
    const b = document.createElement('button');
    b.textContent = String(i);
    b.getBoundingClientRect = () => DOMRect.fromRect({ x: i * 200, y: 300, width: 150, height: 80 });
    return b;
  });
  document.body.append(...list);
  return list;
}

const arrow = (key: string, init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });

describe('flèches en mode TV', () => {
  it('rien n’est choisi : le premier élément ; puis droite passe au voisin, centré en douceur', () => {
    const [a, b] = layout() as [HTMLButtonElement, HTMLButtonElement];
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    expect(spatialMove('right')).toBe(true);
    expect(document.activeElement).toBe(a);
    expect(spatialMove('right')).toBe(true);
    expect(document.activeElement).toBe(b);
    scroll.mockRestore();
  });

  it('hors mode TV, ou touche déjà prise par la page : la flèche n’est pas touchée', () => {
    layout();
    const off = arrow('ArrowRight');
    onTvArrow(off);
    expect(off.defaultPrevented).toBe(false);
    document.documentElement.dataset.device = 'tv';
    const taken = arrow('ArrowRight');
    taken.preventDefault();
    onTvArrow(taken);
    expect(document.activeElement).toBe(document.body);
  });

  it('mode TV : la flèche est toujours prise (jamais le déplacement natif de la WebView)', () => {
    layout();
    document.documentElement.dataset.device = 'tv';
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    // Bas : rien dessous, la flèche est quand même prise et la page défile pour lire la suite.
    const e = arrow('ArrowDown');
    onTvArrow(e);
    expect(e.defaultPrevented).toBe(true);
    // Touche maintenue : pas plus d'un pas toutes les 110 ms.
    const r1 = arrow('ArrowRight', { repeat: true });
    const r2 = arrow('ArrowRight', { repeat: true });
    onTvArrow(r1);
    const after = document.activeElement;
    onTvArrow(r2);
    expect(r2.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(after);
  });

  it('focus sorti de l’écran (lecture d’un texte) : la flèche vers lui le recentre d’abord, sans bouger', () => {
    document.documentElement.dataset.device = 'tv';
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 10000 });
    Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, get: () => 3000, set: (v: number) => { void v; } });
    const above = at(document.body, 0, -900);
    const off = at(document.body, 0, -400);
    off.focus();
    vi.mocked(glideTo).mockClear();
    onTvArrow(arrow('ArrowUp'));
    expect(document.activeElement).toBe(off);
    expect(glideTo).toHaveBeenCalled();
    expect(above.isConnected).toBe(true);
    delete (document.documentElement as unknown as { scrollHeight?: number }).scrollHeight;
    delete (document.documentElement as unknown as { scrollTop?: number }).scrollTop;
  });

  it('dans un champ de texte, gauche et droite restent au curseur, sauf au bord du texte (case de code, champ vide)', () => {
    const input = document.createElement('input');
    input.value = 'abc';
    document.body.append(input);
    document.documentElement.dataset.device = 'tv';
    const press = (key: string, at: number) => {
      input.setSelectionRange(at, at);
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      Object.defineProperty(e, 'target', { value: input });
      onTvArrow(e);
      return e.defaultPrevented;
    };
    expect(press('ArrowLeft', 1)).toBe(false); // le curseur recule
    expect(press('ArrowRight', 1)).toBe(false);
    expect(press('ArrowLeft', 0)).toBe(true); // début du texte : on passe au voisin
    expect(press('ArrowRight', 3)).toBe(true); // fin du texte
    input.setSelectionRange(0, 2); // sélection : le champ garde la touche
    const e = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });
    Object.defineProperty(e, 'target', { value: input });
    onTvArrow(e);
    expect(e.defaultPrevented).toBe(false);
    const num = document.createElement('input');
    num.type = 'number'; // pas de curseur lisible : la flèche passe au voisin
    document.body.append(num);
    const n = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    Object.defineProperty(n, 'target', { value: num });
    onTvArrow(n);
    expect(n.defaultPrevented).toBe(true);
  });

  it('curseur horizontal (note en étoiles) : gauche / droite lui restent, haut / bas en sortent', () => {
    document.documentElement.dataset.device = 'tv';
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const above = at(document.body, 0, 100);
    const stars = at(document.body, 0, 300);
    stars.setAttribute('role', 'slider');
    const below = at(document.body, 0, 500);
    const press = (key: string) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      stars.focus();
      Object.defineProperty(e, 'target', { value: stars });
      onTvArrow(e);
      return e.defaultPrevented;
    };
    expect(press('ArrowRight')).toBe(false); // la note change, la navigation ne touche à rien
    expect(document.activeElement).toBe(stars);
    expect(press('ArrowDown')).toBe(true);
    expect(document.activeElement).toBe(below);
    expect(press('ArrowUp')).toBe(true);
    expect(document.activeElement).toBe(above);
  });

  it('fenêtre plein écran ouverte (éditeur de profil) : la télécommande reste dedans', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const behind = at(document.body, 0, 300);
    const dlg = document.createElement('div');
    dlg.setAttribute('aria-modal', 'true');
    dlg.getClientRects = () => [DOMRect.fromRect({ x: 0, y: 0, width: 1280, height: 720 })] as unknown as DOMRectList;
    document.body.append(dlg);
    const top = at(dlg, 0, 100);
    const inside = at(dlg, 0, 500);
    top.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(inside);
    expect(behind.isConnected).toBe(true);
  });

  it('titre resté focalisé (page remplie après coup) : la page qui se remplit lui reprend le focus', async () => {
    document.documentElement.dataset.device = 'tv';
    const { keepFocus } = await import('../src/ui/tvNav');
    const h1 = document.createElement('h1');
    h1.tabIndex = -1;
    document.body.append(h1);
    h1.focus();
    const b = at(document.body, 0, 200); // rangées arrivées plus tard
    keepFocus();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(document.activeElement).toBe(b);
  });

  it('focus donné tout seul : jamais la barre fixe du haut, même quand la page est encore vide', async () => {
    document.documentElement.dataset.device = 'tv';
    const { keepFocus } = await import('../src/ui/tvNav');
    const bar = document.createElement('div');
    bar.style.position = 'fixed';
    document.body.append(bar);
    at(bar, 0, 10);
    keepFocus();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(document.activeElement).toBe(document.body);
    const card = at(document.body, 0, 300); // contenu arrivé
    keepFocus();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(document.activeElement).toBe(card);
  });

  it('focus perdu en mode TV : redonné aussitôt (jamais sous le lecteur)', async () => {
    document.documentElement.dataset.device = 'tv';
    const { keepFocus } = await import('../src/ui/tvNav');
    const b = at(document.body, 0, 100);
    keepFocus();
    keepFocus(); // une seule fois par image
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(document.activeElement).toBe(b);
    b.blur();
    const player = document.createElement('div');
    player.id = 'player';
    document.body.append(player);
    keepFocus();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(document.activeElement).toBe(document.body);
  });

  it('startTvNav : focus() sans saut du navigateur en mode TV (le centrage doux s’en charge), une seule installation', () => {
    const native = HTMLElement.prototype.focus;
    const seen: Array<FocusOptions | undefined> = [];
    HTMLElement.prototype.focus = function record(this: HTMLElement, o?: FocusOptions) { seen.push(o); };
    try {
      startTvNav();
      startTvNav();
      const b = document.createElement('button');
      b.focus();
      document.documentElement.dataset.device = 'tv';
      b.focus({ focusVisible: true } as FocusOptions);
    } finally {
      HTMLElement.prototype.focus = native;
    }
    expect(seen).toEqual([undefined, { focusVisible: true, preventScroll: true }]);
  });

  it('titre de page focalisé par la vue en mode TV : le focus part sur le premier élément de l’écran', async () => {
    startTvNav();
    document.documentElement.dataset.device = 'tv';
    const h1 = document.createElement('h1');
    h1.tabIndex = -1;
    h1.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 50, width: 400, height: 40 });
    document.body.append(h1);
    const first = at(document.body, 0, 200);
    h1.focus();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(document.activeElement).toBe(first);
  });

  it('écrans d’avant l’app (« Qui regarde ? ») : navigation sans menu ; ensuite le menu, jamais ouvert par-dessus une fenêtre', async () => {
    document.documentElement.dataset.device = 'tv';
    vi.resetModules(); // module neuf : ni navigation ni menu installés
    const { startTvNav, onTvArrow } = await import('../src/ui/tvNav');
    const { mountTvRail, openTvRail } = await import('../src/ui/tvRail');
    startTvNav(false);
    expect(mountTvRail).not.toHaveBeenCalled();
    const dlg = document.createElement('div');
    dlg.setAttribute('aria-modal', 'true');
    dlg.getClientRects = () => [DOMRect.fromRect({ x: 0, y: 0, width: 1280, height: 720 })] as unknown as DOMRectList;
    document.body.append(dlg);
    const only = at(dlg, 0, 100);
    only.focus();
    onTvArrow(arrow('ArrowLeft'));
    expect(openTvRail).not.toHaveBeenCalled();
    startTvNav();
    expect(mountTvRail).toHaveBeenCalledTimes(1);
    startTvNav();
    expect(mountTvRail).toHaveBeenCalledTimes(1);
    onTvArrow(arrow('ArrowLeft'));
    expect(openTvRail).not.toHaveBeenCalled(); // fenêtre ouverte
    dlg.remove();
    const page = at(document.body, 0, 100);
    page.focus();
    onTvArrow(arrow('ArrowLeft'));
    expect(openTvRail).toHaveBeenCalled();
  });

  it('titre de page focalisé sur une page vide en mode TV : plus de focus (pas de trait sous le titre)', async () => {
    startTvNav();
    document.documentElement.dataset.device = 'tv';
    const h1 = document.createElement('h1');
    h1.tabIndex = -1;
    document.body.append(h1);
    h1.focus();
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    expect(document.activeElement).toBe(document.body);
  });

  it('focus donné par une vue en mode TV : centré en douceur', () => {
    startTvNav();
    document.documentElement.dataset.device = 'tv';
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 10000 });
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const b = document.createElement('button');
    b.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 3000, width: 100, height: 100 });
    document.body.append(b);
    b.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(glideTo).toHaveBeenCalledWith(document.documentElement, 'top', expect.any(Number)); // glissement doux (remote/glide.ts)
    expect(scroll).not.toHaveBeenCalled();
    delete (document.documentElement as unknown as { scrollHeight?: number }).scrollHeight;
  });
});

/** Bouton posé à (x, y) en coordonnées d'écran. */
function at(parent: HTMLElement, x: number, y: number, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = cls || String(x) + ',' + String(y);
  b.getBoundingClientRect = () => DOMRect.fromRect({ x, y, width: 150, height: 80 });
  parent.append(b);
  return b;
}

/** Rangée qui défile de côté (overflow-x) posée sur la ligne y. */
function row(y: number, xs: number[], cls: string[] = []): { el: HTMLElement; items: HTMLButtonElement[] } {
  const el = document.createElement('div');
  el.style.overflowX = 'auto';
  el.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y, width: 1280, height: 80 });
  document.body.append(el);
  return { el, items: xs.map((x, i) => at(el, x, y, cls[i] ?? '')) };
}

describe('rangées et pages', () => {
  it('haut / bas : on garde la colonne d’une rangée à l’autre, même après être déjà passé dans la rangée', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const a = row(100, [0, 200, 400]);
    const b = row(300, [0, 200, 400]);
    a.items[2]!.focus();
    rememberInRow(a.items[2]!); // en vrai : le focusin de tvNav
    expect(spatialMove('down')).toBe(true);
    expect(document.activeElement).toBe(b.items[2]); // juste dessous
    spatialMove('left');
    expect(document.activeElement).toBe(b.items[1]);
    spatialMove('up');
    expect(document.activeElement).toBe(a.items[1]); // pas l'affiche choisie la dernière fois (à droite)
    spatialMove('left');
    spatialMove('down');
    expect(document.activeElement).toBe(b.items[0]);
  });

  it('début d’une rangée qui défile : gauche passe à ce qui est posé à côté (clavier de la recherche), sinon rien', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const key = at(document.body, 40, 150);
    const el = document.createElement('div');
    el.style.overflowX = 'auto';
    el.getBoundingClientRect = () => DOMRect.fromRect({ x: 300, y: 120, width: 980, height: 240 });
    Object.defineProperty(el, 'scrollWidth', { value: 2000 });
    Object.defineProperty(el, 'clientWidth', { value: 980 });
    document.body.append(el);
    const first = at(el, 300, 120);
    at(el, 500, 120);
    first.focus();
    expect(spatialMove('left')).toBe(true);
    expect(document.activeElement).toBe(key);
    key.remove();
    first.focus();
    expect(spatialMove('left')).toBe(false); // rien à côté : tvNav ouvre le menu
  });

  it('haut / bas : la rangée où l’on entre ne glisse pas de côté si l’affiche y est entière (les rangées n’avancent plus seules)', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const a = row(100, [0, 200, 400]);
    const b = row(300, [0, 200, 400]);
    for (const r of [a.el, b.el]) {
      Object.defineProperty(r, 'scrollWidth', { value: 3000 });
      Object.defineProperty(r, 'clientWidth', { value: 1280 });
    }
    a.items[2]!.focus();
    vi.mocked(glideTo).mockClear();
    spatialMove('down');
    expect(document.activeElement).toBe(b.items[2]);
    expect(vi.mocked(glideTo).mock.calls.some(([box, axis]) => box === b.el && axis === 'left')).toBe(false);
    vi.mocked(glideTo).mockClear();
    spatialMove('left'); // de côté : la rangée suit l'affiche choisie (centrée) comme avant
    expect(vi.mocked(glideTo).mock.calls.some(([box, axis]) => box === b.el && axis === 'left')).toBe(true);
  });

  it('entrée dans une bande de pastilles : la pastille choisie (saison affichée)', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const top = at(document.body, 300, 0);
    const pills = row(200, [0, 200, 400], ['pill', 'pill', 'pill']);
    pills.items[0]!.setAttribute('aria-pressed', 'true');
    top.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(pills.items[0]);
  });

  it('bout d’une petite bande qui ne défile pas : on passe au bouton voisin de la même ligne', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const pills = row(200, [0, 200]);
    const next = at(document.body, 600, 200);
    pills.items[1]!.focus();
    spatialMove('right');
    expect(document.activeElement).toBe(next);
  });

  it('focus perdu (bloc redessiné) : on repart de l’élément qui occupe la même place', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const old = at(document.body, 0, 100);
    const right = at(document.body, 300, 100);
    old.focus();
    spatialMove('right');
    expect(document.activeElement).toBe(right);
    right.remove();
    const again = at(document.body, 300, 100);
    const further = at(document.body, 600, 100);
    expect(document.activeElement).toBe(document.body);
    // La touche redonne d'abord le focus à l'élément revenu à la même place, sans encore bouger.
    spatialMove('right');
    expect(document.activeElement).toBe(again);
    spatialMove('right');
    expect(document.activeElement).toBe(further);
  });

  it('colonne collée sur le côté (menu des Réglages) : bas ne passe jamais du contenu au menu ni du menu au contenu', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const menu = document.createElement('nav');
    menu.style.position = 'sticky';
    menu.style.top = '96px';
    menu.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 100, width: 200, height: 600 });
    document.body.append(menu);
    const m1 = at(menu, 0, 100);
    const m2 = at(menu, 0, 300);
    const c1 = at(document.body, 300, 100);
    const c2 = at(document.body, 300, 200);
    c1.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(c2);
    expect(spatialMove('down')).toBe(false); // bas du contenu : on ne saute pas dans le menu (m2 est plus bas)
    m1.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(m2);
    expect(spatialMove('down')).toBe(false);
  });

  it('guide TV : la cellule chaîne collée à gauche dans chaque ligne n’est pas une colonne, bas passe à la chaîne suivante', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const cell = (y: number) => {
      const c = document.createElement('div');
      c.style.position = 'sticky';
      c.style.left = '0';
      c.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y, width: 220, height: 64 });
      document.body.append(c);
      return at(c, 0, y);
    };
    const tf1 = cell(100);
    const fr2 = cell(164);
    tf1.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(fr2);
  });

  it('titre de page focalisé par la vue (hors liste) : bas part de lui, pas de la barre du haut', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const bar = document.createElement('header');
    bar.style.position = 'fixed';
    document.body.append(bar);
    at(bar, 900, 0, 'search');
    const h1 = document.createElement('h1');
    h1.tabIndex = -1;
    h1.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 120, width: 400, height: 40 });
    document.body.append(h1);
    const first = at(document.body, 0, 300);
    h1.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(first);
  });

  it('choix exclusif (segments) : en y arrivant d’en haut, l’option choisie', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const top = at(document.body, 0, 0);
    const group = document.createElement('div');
    group.setAttribute('role', 'radiogroup');
    document.body.append(group);
    at(group, 0, 200).setAttribute('aria-checked', 'false');
    const chosen = at(group, 400, 200);
    chosen.setAttribute('aria-checked', 'true');
    top.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(chosen);
  });

  it('groupe de pastilles (couleurs du profil) : on y entre par la pastille choisie (aria-pressed)', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const top = at(document.body, 0, 0);
    const group = document.createElement('div');
    group.setAttribute('role', 'group');
    document.body.append(group);
    at(group, 0, 200).setAttribute('aria-pressed', 'false');
    const chosen = at(group, 600, 200);
    chosen.setAttribute('aria-pressed', 'true');
    top.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(chosen);
  });

  it('cases d’un code PIN : on y entre par la première case vide', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const top = at(document.body, 600, 0);
    const boxes = document.createElement('div');
    document.body.append(boxes);
    const cases = [0, 1, 2, 3].map((i) => {
      const c = document.createElement('input');
      c.getBoundingClientRect = () => DOMRect.fromRect({ x: i * 100, y: 200, width: 80, height: 80 });
      boxes.append(c);
      return c;
    });
    cases[0]!.value = '1';
    top.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(cases[1]);
  });

  it('<details> fermé : bas passe par son titre (summary), jamais par les champs repliés dedans', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const top = at(document.body, 0, 0);
    const d = document.createElement('details');
    const sum = document.createElement('summary');
    sum.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 200, width: 300, height: 30 });
    d.append(sum);
    document.body.append(d);
    const inside = at(d, 0, 120); // Chrome garde une boîte au contenu replié
    const after = at(document.body, 0, 400);
    top.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(sum);
    spatialMove('down');
    expect(document.activeElement).toBe(after);
    d.open = true;
    top.focus();
    spatialMove('down');
    expect(document.activeElement).toBe(inside);
  });

  it('rien de focalisé à l’ouverture : l’entrée en cours du menu plutôt que la première (même près du titre perdu)', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const title = document.createElement('h1');
    title.tabIndex = -1;
    title.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 100, width: 300, height: 40 });
    document.body.append(title);
    rememberInRow(title); // focus donné au titre par la vue, puis perdu au rendu suivant
    title.remove();
    at(document.body, 0, 100);
    const cur = at(document.body, 0, 200);
    cur.setAttribute('aria-current', 'true');
    spatialMove('down');
    expect(document.activeElement).toBe(cur);
  });

  it('barre du haut fixe : la page centre l’élément dans la partie visible sous elle', () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const bar = document.createElement('header');
    bar.className = 'topbar';
    bar.style.position = 'fixed';
    bar.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 1280, height: 80 });
    document.body.append(bar);
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 10000 });
    const far = at(document.body, 0, 2000);
    let top: number | undefined;
    Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, get: () => 0, set: (v: number) => { top = v; } });
    revealCentered(far, 'auto');
    delete (document.documentElement as unknown as { scrollTop?: number }).scrollTop;
    expect(scroll).not.toHaveBeenCalled();
    // Centre de la zone visible : 80 + (innerHeight - 80) / 2.
    expect(top).toBe(Math.round(2000 + 40 - (80 + (innerHeight - 80) / 2)));
    delete (document.documentElement as unknown as { scrollHeight?: number }).scrollHeight;
  });

  it('rangée posée sous l’aperçu TV (tp-row) : la page ne remonte pas pour centrer la vignette', () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 10000 });
    const row = document.createElement('section');
    row.className = 'row-section tp-row';
    document.body.append(row);
    const tile = at(row, 0, 2000);
    let top: number | undefined;
    Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, get: () => 0, set: (v: number) => { top = v; } });
    revealCentered(tile, 'auto');
    expect(top).toBeUndefined();
    row.classList.remove('tp-row');
    revealCentered(tile, 'auto');
    delete (document.documentElement as unknown as { scrollTop?: number }).scrollTop;
    delete (document.documentElement as unknown as { scrollHeight?: number }).scrollHeight;
    expect(top).toBeGreaterThan(0);
  });
});

describe('bascule du mode TV', () => {
  it('setTvMode retient le choix ; « 0 » force le mode ordinateur', async () => {
    const { isTvDevice, setTvMode } = await import('../src/ui/device');
    setTvMode(true, false);
    expect(isTvDevice()).toBe(true);
    setTvMode(false, false);
    expect(isTvDevice()).toBe(false);
    localStorage.removeItem('laststream.ui.tv');
  });

  it('Ctrl+Alt+T bascule le mode TV', async () => {
    const { applyDeviceMode, isTvDevice } = await import('../src/ui/device');
    vi.spyOn(console, 'error').mockImplementation(() => undefined); // location.reload absent de jsdom
    applyDeviceMode();
    expect(isTvDevice()).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
    expect(isTvDevice()).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', ctrlKey: true, bubbles: true }));
    expect(isTvDevice()).toBe(true);
    localStorage.removeItem('laststream.ui.tv');
  });
});

// Interface du lecteur (ui.ts) : chargeur, erreur, panneaux et navigation au clavier, marques, notes, cartes de fin, toast.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MiniState } from '../src/player/mini';
import { createPlayerUI } from '../src/player/ui';
import type { PlayerUIHandlers } from '../src/player/uiTypes';
import type { NoteCluster } from '../src/player/notesTimeline';
import type { Note } from '../src/data/socialV2Api';

type UI = ReturnType<typeof createPlayerUI>;
let ui: UI;
let h: PlayerUIHandlers;
const $ = <T extends HTMLElement = HTMLElement>(s: string): T => ui.root.querySelector(s) as T;
const info = { title: 'Film', cast: [], rows: [['Année', '2001']] };

function mount(): UI {
  const storage = new Map<string, string>();
  const miniState = new MiniState({ getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); } });
  h = {
    action: vi.fn(), seekTo: vi.fn(), setVolume: vi.fn(), deviceLevel: vi.fn(() => 0.5), setDeviceLevel: vi.fn(),
    panelData: vi.fn(() => info), panelOpened: vi.fn(), panelClosed: vi.fn(), miniState, miniLayout: vi.fn(),
    react: vi.fn(), myPid: () => 'me', editNote: vi.fn(), deleteNote: vi.fn(), markSend: vi.fn(async () => true), cinema: vi.fn(),
  };
  return createPlayerUI(h);
}

const note = (id: string, pid: string, kind: Note['kind'] = 'text'): Note => ({ id, pos: 30, kind, body: id === 'e' ? '🔥' : 'Bien', at: 1, author: { pid, handle: { name: 'Léa', color: '#f00' } } } as unknown as Note);

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  ui = mount();
  ui.show();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('chargeur et erreur', () => {
  it('affiche logo, étapes et boutons du chargeur', () => {
    ui.setLoading('Film', 'Préparation', { logo: 'l.png', backdrop: 'b.jpg', episode: 'S1E1', source: 'Source', steps: ['A', 'B', 'C'], step: 1, cancel: true, slow: true });
    expect($('.lp-load-logo img').getAttribute('src')).toBe('l.png');
    expect(ui.root.querySelectorAll('.lp-steps li')).toHaveLength(3);
    expect($('.lp-steps li.is-done')).not.toBeNull();
    expect($('.lp-steps li.is-active')).not.toBeNull();
    expect($('.lp-cancel').hidden).toBe(false);
    expect($('.lp-self').hidden).toBe(false);
    ui.setLoading('Film', 'Sans extra');
    expect($('.lp-steps').children).toHaveLength(0);
    ui.setLoading(null, null);
    vi.advanceTimersByTime(400);
    expect($('.lp-loading').hidden).toBe(true);
  });

  it('bloc à lire : Précédemment et casting à gauche, retiré sans contenu', () => {
    ui.setLoading('Film', 'Préparation', { steps: ['A', 'B', 'C', 'D'], step: 2 });
    expect($('.lp-steps').style.getPropertyValue('--n')).toBe('4');
    ui.setLoadContext({ label: 'Précédemment · É4', text: 'Ils partent.', people: [{ name: 'Léa <b>', role: 'Mara', img: 'p.jpg' }] });
    expect($('.lp-loading').classList.contains('has-ctx')).toBe(true);
    expect($('.lp-load-ctx').hidden).toBe(false);
    expect($('.lp-load-ctx .lp-load-k').textContent).toBe('Précédemment · É4');
    expect($('.lp-load-txt').textContent).toBe('Ils partent.');
    expect($('.lp-load-people li .lp-load-pn').textContent).toBe('Léa <b>');
    expect($('.lp-load-people img').getAttribute('src')).toBe('p.jpg');
    ui.setLoadContext({ label: '', text: '', people: [{ name: 'Léa', role: '', img: 'p.jpg' }] });
    expect($('.lp-load-ctx').hidden).toBe(true);
    expect($('.lp-load-pr')).toBeNull();
    ui.setLoadContext(null);
    expect($('.lp-loading').classList.contains('has-ctx')).toBe(false);
    expect($('.lp-load-cast').hidden).toBe(true);
  });

  it('montre les actions d’erreur et donne le focus à la première', () => {
    ui.setError('Lecture impossible', 'Raison', [{ act: 'retry', label: 'Réessayer' }, { act: 'close', label: 'Fermer' }]);
    const btns = ui.root.querySelectorAll('.lp-err-actions button');
    expect(btns).toHaveLength(2);
    expect(document.activeElement).toBe(btns[0]);
    ui.setError(null);
    expect($('.lp-error').hidden).toBe(true);
  });
});

describe('boutons de la barre', () => {
  it('suit les disponibilités', () => {
    ui.syncFeedback();
    ui.setPartyAvailable(true);
    expect($('[data-role="party"]').hidden).toBe(false);
    ui.setPipAvailable(false);
    ui.setWhoAvailable(true);
    ui.setCastAvailable(true);
    expect($('[data-role="pip"]').hidden).toBe(true);
    expect($('[data-role="who"]').hidden).toBe(false);
    expect($('[data-role="cast"]').hidden).toBe(false);
    ui.setCinemaIndicator(2);
    ui.setHeading('Titre', 'Sous-titre');
    expect($('.lp-title').textContent).toBe('Titre');
  });
});

describe('panneaux', () => {
  it('ouvre le panneau Infos, garde le focus au rendu et se ferme par son bouton', () => {
    ui.openPanel('info');
    expect(h.panelOpened).toHaveBeenCalledWith('info');
    const panel = $('.lp-panel');
    expect(panel.hidden).toBe(false);
    const close = panel.querySelector<HTMLElement>('[data-act="panel-close"]') as HTMLElement;
    close.focus();
    ui.refreshPanel();
    expect((document.activeElement as HTMLElement).dataset.act).toBe('panel-close');
    (panel.querySelector('[data-act="panel-close"]') as HTMLElement).click();
    expect(panel.hidden).toBe(true);
    expect(h.panelClosed).toHaveBeenCalledWith('info');
  });

  it('navigue au clavier dans un panneau', () => {
    ui.openPanel('info');
    const panel = $('.lp-panel');
    panel.insertAdjacentHTML('beforeend', '<button type="button" class="x1">1</button><button type="button" class="x2">2</button>');
    $('.x1').focus();
    ui.navPanel('down');
    expect(document.activeElement).toBe($('.x2'));
    ui.navPanel('up');
    expect(document.activeElement).toBe($('.x1'));
    ui.navPanel('right');
    ui.navPanel('left');
    expect(panel.hidden).toBe(true);
  });

  it('passe d’une colonne à l’autre dans le panneau à deux colonnes', () => {
    const host = ui.mountPanel('tracks', 'Audio');
    host.innerHTML = '<div data-col="audio"><button type="button" class="lp-opt a1">A</button></div><div data-col="subs"><button type="button" class="lp-opt is-on s1">S</button></div>';
    $('.a1').focus();
    ui.navPanel('right');
    expect(document.activeElement).toBe($('.s1'));
    ui.navPanel('right');
    expect(document.activeElement).toBe($('.s1'));
    ui.focusColumn('audio');
    expect(document.activeElement).toBe($('.a1'));
  });

  it('recherche et révélation d’épisode', () => {
    const host = ui.mountPanel('episodes', 'Épisodes');
    host.innerHTML = '<input class="lp-search"><div class="lp-ep-row" data-ep="3"><button type="button" class="lp-ep">3</button></div>';
    Element.prototype.scrollIntoView = vi.fn();
    ui.focusEpSearch(true);
    expect(document.activeElement).toBe($('.lp-search'));
    ui.revealEpisode(3);
    expect(document.activeElement).toBe($('.lp-ep'));
    ui.revealEpisode(null);
  });
});

describe('barre et social', () => {
  it('dessine les marques, la chaleur et estompe le futur', () => {
    ui.setMarks([{ kind: 'intro', from: 0.1, to: 0.2 }]);
    expect($('.lp-mark-intro').getAttribute('title')).toBe('Intro');
    ui.setHeat([{ h: 0.5, level: 1 }, { h: 1, level: 3 }, { h: 0.2, level: 0 }]);
    ui.setSocialTime(10, 100, true);
    expect(ui.root.querySelectorAll('.lp-heat-b.is-future').length).toBeGreaterThan(0);
  });

  it('marqueurs de notes, menu et bulles', () => {
    const clusters = [{ pct: 30, notes: [note('n1', 'me')] }] as NoteCluster[];
    ui.setNoteMarkers(clusters);
    const marker = $('.lp-note');
    expect(marker).not.toBeNull();
    marker.focus();
    ui.setNoteMarkers(clusters);
    for (const id of ['a', 'b', 'c', 'd']) ui.showNoteFlash(note(id, 'x'));
    expect(ui.root.querySelector('.lp-nf-box')?.childElementCount).toBe(3);
    ui.showNoteFlash(note('e', 'x', 'emoji'));
    vi.advanceTimersByTime(4100);
  });

  it('menu du mode cinéma et résumé', () => {
    const model = { active: false, duration: 'film', hidden: [], remaining: '1 h' } as never;
    ui.setSocialButtons({ cinema: true, share: true });
    ui.openCinemaMenu(model);
    expect(ui.isCinemaMenuOpen()).toBe(true);
    ui.renderCinemaMenu(model);
    ui.closeCinemaMenu(true);
    ui.showCinemaSummary({ messages: 0, byFriend: [], notes: [] });
    ui.hideCinemaSummary();
  });
});

describe('cartes', () => {
  it('saut, carte suivante du soir, reprise et toast', () => {
    ui.setSkip({ kind: 'intro', inferred: true });
    expect($('.lp-skip').hidden).toBe(false);
    expect($('.lp-skipno').hidden).toBe(false);
    ui.setNextCard({ title: 'Ep 2', still: 's.jpg', countdown: 5, ratio: 0.5, late: true });
    expect(document.activeElement).toBe($('.lp-next [data-act="next"]'));
    ui.setResume(90);
    expect(document.activeElement).toBe($('.lp-resume [data-act="resume"]'));
    const run = vi.fn();
    ui.toast('Supprimé', 1000, { label: 'Annuler', run });
    $<HTMLButtonElement>('.lp-toast-a').click();
    expect(run).toHaveBeenCalled();
  });
});

// Page Réglages : navigation latérale, interrupteurs, panneau « Accueil et recommandations ».
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

function mockFetch(url: string): Response {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const u = new URL(url);
  if (u.pathname === '/config/schema') return json({ properties: {} });
  if (u.pathname === '/config/decode') return json({ services: {}, languages: { preferred: ['fr'], acceptVostfr: true }, sources: [] });
  return json({ error: 'not_found' }, 404);
}

const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const page = () => document.querySelector('#detail .set-page') as HTMLElement;
const click = (el: Element | null) => (el as HTMLElement).click();
const scrolled: string[] = [];

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => mockFetch(String(url))));
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = function scroll(this: Element) { scrolled.push(this.id); };
  location.hash = '#/settings';
  await import('../src/main');
  await settle(900);
});

describe('menu et panneaux', () => {
  const navItems = () => Array.from(page().querySelectorAll('.set-nav-list [data-set-cat]')) as HTMLElement[];
  const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const shownPanels = () => (Array.from(page().querySelectorAll('.set-panel')) as HTMLElement[]).filter((p) => !p.hidden).map((p) => p.dataset.cat);

  it('liste les catégories, Lecture d’abord, et n’affiche qu’un panneau', () => {
    expect(navItems().map((i) => i.dataset.setCat)).toEqual(['playback', 'audio', 'appearance', 'home', 'family', 'sources', 'device', 'account']);
    expect(navItems().filter((i) => i.getAttribute('aria-current') === 'true').map((i) => i.dataset.setCat)).toEqual(['playback']);
    expect(shownPanels()).toEqual(['playback']);
    expect(page().querySelector('#set-p-sources')).not.toBeNull(); // les autres panneaux restent dans la page, masqués
    expect(page().classList.contains('is-menu')).toBe(true); // téléphone : #/settings montre d'abord le menu
    expect(page().querySelector('.set-nav')!.getAttribute('aria-label')).toBe('Catégories de réglages');
  });

  it('un mot par catégorie, avec un résumé en dessous ; le nom accessible est le texte visible', () => {
    const lecture = navItems()[0]!;
    expect(lecture.querySelector('.set-nav-t')!.textContent).toBe('Lecture');
    expect(lecture.querySelector('.set-nav-s')!.textContent).not.toBe('');
    expect(lecture.hasAttribute('aria-label')).toBe(false);
    expect(page().querySelector('#set-h-account')!.textContent).toBe('Compte');
  });

  it('un clic affiche le panneau à la place du précédent et met l’adresse à jour', () => {
    click(page().querySelector('[data-set-cat="audio"]'));
    expect(shownPanels()).toEqual(['audio']);
    expect(location.hash).toBe('#/settings/audio');
    expect(page().classList.contains('is-menu')).toBe(false);
    expect(document.activeElement).toBe(page().querySelector('#set-p-audio'));
    const cur = Array.from(page().querySelectorAll('[data-set-cat][aria-current="true"]')) as HTMLElement[];
    expect(cur.map((i) => i.dataset.setCat)).toEqual(['audio']);
    click(page().querySelector('[data-set-cat="home"]'));
    expect(shownPanels()).toEqual(['home']);
    expect((page().querySelector('[data-set-cat="audio"]') as HTMLElement).getAttribute('aria-current')).toBe('false');
  });

  it('téléphone : « Réglages » dans le panneau revient au menu', async () => {
    click(page().querySelector('#set-p-home [data-set-menu]')); // dépile l'entrée d'historique posée en quittant le menu
    await vi.waitFor(() => expect(page().classList.contains('is-menu')).toBe(true));
    expect(location.hash).toBe('#/settings');
    click(page().querySelector('[data-set-cat="playback"]'));
    expect(shownPanels()).toEqual(['playback']);
  });

  it('pastille ambre seulement avec une donnée réelle', async () => {
    const { navHTML, CATEGORIES } = await import('../src/ui/settings-ui');
    const w = document.createElement('div');
    w.innerHTML = navHTML(CATEGORIES, 'account');
    expect(w.querySelector('.set-nav-dot')).toBeNull();
    w.innerHTML = navHTML(CATEGORIES, 'account', { sources: 'configuration manquante' }, { playback: 'Passe l’intro' });
    expect(w.querySelectorAll('.set-nav-list .set-nav-dot').length).toBe(1);
    expect(w.querySelector('[data-set-cat="sources"] .set-nav-s.is-warn')!.textContent).toBe('configuration manquante');
    expect(w.querySelector('[data-set-cat="playback"] .set-nav-s')!.textContent).toBe('Passe l’intro');
  });

  it('tabindex itinérant : seule la catégorie active est dans l’ordre de tabulation', () => {
    const tab = navItems().filter((i) => i.tabIndex === 0).map((i) => i.dataset.setCat);
    expect(tab).toEqual(navItems().filter((i) => i.getAttribute('aria-current') === 'true').map((i) => i.dataset.setCat));
  });

  it('flèches avec boucle, Début et Fin déplacent le focus', () => {
    const items = navItems();
    items[0]!.focus();
    key(items[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(items[items.length - 1]);
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(items[0]);
    key(items[0]!, 'End');
    expect(document.activeElement).toBe(items[items.length - 1]);
    key(document.activeElement!, 'Home');
    expect(document.activeElement).toBe(items[0]);
  });

  it('→ entre dans le panneau, ← sur la première cible d’une ligne revient au menu', () => {
    const lecture = navItems()[0]!;
    lecture.focus();
    key(lecture, 'ArrowRight');
    const first = document.activeElement as HTMLElement;
    expect(first.closest('#set-p-playback')).not.toBeNull();
    key(first, 'ArrowLeft');
    expect(document.activeElement).toBe(lecture);
  });

  it('« Plus de réglages » se déplie et se replie, avec le nombre de réglages', () => {
    const btn = page().querySelector('#set-p-playback [data-set-more]') as HTMLElement;
    const body = btn.closest('.set-more')!.querySelector('.set-more-c') as HTMLElement;
    expect(body.hidden).toBe(true);
    expect(Number(btn.querySelector('.set-more-n')!.textContent)).toBe(body.querySelectorAll('.set-row').length);
    click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(body.hidden).toBe(false);
    click(btn);
    expect(body.hidden).toBe(true);
  });

  it('recherche : trouve un réglage, l’ouvre dans sa catégorie et le déplie s’il était rangé', () => {
    const find = page().querySelector('[data-set-find]') as HTMLInputElement;
    const results = page().querySelector('[data-set-results]') as HTMLElement;
    find.value = 'tampon';
    find.dispatchEvent(new Event('input', { bubbles: true }));
    expect(results.hidden).toBe(false);
    expect((page().querySelector('.set-nav-list') as HTMLElement).hidden).toBe(true);
    const hit = results.querySelector('[data-set-hit]') as HTMLElement;
    expect(hit.textContent).toContain('Lecture');
    click(hit);
    expect(shownPanels()).toEqual(['playback']);
    expect(results.hidden).toBe(true);
    expect((page().querySelector('.set-nav-list') as HTMLElement).hidden).toBe(false);
    const row = page().querySelector('#set-p-playback .set-row.is-found') as HTMLElement;
    expect(row.closest<HTMLElement>('.set-more-c')!.hidden).toBe(false);
    find.value = 'zzzz';
    find.dispatchEvent(new Event('input', { bubbles: true }));
    expect(results.textContent).toContain('Aucun réglage');
    find.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(find.value).toBe('');
    expect(results.hidden).toBe(true);
  });
});

describe('interrupteurs', () => {
  it('basculent aria-checked et écrivent la préférence', async () => {
    const { getSkipPref } = await import('../src/data/prefs');
    const intro = page().querySelector('[data-set-pref="skip-intro"]') as HTMLElement;
    expect(intro.getAttribute('role')).toBe('switch');
    const introBefore = getSkipPref('intro');
    expect(intro.getAttribute('aria-checked')).toBe(String(introBefore));
    click(intro);
    expect(intro.getAttribute('aria-checked')).toBe(String(!introBefore));
    expect(getSkipPref('intro')).toBe(!introBefore);
    click(intro);
    expect(getSkipPref('intro')).toBe(introBefore);
  });

  it('choix segmentés : « Quand j’appuie sur Lire » et la qualité écrivent les préférences d’avant', async () => {
    const { getAutoplay, getResolutionCap } = await import('../src/data/prefs');
    const seg = (pref: string, val: string) => page().querySelector('[data-set-seg="' + pref + '"] [data-val="' + val + '"]') as HTMLElement;
    click(seg('autoplay', '0'));
    expect(getAutoplay()).toBe(false);
    expect(seg('autoplay', '0').getAttribute('aria-checked')).toBe('true');
    expect(seg('autoplay', '1').getAttribute('aria-checked')).toBe('false');
    expect(page().querySelector('[data-seg-desc="autoplay"]')!.textContent).toBe('La liste des sources s’ouvre d’abord.');
    click(seg('autoplay', '1'));
    expect(getAutoplay()).toBe(true);

    click(seg('quality', 'eco'));
    expect(getResolutionCap()).toBe('720p');
    const cap = page().querySelector('[data-set-pref="max-resolution"]') as HTMLSelectElement;
    expect(cap.value).toBe('720p');
    cap.value = '2160p';
    cap.dispatchEvent(new Event('change', { bubbles: true }));
    expect(seg('quality', 'best').getAttribute('aria-checked')).toBe('true');
    click(seg('quality', 'balanced'));
    expect(getResolutionCap()).toBe('auto');
    expect(page().querySelector('.set-saved')!.textContent).toBe('Enregistré.');
  });

  it('taille de l’interface (box Android TV) : retenue sur l’appareil, valeur inconnue ignorée', () => {
    const panel = page().querySelector('#set-p-device') as HTMLElement;
    panel.insertAdjacentHTML('beforeend', '<div class="set-seg" data-set-seg="tv-width"><button type="button" data-val="1600"></button><button type="button" data-val="42"></button></div>');
    const group = panel.querySelector('[data-set-seg="tv-width"]') as HTMLElement;
    click(group.querySelector('[data-val="42"]'));
    expect(localStorage.getItem('laststream.ui.tvWidth')).toBeNull();
    click(group.querySelector('[data-val="1600"]'));
    expect(localStorage.getItem('laststream.ui.tvWidth')).toBe('1600');
    expect(group.querySelector('[data-val="1600"]')!.getAttribute('aria-checked')).toBe('true');
    group.remove();
    localStorage.removeItem('laststream.ui.tvWidth');
  });

  it('mode économie (Cet appareil) : appliqué tout de suite sur la page, retenu sur l’appareil', async () => {
    click(page().querySelector('[data-set-cat="device"]'));
    const seg = (val: string) => page().querySelector('[data-set-seg="perf"] [data-val="' + val + '"]') as HTMLElement;
    expect(seg('auto').getAttribute('aria-checked')).toBe('true');
    expect(page().querySelector('[data-seg-desc="perf"]')!.textContent).toContain('cet appareil');
    click(seg('lite'));
    expect(document.documentElement.dataset.lite).toBe('1');
    expect(localStorage.getItem('laststream.perf')).toBe('lite');
    expect(page().querySelector('[data-seg-desc="perf"]')!.textContent).not.toContain('cet appareil');
    click(seg('full'));
    expect(document.documentElement.dataset.lite).toBeUndefined();
    click(seg('auto'));
    expect(localStorage.getItem('laststream.perf')).toBeNull();
  });

  it('un clic sur la ligne bascule l’interrupteur, et le formulaire lit aria-checked', () => {
    const row = page().querySelector('[data-sw-row] [data-set-pref="skip-recap"]')!.closest('[data-sw-row]') as HTMLElement;
    const sw = row.querySelector('[role="switch"]') as HTMLElement;
    const before = sw.getAttribute('aria-checked');
    click(row.querySelector('.set-row-t'));
    expect(sw.getAttribute('aria-checked')).toBe(before === 'true' ? 'false' : 'true');
  });
});

describe('Accueil et recommandations', () => {
  it('état vide sans bouton, puis une seule ligne « Titres masqués — N titres » avec « Gérer »', async () => {
    const home = page().querySelector('#set-p-home') as HTMLElement;
    const empty = home.querySelector('[data-home-hidden]') as HTMLElement;
    expect(empty.classList.contains('is-empty')).toBe(true);
    expect(empty.textContent).toBe('Aucun titre masqué');
    expect(home.querySelector('[data-hidden-nav]')).toBeNull();

    const { hideTitle, unhideTitles } = await import('../src/data/homeFilters');
    hideTitle({ key: 'movie:42', title: 'Le Grand Bleu', poster: '/abc.jpg' });
    hideTitle({ key: 'tv:7', title: 'Sans affiche', poster: '' });
    const { showSettings } = await import('../src/ui/settings');
    await showSettings();
    await settle(100);
    const h = page().querySelector('#set-p-home') as HTMLElement;
    expect(h.querySelector('.hm-item')).toBeNull(); // plus de liste dans les réglages
    const line = h.querySelector('[data-home-hidden]') as HTMLElement;
    expect(line.querySelector('.hm-line-t')!.textContent).toBe('Titres masqués — 2 titres');
    expect(h.querySelector('[data-hidden-count]')!.textContent).toBe('2 titres');
    const btn = h.querySelector('[data-hidden-nav]') as HTMLElement;
    expect(btn.textContent).toBe('Gérer');
    expect(btn.getAttribute('aria-label')).toBe('Gérer les titres masqués');

    expect(unhideTitles(['movie:42', 'tv:7'])).toHaveLength(2); // retour à l'état vide pour les tests suivants
    await showSettings();
    await settle(100);
    const again = page().querySelector('#set-p-home [data-home-hidden]') as HTMLElement;
    expect(again.classList.contains('is-empty')).toBe(true);
    expect(again.querySelector('[data-hidden-nav]')).toBeNull();
  });

  it('puces de genres, compteur et réinitialisation', async () => {
    const { bannedGenreIds } = await import('../src/data/homeFilters');
    const h = page().querySelector('#set-p-home') as HTMLElement;
    const chips = Array.from(h.querySelectorAll('[data-ban-genre]')) as HTMLElement[];
    expect(chips.length).toBe(30); // 24 genres TMDB regroupés + 6 catégories dérivées (Anime, K-drama…)
    expect(chips.every((c) => c.getAttribute('role') === 'checkbox' && c.getAttribute('aria-checked') === 'false')).toBe(true);
    const counter = h.querySelector('[data-genre-count]') as HTMLElement;
    const reset = h.querySelector('[data-genres-reset]') as HTMLButtonElement;
    expect(counter.textContent).toBe('Aucun genre exclu');
    expect(reset.disabled).toBe(true);

    click(chips[0]!); // Action : deux identifiants TMDB, une seule puce
    click(chips[11]!);
    expect(chips[0]!.getAttribute('aria-checked')).toBe('true');
    expect(bannedGenreIds().has(28) && bannedGenreIds().has(10759)).toBe(true);
    expect(counter.textContent).toBe('2 genres exclus');
    expect(reset.disabled).toBe(false);

    click(chips[11]!);
    expect(counter.textContent).toBe('1 genre exclu');

    const anime = h.querySelector('[data-ban-genre="anime"]') as HTMLElement; // clé dérivée : pas un identifiant TMDB
    click(anime);
    expect(anime.getAttribute('aria-checked')).toBe('true');
    expect(bannedGenreIds().has('anime')).toBe(true);
    expect(counter.textContent).toBe('2 genres exclus');

    click(reset);
    expect(bannedGenreIds().size).toBe(0);
    expect(chips.every((c) => c.getAttribute('aria-checked') === 'false')).toBe(true);
    expect(counter.textContent).toBe('Aucun genre exclu');
    expect(reset.disabled).toBe(true);
  });
});

describe('panneau « Audio et sous-titres »', () => {
  const sel = (pref: string) => page().querySelector('#set-p-audio [data-set-pref="' + pref + '"]') as HTMLSelectElement;
  const change = (el: HTMLSelectElement, value: string) => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const stored = () => JSON.parse(localStorage.getItem('laststream.langprefs') || 'null');

  it('affiche les valeurs par défaut : français, version originale, sous-titres activés', () => {
    expect(page().querySelector('#set-p-audio')).not.toBeNull();
    expect(sel('lang-audio').value).toBe('fr');
    expect(sel('lang-audio2').value).toBe('vo');
    expect(sel('lang-subtitles').value).toBe('main');
    expect(sel('lang-subtitles').disabled).toBe(false);
    expect(Array.from(sel('lang-audio2').options).map((o) => o.textContent)).toEqual(expect.arrayContaining(['Version originale', 'Aucune', 'Anglais', 'Japonais', 'Espagnol', 'Allemand', 'Italien', 'Coréen']));
  });

  it('les listes s’enregistrent dans les réglages du profil', () => {
    change(sel('lang-audio'), 'en');
    change(sel('lang-audio2'), 'none');
    expect(stored()).toMatchObject({ audio: 'en', audio2: 'none' });
    change(sel('lang-audio'), 'fr');
    change(sel('lang-audio2'), 'vo');
  });

  it('mode apprentissage : l’interrupteur l’active et dégrise la langue apprise', () => {
    const sw = page().querySelector('#set-p-audio [data-set-pref="lang-learn"]') as HTMLElement;
    expect(sel('lang-learnlang').disabled).toBe(true);
    click(sw);
    expect(stored().learn).toBe(true);
    expect(sel('lang-learnlang').disabled).toBe(false);
    change(sel('lang-learnlang'), 'ja');
    expect(stored().learnLang).toBe('ja');
  });

  it('l’interrupteur des sous-titres grise leur langue', () => {
    const sw = page().querySelector('#set-p-audio [data-set-pref="lang-subs"]') as HTMLElement;
    click(sw);
    expect(stored().subsOn).toBe(false);
    expect(sel('lang-subtitles').disabled).toBe(true);
    click(sw);
    expect(stored().subsOn).toBe(true);
    expect(sel('lang-subtitles').disabled).toBe(false);
  });
});

describe('pied de page Réglages', () => {
  it('lien « Crédits » discret en bas de la page, plus de carte « Crédits des avatars »', () => {
    const foot = page().querySelector('.set-foot [data-credits]') as HTMLElement;
    expect(foot).not.toBeNull();
    expect(foot.textContent).toBe('Crédits');
    expect(page().textContent).not.toContain('Crédits des avatars');
  });
});

describe('adresses #/settings/<catégorie>', () => {
  const shown = () => (Array.from(page().querySelectorAll('.set-panel')) as HTMLElement[]).filter((p) => !p.hidden).map((p) => p.dataset.cat);

  it('le routeur lit la catégorie dans l’adresse', async () => {
    const { parseRoute } = await import('../src/ui/router');
    location.hash = '#/settings/audio';
    expect(parseRoute()).toEqual({ kind: 'settings', cat: 'audio' });
    location.hash = '#/settings';
    expect(parseRoute()).toEqual({ kind: 'settings', cat: '' });
    await settle(50);
  });

  it('déjà sur la page : on change de panneau sans tout redessiner ; sans catégorie, le menu', async () => {
    const { showSettings } = await import('../src/ui/settings');
    const { view, goCategory } = await import('../src/ui/settingsPage');
    await showSettings('device');
    expect(shown()).toEqual(['device']);
    expect(view).toMatchObject({ cat: 'device', menuOnly: false, pushed: false });
    goCategory('nulle-part'); // catégorie absente de la page : rien ne bouge
    expect(view.cat).toBe('device');
    expect(page().classList.contains('is-menu')).toBe(false);
    const same = page();
    await showSettings('audio', true);
    expect(page()).toBe(same);
    expect(shown()).toEqual(['audio']);
    await showSettings('audio', true); // même catégorie : rien ne bouge
    expect(shown()).toEqual(['audio']);
    await showSettings('', true);
    expect(page().classList.contains('is-menu')).toBe(true);
    await showSettings('inconnue');
    expect(shown()).toEqual(['playback']); // catégorie inconnue : la première
    expect(page()).not.toBe(same);
  });

  it('téléphone : la catégorie ouverte depuis le menu ajoute une entrée d’historique, que « Réglages » dépile', async () => {
    const { showSettings } = await import('../src/ui/settings');
    history.replaceState(null, '', '#/settings');
    await showSettings('');
    const back = vi.spyOn(history, 'back').mockImplementation(() => undefined);
    const push = vi.spyOn(history, 'pushState');
    click(page().querySelector('[data-set-cat="family"]'));
    expect(push).toHaveBeenCalled();
    expect(location.hash).toBe('#/settings/family');
    click(page().querySelector('#set-p-family [data-set-menu]'));
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore();
    push.mockRestore();
  });
});

describe('télécommande', () => {
  it('parcourir le menu affiche le panneau ; les listes deviennent des boutons de valeur', async () => {
    localStorage.setItem('laststream.ui.tv', '1');
    try {
      const { showSettings } = await import('../src/ui/settings');
      await showSettings('playback');
      const item = page().querySelector('[data-set-cat="audio"]') as HTMLElement;
      item.focus();
      expect((page().querySelector('#set-p-audio') as HTMLElement).hidden).toBe(false);
      expect((page().querySelector('#set-p-playback') as HTMLElement).hidden).toBe(true);
      expect(location.hash).toBe('#/settings/audio');
      const select = page().querySelector('#set-p-audio [data-set-pref="lang-audio"]') as HTMLSelectElement;
      const step = select.nextElementSibling as HTMLElement;
      expect(step.matches('[data-set-step]')).toBe(true);
      const before = select.value;
      step.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      expect(select.value).not.toBe(before);
      await settle(20);
      expect(step.textContent).toBe(select.selectedOptions[0]!.textContent);
      select.value = before;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const more = page().querySelector('#set-p-audio [data-set-more]') as HTMLElement;
      click(more);
      expect(more.closest('.set-more')!.querySelectorAll('.set-more-c [data-set-step]').length).toBeGreaterThan(0);
    } finally {
      localStorage.removeItem('laststream.ui.tv');
    }
  });
});

// Mode TV : champs de texte écrits au clavier du téléphone (panneau « Saisir », saisie directe d'un téléphone connecté).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

type View = { status: string; qr: string | null; exp: number; phones: { rid: string; name: string; online: boolean }[] };
type Receive = (c: { v: string; n: number; go: boolean }) => void;
const fake = vi.hoisted(() => ({
  subs: new Set<(v: unknown) => void>(),
  view: { status: 'ready', qr: null, exp: 0, phones: [] } as unknown as View,
  requests: [] as unknown[],
  receive: null as Receive | null,
  arming: 0,
}));
vi.mock('../src/remote/screen', () => ({
  subscribe: (fn: (v: unknown) => void) => { fake.subs.add(fn); fn(fake.view); return () => fake.subs.delete(fn); },
  startArming: () => { fake.arming++; return () => { fake.arming--; }; },
  requestInput: (req: unknown, receive?: Receive) => { fake.requests.push(req); fake.receive = req ? receive ?? null : null; },
}));
vi.mock('../src/ui/qrcode', () => ({ qrSvg: (text: string) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.dataset.url = text; return s; } }));

import { auth } from '../src/data/auth';
import { fieldLabel, isTextField, loadScreen, openPhonePanel, scopeField, setValue, startTvInput, submit } from '../src/ui/tvInput';
import { closeTvInputPanel, shownText } from '../src/ui/tvInputPanel';

const push = (v: Partial<View>): void => { Object.assign(fake.view, v); for (const fn of fake.subs) fn({ ...fake.view }); };
const $ = (sel: string): HTMLElement | null => document.querySelector(sel);
const PHONE = { rid: 'r1', name: 'Pixel 8', online: true };

function form(type = 'text'): { form: HTMLFormElement; field: HTMLInputElement; submits: () => number } {
  const f = document.createElement('form');
  f.setAttribute('novalidate', '');
  let n = 0;
  f.addEventListener('submit', (e) => { e.preventDefault(); n++; });
  // eslint-disable-next-line laststream/no-html-sink -- gabarit de test
  f.innerHTML = '<label for="code">Code du salon</label><input id="code" type="' + type + '" inputmode="text"><button type="submit">Rejoindre</button>';
  document.body.append(f);
  return { form: f, field: f.querySelector('input') as HTMLInputElement, submits: () => n };
}

const enter = (el: Element): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};

beforeAll(async () => {
  auth.status = 'ready';
  document.documentElement.dataset.device = 'tv';
  startTvInput();
  await loadScreen();
});
beforeEach(() => { auth.status = 'ready'; fake.requests.length = 0; push({ phones: [], qr: null, status: 'ready' }); });
afterEach(() => { closeTvInputPanel(); (document.activeElement as HTMLElement | null)?.blur?.(); document.body.replaceChildren(); });

describe('champs concernés et nom montré', () => {
  it('texte, adresse, mot de passe… mais pas la lecture seule, ni la recherche TV', () => {
    const mk = (html: string): Element => { const d = document.createElement('div'); d.innerHTML = html; document.body.append(d); return d.firstElementChild as Element; };
    expect(isTextField(mk('<input type="url">'))).toBe(true);
    expect(isTextField(mk('<textarea></textarea>'))).toBe(true);
    expect(isTextField(mk('<input type="checkbox">'))).toBe(false);
    expect(isTextField(mk('<input readonly>'))).toBe(false);
    expect(isTextField(mk('<textarea disabled></textarea>'))).toBe(false);
    expect(isTextField(mk('<input id="search-input">'))).toBe(false);
    expect(isTextField(mk('<div data-tv-native-input><input></div>').firstElementChild)).toBe(false);
    expect(fieldLabel(mk('<input aria-label="  Adresse   du serveur ">') as HTMLInputElement)).toBe('Adresse du serveur');
    expect(fieldLabel(mk('<input placeholder="Code ou lien">') as HTMLInputElement)).toBe('Code ou lien');
    expect(fieldLabel(mk('<input>') as HTMLInputElement)).toBe('Saisir un texte');
  });

  it('texte en grand : points pour un mot de passe, tiret si vide', () => {
    const { field } = form('password');
    expect(shownText(field)).toBe('—');
    field.value = 'secret';
    expect(shownText(field)).toBe('••••••');
    const t = document.createElement('textarea');
    t.value = 'abc';
    expect(shownText(t)).toBe('abc');
  });
});

describe('panneau « Saisir » (aucun téléphone connecté)', () => {
  it('le clavier système ne s’ouvre plus au focus ; OK ouvre le panneau avec le QR code, focus sur « Clavier de la TV »', async () => {
    const { field } = form();
    field.focus();
    expect(field.getAttribute('inputmode')).toBe('none');
    expect(enter(field).defaultPrevented).toBe(true);
    await vi.waitFor(() => expect($('.tvin')).not.toBeNull());
    expect($('[data-tvin-title]')?.textContent).toBe('Code du salon');
    expect(document.activeElement).toBe($('[data-tvin-tvkb]'));
    expect($('[data-tvin-live]')?.hidden).toBe(true);
    await vi.waitFor(() => expect(fake.arming).toBe(1));
    push({ qr: 'https://app.test/#/telecommande/x.y' });
    expect(($('[data-tvin-qr] svg') as SVGElement | null)?.dataset.url).toBe('https://app.test/#/telecommande/x.y');
    expect($('[data-tvin-qr]')?.classList.contains('is-empty')).toBe(false);

    // « Clavier de la TV » : panneau fermé, clavier système rendu au champ jusqu'à ce qu'il perde le focus.
    ($('[data-tvin-tvkb]') as HTMLElement).click();
    expect($('.tvin')).toBeNull();
    expect(fake.arming).toBe(0);
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute('inputmode')).toBe('text');
    expect(enter(field).defaultPrevented).toBe(false);
    field.blur();
    expect(field.getAttribute('inputmode')).toBe('none');
  });

  it('serveur sans télécommande : pas de QR, un message, reste le clavier de la TV ; Échap referme sur le champ', async () => {
    const { field } = form();
    field.focus();
    enter(field);
    await vi.waitFor(() => expect(fake.arming).toBe(1));
    push({ status: 'unavailable' });
    expect($('[data-tvin-qr]')?.hidden).toBe(true);
    expect($('[data-tvin-status]')?.textContent).toContain('pas disponible');
    ($('[data-tvin-tvkb]') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect($('.tvin')).toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it('le téléphone scanne : le texte tapé arrive en direct, en grand ; Effacer repart de zéro ; Valider envoie le formulaire', async () => {
    const { field, submits } = form();
    field.focus();
    enter(field);
    await vi.waitFor(() => expect(fake.arming).toBe(1));
    push({ phones: [PHONE] });
    expect($('[data-tvin-live]')?.hidden).toBe(false);
    expect($('[data-tvin-who]')?.textContent).toBe('Pixel 8 écrit…');
    expect(document.activeElement).toBe($('[data-tvin-ok]'));
    const req = fake.requests.at(-1) as { n: number; label: string; kind: string; value: string };
    expect(req).toMatchObject({ label: 'Code du salon', kind: 'text', value: '' });

    let typed = 0;
    field.addEventListener('input', () => typed++);
    fake.receive?.({ v: 'K7Q2', n: req.n, go: false });
    fake.receive?.({ v: 'périmé', n: req.n - 1, go: false });
    expect(field.value).toBe('K7Q2');
    expect(typed).toBe(1);
    expect($('[data-tvin-text]')?.textContent).toBe('K7Q2');

    ($('[data-tvin-clear]') as HTMLElement).click();
    expect(field.value).toBe('');
    const again = fake.requests.at(-1) as { n: number };
    expect(again.n).toBeGreaterThan(req.n);

    fake.receive?.({ v: 'ABCD', n: again.n, go: false });
    ($('[data-tvin-ok]') as HTMLElement).click();
    expect($('.tvin')).toBeNull();
    expect(submits()).toBe(1);
    expect(fake.requests.at(-1)).toBeNull();
  });
});

describe('téléphone déjà connecté : saisie directe', () => {
  it('le focus sur un champ envoie la demande au téléphone, avec un bandeau ; Valider sur le téléphone envoie le formulaire', () => {
    push({ phones: [PHONE] });
    const { field, submits } = form('url');
    field.focus();
    const req = fake.requests.at(-1) as { n: number; kind: string };
    expect(req.kind).toBe('url');
    expect($('.tvin-banner')?.textContent).toContain('Clavier ouvert sur Pixel 8');
    fake.receive?.({ v: 'https://x.test/manifest.json', n: req.n, go: true });
    expect(field.value).toBe('https://x.test/manifest.json');
    expect(submits()).toBe(1);
    expect($('.tvin-banner')).toBeNull();
    expect(fake.requests.at(-1)).toBeNull();
  });

  it('le champ perd le focus : la demande est retirée', () => {
    push({ phones: [PHONE] });
    const { field } = form();
    field.focus();
    expect(fake.requests.at(-1)).not.toBeNull();
    field.blur();
    expect(fake.requests.at(-1)).toBeNull();
    expect($('.tvin-banner')).toBeNull();
  });

  it('OK sur le champ : panneau directement en mode « en direct »', async () => {
    push({ phones: [PHONE] });
    const { field } = form();
    field.focus();
    const n = (fake.requests.at(-1) as { n: number }).n;
    enter(field);
    await vi.waitFor(() => expect($('.tvin')).not.toBeNull());
    expect($('[data-tvin-live]')?.hidden).toBe(false);
    expect($('.tvin-banner')).toBeNull();
    expect((fake.requests.at(-1) as { n: number }).n).toBe(n);
  });
});

describe('validation sans formulaire', () => {
  it('Entrée rejouée sur le champ, sans rouvrir le panneau', async () => {
    const field = document.createElement('input');
    document.body.append(field);
    let seen = 0;
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter') seen++; });
    submit(field);
    expect(seen).toBe(1);
    await Promise.resolve();
    expect($('.tvin')).toBeNull();
  });
});

/** Colonne de la recherche TV : champ en lecture seule hors parcours, touches à l'écran, « Taper sur mon téléphone ». */
function searchScope(): { field: HTMLInputElement; key: HTMLButtonElement; phone: HTMLButtonElement; out: HTMLButtonElement; submits: () => number } {
  const wrap = document.createElement('div');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit de test
  wrap.innerHTML = '<form id="search-form"><aside data-tv-input-scope><label for="search-input">Rechercher</label>' +
    '<input id="search-input" type="search" name="q" readonly tabindex="-1" data-tv-input-target maxlength="5">' +
    '<button type="button" data-tvs-phone>Taper sur mon téléphone</button><button type="button" data-tvs-key="a">a</button></aside></form>' +
    '<button type="button" data-out>Résultat</button>';
  document.body.append(wrap);
  let n = 0;
  wrap.querySelector('form')!.addEventListener('submit', (e) => { e.preventDefault(); n++; });
  const q = <T extends HTMLElement>(sel: string): T => wrap.querySelector(sel) as T;
  return { field: q('#search-input'), key: q('[data-tvs-key]'), phone: q('[data-tvs-phone]'), out: q('[data-out]'), submits: () => n };
}

describe('recherche TV (clavier à l’écran) : le téléphone aussi', () => {
  it('zone à clavier : champ trouvé depuis une touche, rien ailleurs ; valeur tronquée à maxlength', () => {
    const { field, key, out } = searchScope();
    expect(scopeField(key)).toBe(field);
    expect(scopeField(out)).toBeNull();
    setValue(field, 'spiderman');
    expect(field.value).toBe('spide');
  });

  it('téléphone connecté : la télécommande sur les touches suffit, le téléphone écrit dans la recherche ; en sortir lâche la saisie', () => {
    push({ phones: [PHONE] });
    const { field, key, out } = searchScope();
    key.focus();
    const req = fake.requests.at(-1) as { n: number; label: string; kind: string };
    expect(req).toMatchObject({ label: 'Rechercher', kind: 'search' });
    let typed = 0;
    field.addEventListener('input', () => typed++);
    fake.receive?.({ v: 'dune', n: req.n, go: false });
    expect(field.value).toBe('dune');
    expect(typed).toBe(1);
    out.focus();
    expect(fake.requests.at(-1)).toBeNull();
  });

  it('« Taper sur mon téléphone » : panneau QR ; Retour rend le focus au bouton ; Valider lance la recherche', async () => {
    const { field, phone, submits } = searchScope();
    phone.focus();
    await openPhonePanel(field, phone);
    expect($('[data-tvin-title]')?.textContent).toBe('Rechercher');
    ($('[data-tvin-tvkb]') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.activeElement).toBe(phone);

    await openPhonePanel(field, phone);
    push({ phones: [PHONE] });
    const req = fake.requests.at(-1) as { n: number };
    fake.receive?.({ v: 'alien', n: req.n, go: false });
    ($('[data-tvin-ok]') as HTMLElement).click();
    expect(submits()).toBe(1);
    expect(document.activeElement).toBe(phone);
    expect(field.value).toBe('alien');
  });

  it('« Clavier de la TV » depuis la recherche : le champ redevient modifiable jusqu’à ce qu’il perde le focus', async () => {
    const { field, phone } = searchScope();
    await openPhonePanel(field, phone);
    ($('[data-tvin-tvkb]') as HTMLElement).click();
    expect(field.readOnly).toBe(false);
    expect(document.activeElement).toBe(field);
    field.blur();
    expect(field.readOnly).toBe(true);
  });
});

describe('écran de connexion (sans compte)', () => {
  it('ni panneau ni demande au téléphone : le clavier de la TV reste', async () => {
    auth.status = 'needs-login';
    push({ phones: [PHONE] });
    fake.requests.length = 0;
    const { field } = form();
    field.focus();
    expect(fake.requests).toHaveLength(0);
    expect(enter(field).defaultPrevented).toBe(false);
    await Promise.resolve();
    expect($('.tvin')).toBeNull();
  });
});

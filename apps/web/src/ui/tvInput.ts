/* Saisie de texte en mode TV avec le clavier du téléphone (maquette « B + C » choisie le 2026-12-12).
 * Taper un code ou une adresse lettre par lettre à la télécommande est pénible ; le téléphone a un vrai clavier.
 * - Un téléphone télécommande est déjà connecté (remote/screen.ts) : dès qu'un champ prend le focus, le téléphone passe sur
 *   son onglet « Saisie » et chaque lettre tapée arrive dans le champ, en direct. Rien à faire sur la TV.
 * - Sinon, OK sur un champ ouvre le panneau « Saisir » (tvInputPanel.ts) : grand QR code à scanner, ou clavier de la TV.
 * Le clavier système de la TV ne s'ouvre plus tout seul au focus (inputmode="none") : seulement par « Clavier de la TV ».
 * Chargé à part, seulement en mode TV (tvNav.ts). */
import type { InputRequest, RemotePhone } from '../remote/screen';
import { t } from '../i18n';
import { auth } from '../data/auth';
import '../styles/tvInput.css';

type Field = HTMLInputElement | HTMLTextAreaElement;
type Screen = typeof import('../remote/screen');

const TEXT_TYPES = new Set(['text', 'search', 'url', 'email', 'password', 'number', 'tel']);
/** Appairage de cet écran (même clé que remote/link.ts, sans charger le module). */
const SCREEN_KEY = 'laststream.remote.screen';

/** Champ de texte où le téléphone peut écrire au focus (pas les champs en lecture seule ; la recherche TV passe par scopeField). */
export function isTextField(el: EventTarget | null): el is Field {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (!(el instanceof HTMLInputElement) || !TEXT_TYPES.has(el.type) || el.readOnly || el.disabled) return false;
  return el.id !== 'search-input' && !el.closest('[data-tv-native-input]');
}

/**
 * Champ à clavier à l'écran (recherche TV) : le champ reste en lecture seule et hors du parcours, la télécommande se promène
 * sur les touches de sa zone (data-tv-input-scope). Un téléphone connecté écrit dans ce champ tant que le focus est dans la zone.
 */
export function scopeField(el: EventTarget | null): HTMLInputElement | null {
  if (!(el instanceof Element)) return null;
  return el.closest('[data-tv-input-scope]')?.querySelector<HTMLInputElement>('input[data-tv-input-target]') ?? null;
}

/** Le clavier du téléphone demande un compte connecté (appairage de l'écran) : pas sur l'écran de connexion. */
const signedIn = (): boolean => auth.status === 'ready' || auth.status === 'needs-profile';

/** Nom du champ montré sur le téléphone et en titre du panneau : libellé, aria-label, sinon texte d'aide. */
export function fieldLabel(f: Field): string {
  const byFor = f.id ? document.querySelector<HTMLLabelElement>('label[for="' + CSS.escape(f.id) + '"]') : null;
  const text = f.getAttribute('aria-label') || byFor?.textContent || f.closest('label')?.textContent || f.placeholder || t('Saisir un texte');
  return text.replace(/\s+/g, ' ').trim().slice(0, 120);
}

const kindOf = (f: Field): string => (f instanceof HTMLTextAreaElement ? 'text' : f.type);

let screen: Screen | null = null;
let phones: RemotePhone[] = [];
let cur: { field: Field; n: number } | null = null;
let seq = Math.floor(Math.random() * 1000) * 1000;
let liveEl: HTMLElement | null = null;
let panelOpen = false;
const listeners = new Set<() => void>();

/** Téléphones connectés à cet instant. */
export const onlinePhones = (): RemotePhone[] => phones.filter((p) => p.online);
/** Suit l'arrivée d'un téléphone et chaque lettre reçue (panneau ouvert). */
export function watch(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
const changed = (): void => { for (const fn of listeners) fn(); };

/** Module de la télécommande, chargé une fois ; suit la liste des téléphones. */
export async function loadScreen(): Promise<Screen> {
  if (screen) return screen;
  const m = await import('../remote/screen');
  if (!screen) {
    screen = m;
    m.subscribe((v) => {
      const before = onlinePhones().length;
      phones = v.phones;
      if (cur && onlinePhones().length && !before) ask(cur.field);
      changed();
    });
  }
  return m;
}

/** Valeur posée comme une frappe : les vues qui écoutent « input » (filtre, bouton activé) suivent. */
export function setValue(f: Field, v: string): void {
  f.value = f.maxLength > 0 ? v.slice(0, f.maxLength) : v;
  f.dispatchEvent(new Event('input', { bubbles: true }));
}

let passing = false;
/** Valide le champ comme Entrée : envoi du formulaire, sinon la touche rejouée (sans rouvrir le panneau). */
export function submit(f: Field): void {
  f.dispatchEvent(new Event('change', { bubbles: true }));
  if (f instanceof HTMLInputElement && f.form) { f.form.requestSubmit(); return; }
  passing = true;
  try { f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); } finally { passing = false; }
}

/** Demande le texte de ce champ au téléphone ; `fresh` : nouvelle demande (le téléphone repart du texte du champ). */
export function ask(f: Field, fresh = true): void {
  if (!screen) return;
  if (!cur || cur.field !== f || fresh) cur = { field: f, n: ++seq };
  const req: InputRequest = { n: cur.n, label: fieldLabel(f), kind: kindOf(f), value: f.value };
  screen.requestInput(req, (c) => {
    if (!cur || c.n !== cur.n) return;
    setValue(cur.field, c.v);
    changed();
    if (c.go) { const field = cur.field; release(); window.dispatchEvent(new CustomEvent('tvinput:done')); submit(field); }
  });
  showLive();
}

/** Plus de saisie en cours : le téléphone revient à son onglet précédent. */
export function release(): void {
  cur = null;
  screen?.requestInput(null);
  liveEl?.remove();
  liveEl = null;
}

/** Bandeau du bas « Clavier ouvert sur … » tant que le téléphone écrit dans un champ (sans panneau). */
function showLive(): void {
  const phone = onlinePhones()[0];
  if (panelOpen || !phone) { liveEl?.remove(); liveEl = null; return; }
  if (!liveEl) {
    liveEl = document.createElement('div');
    liveEl.className = 'tvin-banner';
    liveEl.setAttribute('role', 'status');
    document.body.append(liveEl);
  }
  const b = document.createElement('b');
  b.textContent = t('Clavier ouvert sur {name}', { name: phone.name });
  const s = document.createElement('span');
  s.textContent = t('Tape sur le téléphone, le texte arrive ici · OK pour plus d’options');
  liveEl.replaceChildren(b, s);
}

export const setPanelOpen = (on: boolean): void => { panelOpen = on; if (on) { liveEl?.remove(); liveEl = null; } };

/** Mode « Clavier de la TV » : le clavier système s'ouvre sur ce champ jusqu'à ce qu'il perde le focus. */
export function useTvKeyboard(f: Field): void {
  if (f.readOnly) {
    // Champ à clavier à l'écran : modifiable le temps de la saisie système.
    f.readOnly = false;
    f.addEventListener('blur', () => { f.readOnly = true; }, { once: true });
  }
  f.dataset.tvNative = '1';
  f.removeAttribute('inputmode');
  if (f.dataset.tvInputmode) f.setAttribute('inputmode', f.dataset.tvInputmode);
  f.focus();
}

let quiet: Field | null = null;
/** Focus rendu au champ sans redemander le texte au téléphone (après Valider). */
export function focusQuietly(f: Field): void {
  quiet = f;
  try { f.focus(); } finally { quiet = null; }
}

/** Focus dans une zone à clavier à l'écran (ou ailleurs) : le téléphone connecté y écrit, ou la lâche en la quittant. */
function onScopeFocus(target: EventTarget | null): void {
  const sf = scopeField(target);
  if (sf && onlinePhones().length && signedIn() && cur?.field !== sf) ask(sf);
  else if (!sf && !panelOpen && cur?.field.hasAttribute('data-tv-input-target')) release();
}

function onFocusIn(e: FocusEvent): void {
  const f = e.target;
  if (!isTextField(f)) { onScopeFocus(f); return; }
  if (f.dataset.tvNative === '1' || !signedIn()) return;
  // Clavier système fermé au focus : il ne recouvre plus la page à chaque passage de la télécommande.
  if (f.getAttribute('inputmode') !== 'none') {
    if (f.hasAttribute('inputmode')) f.dataset.tvInputmode = f.getAttribute('inputmode') as string;
    f.setAttribute('inputmode', 'none');
  }
  if (onlinePhones().length && quiet !== f) ask(f);
}

function onFocusOut(e: FocusEvent): void {
  const f = e.target;
  if (!isTextField(f)) return;
  if (f.dataset.tvNative === '1') { delete f.dataset.tvNative; f.setAttribute('inputmode', 'none'); }
  // Le focus part dans le panneau « Saisir » : la saisie continue.
  if (panelOpen || !cur || cur.field !== f) return;
  release();
}

async function openPanel(f: Field, back?: HTMLElement): Promise<void> {
  const m = await import('./tvInputPanel');
  m.openTvInputPanel(f, back);
}

/** « Taper sur mon téléphone » d'une zone à clavier à l'écran : panneau QR, le focus revient sur `back` à la fermeture. */
export function openPhonePanel(f: Field, back: HTMLElement): Promise<void> { return openPanel(f, back); }

function onKey(e: KeyboardEvent): void {
  if (passing || e.key !== 'Enter' || e.defaultPrevented || document.documentElement.dataset.device !== 'tv') return;
  const f = e.target;
  if (!isTextField(f) || f.dataset.tvNative === '1' || !signedIn()) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  void openPanel(f);
}

function onClick(e: MouseEvent): void {
  const f = e.target;
  if (document.documentElement.dataset.device !== 'tv' || !isTextField(f) || f.dataset.tvNative === '1' || panelOpen || !signedIn()) return;
  void openPanel(f);
}

let started = false;
/** Branché par tvNav.ts au démarrage du mode TV. */
export function startTvInput(): void {
  if (started) return;
  started = true;
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  // Capture : avant les vues qui valident le champ à Entrée.
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('click', onClick);
  // Page quittée sans focus déplacé (zone à clavier à l'écran retirée) : le téléphone lâche la saisie.
  window.addEventListener('hashchange', () => setTimeout(() => { if (cur && !cur.field.isConnected) release(); }, 0));
  // Écran déjà appairé : la liste des téléphones est suivie dès maintenant (saisie directe sans panneau).
  try { if (localStorage.getItem(SCREEN_KEY)) void loadScreen(); } catch (_) { /* stockage indisponible */ }
}

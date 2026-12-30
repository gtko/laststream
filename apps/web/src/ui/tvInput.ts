import type { InputRequest, RemotePhone } from '../remote/screen';
import { t } from '../i18n';
import { auth } from '../data/auth';
import '../styles/tvInput.css';

type Field = HTMLInputElement | HTMLTextAreaElement;
type Screen = typeof import('../remote/screen');

const TEXT_TYPES = new Set(['text', 'search', 'url', 'email', 'password', 'number', 'tel']);
const SCREEN_KEY = 'laststream.remote.screen';

export function isTextField(el: EventTarget | null): el is Field {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (!(el instanceof HTMLInputElement) || !TEXT_TYPES.has(el.type) || el.readOnly || el.disabled) return false;
  return el.id !== 'search-input' && !el.closest('[data-tv-native-input]');
}

export function scopeField(el: EventTarget | null): HTMLInputElement | null {
  if (!(el instanceof Element)) return null;
  return el.closest('[data-tv-input-scope]')?.querySelector<HTMLInputElement>('input[data-tv-input-target]') ?? null;
}

const signedIn = (): boolean => auth.status === 'ready' || auth.status === 'needs-profile';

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

export const onlinePhones = (): RemotePhone[] => phones.filter((p) => p.online);
export function watch(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
const changed = (): void => { for (const fn of listeners) fn(); };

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

export function setValue(f: Field, v: string): void {
  f.value = f.maxLength > 0 ? v.slice(0, f.maxLength) : v;
  f.dispatchEvent(new Event('input', { bubbles: true }));
}

let passing = false;
export function submit(f: Field): void {
  f.dispatchEvent(new Event('change', { bubbles: true }));
  if (f instanceof HTMLInputElement && f.form) { f.form.requestSubmit(); return; }
  passing = true;
  try { f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); } finally { passing = false; }
}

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

export function release(): void {
  cur = null;
  screen?.requestInput(null);
  liveEl?.remove();
  liveEl = null;
}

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

export function useTvKeyboard(f: Field): void {
  if (f.readOnly) {
    f.readOnly = false;
    f.addEventListener('blur', () => { f.readOnly = true; }, { once: true });
  }
  f.dataset.tvNative = '1';
  f.removeAttribute('inputmode');
  if (f.dataset.tvInputmode) f.setAttribute('inputmode', f.dataset.tvInputmode);
  f.focus();
}

let quiet: Field | null = null;
export function focusQuietly(f: Field): void {
  quiet = f;
  try { f.focus(); } finally { quiet = null; }
}

function onScopeFocus(target: EventTarget | null): void {
  const sf = scopeField(target);
  if (sf && onlinePhones().length && signedIn() && cur?.field !== sf) ask(sf);
  else if (!sf && !panelOpen && cur?.field.hasAttribute('data-tv-input-target')) release();
}

function onFocusIn(e: FocusEvent): void {
  const f = e.target;
  if (!isTextField(f)) { onScopeFocus(f); return; }
  if (f.dataset.tvNative === '1' || !signedIn()) return;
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
  if (panelOpen || !cur || cur.field !== f) return;
  release();
}

async function openPanel(f: Field, back?: HTMLElement): Promise<void> {
  const m = await import('./tvInputPanel');
  m.openTvInputPanel(f, back);
}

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
export function startTvInput(): void {
  if (started) return;
  started = true;
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('click', onClick);
  window.addEventListener('hashchange', () => setTimeout(() => { if (cur && !cur.field.isConnected) release(); }, 0));
  try { if (localStorage.getItem(SCREEN_KEY)) void loadScreen(); } catch (_) {}
}

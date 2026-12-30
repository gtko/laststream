import { isForumVisitor } from '../data/auth';
import { onDataEvent } from '../data/events';
import { isTvDevice } from './device';
import { app } from './dom';
import { tabbar } from './home';
import { isHomeHash, isImmersive, tabOf } from './shellRoute';
import { state } from './state';

let bar: HTMLElement | null = null;

const parse = (html: string): HTMLElement => {
  const box = document.createElement('template');
  box.innerHTML = html; // eslint-disable-line laststream/no-html-sink
  return box.content.firstElementChild as HTMLElement;
};
const hrefs = (el: Element) => Array.from(el.children, (t) => t.getAttribute('href') || 'search').join(' ');

function patch(tab: Element, next: Element) {
  for (const a of Array.from(tab.attributes)) if (!next.hasAttribute(a.name)) tab.removeAttribute(a.name);
  for (const a of Array.from(next.attributes)) if (tab.getAttribute(a.name) !== a.value) tab.setAttribute(a.name, a.value);
}

function visible(hash: string): boolean {
  if (isTvDevice() || isForumVisitor() || isImmersive(hash)) return false;
  return !isHomeHash(hash) || state.inDetail || !!app.querySelector('#main:not(.sk-page)');
}

export function syncShell(): void {
  const hash = location.hash;
  const on = visible(hash);
  document.documentElement.classList.toggle('has-tabbar', on);
  if (!on && !bar) return;
  const next = parse(tabbar(tabOf(hash)));
  if (!bar?.isConnected) {
    bar = next;
    document.body.append(bar);
  } else if (hrefs(bar) === hrefs(next)) Array.from(next.children).forEach((t, i) => patch(bar!.children[i]!, t));
  else bar.replaceChildren(...Array.from(next.childNodes));
  bar.inert = !on;
  const i = Array.from(bar.children).findIndex((t) => t.classList.contains('is-current'));
  bar.classList.toggle('has-current', i >= 0);
  bar.style.setProperty('--tab-n', String(bar.children.length));
  if (i >= 0) bar.style.setProperty('--tab-i', String(i));
}

window.addEventListener('hashchange', () => syncShell());
onDataEvent((e) => { if (e.kind === 'profile') syncShell(); });

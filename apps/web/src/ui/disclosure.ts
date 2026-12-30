export function setOpenState(btn: Element | null | undefined, open: unknown) {
  if (!btn) return;
  btn.setAttribute('aria-expanded', String(!!open));
  btn.classList.toggle('is-open', !!open);
}

export function toggleOpen(isOpen: () => boolean, open: () => void, close: () => void) {
  if (isOpen()) { close(); return false; }
  open();
  return true;
}

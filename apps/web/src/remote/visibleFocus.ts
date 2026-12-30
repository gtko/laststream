const ATTR = 'data-remote-focus';

export function withVisibleFocus<T>(fn: () => T): T {
  const proto = HTMLElement.prototype;
  const nativeFocus = proto.focus;
  proto.focus = function focusVisible(this: HTMLElement, options?: FocusOptions): void {
    nativeFocus.call(this, { ...options, focusVisible: true } as FocusOptions);
  };
  try {
    return fn();
  } finally {
    proto.focus = nativeFocus;
  }
}

export function markRemoteFocus(): void {
  const el = document.activeElement;
  for (const old of document.querySelectorAll('[' + ATTR + ']')) if (old !== el) old.removeAttribute(ATTR);
  if (el instanceof HTMLElement && el !== document.body) el.setAttribute(ATTR, '');
}

export function showRemoteFocus(): void {
  markRemoteFocus();
  requestAnimationFrame(markRemoteFocus);
}

let probe: (el: Element) => boolean = () => false;

export function setCtxProbe(fn: (el: Element) => boolean): void {
  probe = fn;
}

export function hasCtxMenu(el: Element): boolean {
  return probe(el);
}

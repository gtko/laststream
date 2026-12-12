// Sonde « cet élément a-t-il un menu ? » : rien tant que le menu contextuel ne s'est pas inscrit, puis sa réponse.
import { describe, expect, it } from 'vitest';
import { hasCtxMenu, setCtxProbe } from '../src/ui/ctxProbe';

describe('ctxProbe', () => {
  it('non par défaut, puis la réponse de la sonde inscrite', () => {
    const el = document.createElement('div');
    expect(hasCtxMenu(el)).toBe(false);
    setCtxProbe((x) => x === el);
    expect(hasCtxMenu(el)).toBe(true);
    expect(hasCtxMenu(document.createElement('div'))).toBe(false);
  });
});

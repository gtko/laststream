// Points d'accroche du mouvement : sans ui/motion.js, ils ne font rien et la navigation passe directement.
import { describe, expect, it, vi } from 'vitest';
import { motionHooks } from '../src/ui/motionHooks';

describe('motionHooks par défaut', () => {
  it('ne fait rien et laisse passer la navigation', () => {
    const el = document.createElement('div');
    expect(() => { motionHooks.enterView(el); motionHooks.returnView(el); }).not.toThrow();
    expect(typeof motionHooks.navProgress()).toBe('function');
    motionHooks.navProgress()();
    const route = vi.fn();
    motionHooks.nav(route);
    expect(route).toHaveBeenCalledOnce();
  });
});

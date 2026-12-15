/* Aperçu TV : la bande-annonce placée en px par fitPreview n'est plus remontée une seconde fois par le centrage CSS de
 * repli (top 42 % + translateY(-50 %)), qui la coupait en deux morceaux sur grand écran (2026-12-14). */
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

let fitPreview: typeof import('../src/ui/preview').fitPreview;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  ({ fitPreview } = await import('../src/ui/preview'));
});

describe('fitPreview', () => {
  it('couvre le cadre en px et annule le transform CSS', () => {
    const media = document.createElement('div');
    media.className = 'tp-video';
    Object.defineProperty(media, 'offsetWidth', { value: 1852 });
    Object.defineProperty(media, 'offsetHeight', { value: 848 });
    const iframe = document.createElement('iframe');
    iframe.style.transform = 'translateY(-50%)';
    media.append(iframe);
    fitPreview({ media, iframe });
    expect(iframe.style.transform).toBe('none');
    const top = parseFloat(iframe.style.top);
    const h = parseFloat(iframe.style.height);
    expect(top).toBeLessThanOrEqual(0);
    expect(top + h).toBeGreaterThanOrEqual(848);
  });
});

// Fenêtre « Piloter avec mon téléphone » ouverte depuis les Réglages : code en préparation, QR code affiché puis retiré,
// téléphones appairés (déconnecter un, tous, ne plus utiliser la télécommande), arrêt du code quand la fenêtre se ferme.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ScreenView } from '../src/remote/screen';

const rc = vi.hoisted(() => ({ listener: null as null | ((v: unknown) => void), stop: 0, unsub: 0, calls: [] as string[] }));
vi.mock('../src/remote/screen', async (orig) => ({
  ...(await orig<typeof import('../src/remote/screen')>()),
  subscribe: (fn: (v: unknown) => void) => { rc.listener = fn; return () => { rc.unsub += 1; }; },
  startArming: () => () => { rc.stop += 1; },
  revoke: (rid: string) => { rc.calls.push('revoke:' + rid); },
  revokeAll: () => { rc.calls.push('revokeAll'); },
  unpair: () => { rc.calls.push('unpair'); },
}));

const emit = (v: Partial<ScreenView>) => rc.listener!({ status: 'idle', qr: null, exp: 0, phones: [], ...v });
const dlg = () => document.querySelector('[data-remote-dlg]') as HTMLElement;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  await import('../src/ui/settings.js');
});

describe('télécommande : fenêtre du QR code', () => {
  it('ouverte par le bouton des Réglages, suit l’état de la télécommande', async () => {
    const detail = document.getElementById('detail') as HTMLElement;
    detail.innerHTML = '<div class="set-page"><button type="button" data-remote-open>Afficher le QR code</button></div>';
    (detail.querySelector('[data-remote-open]') as HTMLElement).click();
    await vi.waitFor(() => expect(dlg()).not.toBeNull());

    emit({ status: 'connecting' });
    expect(dlg().querySelector('[data-rm-status]')!.textContent).toBe('Préparation du code…');
    expect(dlg().querySelector('[data-rm-qr]')!.classList.contains('is-empty')).toBe(true);

    emit({ status: 'ready', qr: 'https://app.test/r#k1', phones: [{ rid: 'r1', name: 'Pixel <b>', online: true }, { rid: 'r2', name: 'iPhone', online: false }] });
    expect(dlg().querySelector('[data-rm-qr] svg')).not.toBeNull();
    expect(dlg().querySelector('[data-rm-status]')!.textContent).toBe('');
    expect(dlg().querySelectorAll('[data-rm-phones] li')).toHaveLength(2);
    expect(dlg().querySelector('.rm-name')!.textContent).toBe('Pixel <b>');
    (dlg().querySelector('[data-rm-revoke="r1"]') as HTMLElement).click();
    (dlg().querySelector('[data-rm-revoke-all]') as HTMLElement).click();
    (dlg().querySelector('[data-rm-unpair]') as HTMLElement).click();
    expect(rc.calls).toEqual(['revoke:r1', 'revokeAll', 'unpair']);

    emit({ status: 'unavailable', qr: null });
    expect(dlg().querySelector('[data-rm-qr] svg')).toBeNull();
    expect(dlg().querySelector('[data-rm-status]')!.textContent).toContain('pas disponible');
    expect(dlg().querySelector('[data-rm-phones]')!.innerHTML).toBe('');

    dlg().remove();
    await vi.waitFor(() => expect(rc.stop).toBe(1), { timeout: 2000 });
    expect(rc.unsub).toBe(1);
  });
});

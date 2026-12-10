// Points d'entrée du Social avant l'enregistrement des lots : appels sans effet, nettoyage de liste neutre,
// et file d'attente rejouée quand le Social se charge à la demande.
import { describe, expect, it, vi } from 'vitest';
import * as hooks from '../src/ui/socialHooks';

describe('points d’entrée du Social', () => {
  it('implémentations par défaut : rien ne se passe, la liste renvoie un nettoyage', () => {
    hooks.openProfileEditor();
    hooks.openConversation('dm:p1');
    hooks.openShareDialog({ media: { type: 'movie', tmdbId: 1, title: 'X' } });
    hooks.inviteToParty('p1');
    hooks.openPartyLobby('party1');
    expect(hooks.launchPlayback({ type: 'movie', id: 1 })).toBeUndefined();
    const cleanup = hooks.renderConversationList(document.createElement('div'));
    expect(typeof cleanup).toBe('function');
    cleanup();
  });

  it('hook inconnu refusé', () => {
    expect(() => hooks.registerSocialHook('nope' as 'inviteToParty', () => undefined)).toThrow();
  });

  it('chargement différé : appel mis en file puis rejoué, échec signalé', async () => {
    const seen: string[] = [];
    const notify = vi.fn();
    hooks.setSocialNotifier(notify);
    hooks.setSocialLoader(async () => { hooks.registerSocialHook('inviteToParty', (pid) => { seen.push(pid); }); hooks.markSocialReady(); });
    expect(hooks.inviteToParty('p2')).toBeUndefined();
    await vi.waitFor(() => expect(seen).toEqual(['p2']));
    hooks.setSocialLoader(async () => { throw new Error('réseau'); });
    hooks.openConversation('g:1');
    const stop = hooks.renderConversationList(document.createElement('div'));
    stop();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
  });
});

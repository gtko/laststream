import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AudioReader } from '../src/karaoke/audio';
import { createNativeKaraoke } from '../src/karaoke/nativeBridge';

// Pas de téléchargement du modèle dans ces tests : le travailleur est factice.
vi.mock('../src/karaoke/model', async (orig) => ({ ...(await orig<object>()), loadModelFiles: () => new Promise(() => undefined) }));

class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  postMessage(msg: { id: number; words?: string[] }): void {
    const n = msg.words?.length ?? 0;
    const times = Float32Array.from({ length: n * 2 }, (_, k) => (k >> 1) * 0.5 + (k % 2) * 0.5);
    setTimeout(() => this.onmessage?.({ data: { type: 'done', id: msg.id, times, ms: 3 } }), 0);
  }
}

const reader = (): AudioReader => ({
  size: 99,
  duration: 30,
  startTime: 0,
  read: async (start, end) => ({ data: new Float32Array(Math.round((end - start) * 16000)), rate: 16000 }),
  close: () => undefined,
});

describe('karaoké natif : envoi des répliques', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('envoie la liste étalée puis les répliques calées sur la voix', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const sent: Array<{ from?: number; cues?: Array<{ p?: unknown }>; style?: string }> = [];
    const k = createNativeKaraoke({
      url: 'piste.srt', lang: 'fr', ui: 'fr', title: 'Film', mediaKey: 'movie:1', style: 'sweep', speakers: true, sync: false,
      loadCues: async () => [{ start: 1, end: 3, text: 'bonjour à tous' }, { start: 3.5, end: 5, text: '- Salut' }],
      openAudio: async () => reader(),
      send: (o) => { sent.push(o); },
      setDelay: () => undefined,
      wordInfo: () => undefined,
    });
    k.update(1);
    await vi.waitFor(() => expect(sent.length).toBe(2), { timeout: 3000 });
    expect(sent[0]?.style).toBe('sweep');
    expect(sent[0]?.cues?.length).toBe(2);
    expect(sent[1]?.from).toBe(0);
    expect(sent[1]?.cues?.length).toBe(2);
    k.dispose();
  });
});

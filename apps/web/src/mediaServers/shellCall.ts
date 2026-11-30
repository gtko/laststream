/* Appels de l'app ordinateur pour les dossiers de vidéos (`media-folder-*` → `media-folder-reply`). Une app plus ancienne ne
 * connaît pas ces commandes et ne répond pas : l'appel rend null après son délai. */
import { connectShell, type ShellTransport } from '../player/shell';

export interface FolderReply { requestId: number; ok?: boolean; code?: string; [k: string]: unknown }

const channels = new WeakMap<ShellTransport, { next: number; pending: Map<number, (r: FolderReply) => void> }>();

export async function shellCall(method: string, params: Record<string, unknown>, timeoutMs: number): Promise<FolderReply | null> {
  const sh = await connectShell();
  if (!sh) return null;
  let ch = channels.get(sh);
  if (!ch) {
    const state = { next: 1, pending: new Map<number, (r: FolderReply) => void>() };
    sh.on('media-folder-reply', (payload) => {
      const r = payload as FolderReply | null;
      const done = r && typeof r.requestId === 'number' ? state.pending.get(r.requestId) : undefined;
      if (done && r) { state.pending.delete(r.requestId); done(r); }
    });
    channels.set(sh, state);
    ch = state;
  }
  const id = ch.next++;
  const c = ch;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { c.pending.delete(id); resolve(null); }, timeoutMs);
    c.pending.set(id, (r) => { clearTimeout(timer); resolve(r); });
    sh.send(method, { requestId: id, ...params });
  });
}

let support: Promise<boolean> | null = null;
/** L'app ordinateur connaît-elle les commandes des serveurs de médias (versions de décembre 2026 et suivantes) ? */
export function shellMediaSupported(): Promise<boolean> {
  if (!support) {
    support = shellCall('media-folder-base', {}, 3_000).then((r) => !!r);
    support.then((ok) => { if (!ok) support = null; });
  }
  return support;
}

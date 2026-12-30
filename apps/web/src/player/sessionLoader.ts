import { toast } from '../ui/dom';
import { launchSlot } from '../party/launchSlot';
import { t } from '../i18n';

type SessionModule = typeof import('./session');
type Launch = 'playBest' | 'playSource';

let mod: SessionModule | null = null;
let pending: Promise<SessionModule> | null = null;
let generation = 0;

function loadSession(): Promise<SessionModule> {
  if (!pending) {
    pending = import('./session').then((m) => {
      if (!m) { pending = null; return m; }
      mod = m;
      return m;
    }).catch((e) => {
      pending = null;
      toast(t('Lecteur indisponible, vérifiez la connexion.'));
      throw e;
    });
  }
  return pending;
}

export const isPlayerOpen = () => !!mod && mod.isPlayerOpen();

export const loadedPlayer = () => mod;

export const isPlayerFull = () => !!mod && mod.isPlayerFull();

export function leavePlayer() {
  if (mod) mod.leavePlayer();
}

export function playerBack() {
  if (mod) mod.playerBack({ system: true });
}

export function closePlayer() {
  if (mod) mod.closePlayer();
  else generation++;
}

async function launch<K extends Launch>(name: K, args: Parameters<SessionModule[K]>): Promise<void> {
  const g = generation;
  let m: SessionModule | null;
  if (mod) m = mod;
  else {
    const onBack = () => { generation++; };
    window.addEventListener('popstate', onBack);
    try { m = await loadSession(); } finally { window.removeEventListener('popstate', onBack); }
  }
  if (!m || g !== generation) return undefined;
  const fn = m[name] as (...a: Parameters<SessionModule[K]>) => Promise<void>;
  return fn(...args);
}

export const playBest = (...args: Parameters<SessionModule['playBest']>) => launch('playBest', args);

export function prelaunch(...args: Parameters<SessionModule['prelaunch']>): void {
  const run = (m: SessionModule | null) => { if (m) void m.prelaunch(...args); };
  if (mod) { run(mod); return; }
  import('./session').then(run).catch(() => undefined);
}
export const playSource = (...args: Parameters<SessionModule['playSource']>) => launch('playSource', args);

launchSlot.fn = async (request, o) => {
  const g = generation;
  const { partyBridge } = await import('../party/bridge');
  const c = partyBridge.client;
  const r = await playBest(request, null, { resume: o.resume, force: true, prefer: o.prefer, partyLang: o.partyLang, partyFingerprint: o.partyFingerprint, hostLabel: o.hostLabel, chosen: o.chosen, chosenLoaded: o.chosenLoaded });
  if (g !== generation && partyBridge.client === c) partyBridge.leave();
  return r;
};

import { t } from '../i18n';
import type { Json } from '../data/lt';

interface Hooks {
  openProfileEditor(): void;
  openConversation(conv: string): void;
  renderConversationList(el: HTMLElement): () => void;
  openShareDialog(opts: Json): void;
  inviteToParty(pid: string): void;
  openPartyLobby(partyId: string): void;
  launchPlayback(request: Json, opener?: Json, opts?: Json): unknown;
}
type HookName = keyof Hooks;
type AnyFn = (...x: unknown[]) => unknown;

const impl: Hooks = {
  openProfileEditor: () => {},
  openConversation: (_conv: string) => {},
  renderConversationList: (_el: HTMLElement) => () => {},
  openShareDialog: (_opts: Json) => {},
  inviteToParty: (_pid: string) => {},
  openPartyLobby: (_partyId: string) => {},
  launchPlayback: (_request: Json, _opener?: Json, _opts?: Json) => undefined,
};

export function registerSocialHook<K extends HookName>(name: K, fn: Hooks[K]) {
  if (!(name in impl)) throw new Error(`${t('Hook social inconnu :')} ${name}`);
  impl[name] = fn;
}

let loader: (() => Promise<unknown>) | null = null;
let ready = true;

export function setSocialLoader(fn: () => Promise<unknown>) { loader = fn; ready = false; }
export function markSocialReady() { ready = true; }
export const ensureSocial = () => (loader && !ready ? loader() : Promise.resolve());

let notify: (msg: string) => unknown = () => undefined;
export function setSocialNotifier(fn: (msg: string) => unknown) { notify = fn; }
const SOCIAL_FAIL = t('Impossible de charger cette fonction, vérifiez la connexion.');
const call = <K extends HookName>(name: K, a: Parameters<Hooks[K]>) => {
  const run = () => (impl[name] as AnyFn)(...a);
  if (ready) return run();
  void ensureSocial().then(run).catch(() => notify(SOCIAL_FAIL));
  return undefined;
};

export const openProfileEditor = (...a: Parameters<Hooks['openProfileEditor']>) => call('openProfileEditor', a);
export const openConversation = (...a: Parameters<Hooks['openConversation']>) => call('openConversation', a);
export const renderConversationList = (...a: Parameters<Hooks['renderConversationList']>) => {
  if (ready) return impl.renderConversationList(...a);
  let cleanup: (() => void) | undefined;
  let closed = false;
  void ensureSocial().then(() => { if (!closed) cleanup = impl.renderConversationList(...a); }).catch(() => notify(SOCIAL_FAIL));
  return () => { closed = true; if (typeof cleanup === 'function') cleanup(); };
};
export const openShareDialog = (...a: Parameters<Hooks['openShareDialog']>) => call('openShareDialog', a);
export const inviteToParty = (...a: Parameters<Hooks['inviteToParty']>) => call('inviteToParty', a);
export const openPartyLobby = (...a: Parameters<Hooks['openPartyLobby']>) => call('openPartyLobby', a);
export const launchPlayback = (...a: Parameters<Hooks['launchPlayback']>) => call('launchPlayback', a);

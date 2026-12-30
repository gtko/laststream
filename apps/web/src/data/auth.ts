import { loadFlags } from './flags';
import { getBase, getConfig, isOfficialBase, PUBLIC_BASE, saveSettings } from './config';
import { clearElevation } from './adminApi';
import { emitDataEvent } from './events';
import { applyAccountFilters, loadServerHidden, setFiltersPusher, setHiddenBackend } from './homeFilters';
import { apiHiddenBackend } from './hiddenApi';
import { startPresenceV2, stopPresenceV2 } from './presenceV2';
import { claimLocalConfig, clearLocalAccountData, CONFIG_SETTING_KEY, configForAccount, reconcileConfig } from './configSync';
import { sectionAllowed } from './kid';
import { applyPrefs, snapshotPrefs } from './prefsSync';
import { clearDubOnly } from './langPrefs';
import { ServerUserStore, profileFromDto } from './serverUserStore';
import {
  clearLegacyLocalMode, clearSession, dropProfileToken, getSession, saveProfileToken, setActiveProfile,
  setSession, validProfileToken,
} from './session';
import { dropSyncedLists, pushTvSources, reconcileTvSources, refreshAll, setTvSourcesPusher } from './tvSources';
import * as api from './userApi';
import { authEvents, UserApiError, type ProfileDto, type ProfileInput } from './userApi';
import { LocalUserStore, setUserStore, type Profile } from './userStore';
import { claimDownloadsOwner, markPurgePending, setDownloadsOwner } from '../downloads/settings';
import { t as tr } from '../i18n';

export type AuthStatus = 'local' | 'offline' | 'needs-login' | 'needs-profile' | 'needs-subscription' | 'ready';

export const auth = {
  status: 'local' as AuthStatus,
  username: '',
  accountId: '',
  isOwner: false,
  locked: false,
  community: false,
  profiles: [] as Profile[],
  profile: null as Profile | null,
};

export const isProfileLocked = (): boolean => auth.locked;

let store: ServerUserStore | null = null;
const listeners = new Set<() => void>();
export const onAuthChange = (fn: () => void): (() => void) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (): void => listeners.forEach((f) => f());

export const isServerMode = (): boolean => auth.status === 'ready' && auth.profile !== null;
export const kidMaxAge = (): number | null => (auth.profile && auth.profile.isKid ? auth.profile.kidMaxAge ?? 12 : null);
export const kidSection = (id: string): boolean => !isKidProfile() || sectionAllowed(auth.profile?.allowedCatalogs, id);
export const isKidProfile = (): boolean => kidMaxAge() !== null;
export const isOwner = (): boolean => auth.isOwner;
export const hasCommunity = (): boolean => auth.community && isServerMode() && !isKidProfile();
let forumVisitor = false;
let subscriptionRequired = false;
export const onForumHash = (): boolean => /^#\/forum(\/|$)/.test(globalThis.location?.hash || '');
export const isForumVisitor = (): boolean => forumVisitor;
export const setForumVisitor = (on: boolean): void => { forumVisitor = on; };
export const isMainProfile = (): boolean => !isServerMode() || auth.profile?.isMainProfile !== false;
export const isAdminProfile = (): boolean => auth.profile?.isAdminProfile === true;
export const parentalProfile = (): Profile | null => auth.profiles.find((p) => p.isMainProfile === true && !p.isKid) ?? null;
export const parentalLockActive = (): boolean => isKidProfile() && parentalProfile()?.hasPin === true;
export const parentalCodeMissing = (): boolean => !!parentalProfile() && parentalProfile()?.hasPin !== true && auth.profiles.some((p) => p.isKid);

let managerId: string | null = null;
export const grantManager = (id: string | null): void => { managerId = id; };
export const canManageProfiles = (): boolean =>
  !auth.locked && (auth.profiles.length === 0 || managerId !== null || (isServerMode() && !isKidProfile() && isMainProfile()));
const managerActor = (): string | undefined => {
  if (managerId) return managerId;
  if (isServerMode() && !isKidProfile() && auth.profile) return auth.profile.id;
  return undefined;
};
export const managingProfileId = (): string | null => managerActor() ?? null;

export const canAdmin = (): boolean => isServerMode() && auth.isOwner && !isKidProfile() && isAdminProfile();

function useLocal(status: AuthStatus): AuthStatus {
  setUserStore(new LocalUserStore());
  store = null;
  auth.community = false;
  setHiddenBackend(null);
  stopPresenceV2();
  auth.profile = null;
  auth.profiles = [];
  auth.status = status;
  emit();
  return status;
}

export const offlineWithoutSession = (): boolean => auth.status === 'offline' && getSession() === null;

export async function initAuth(opts: { anonymous?: boolean } = {}): Promise<AuthStatus> {
  authEvents.onUnauthorized = () => { void signOut(true); };
  authEvents.onSubscriptionRequired = () => { if (auth.status === 'ready') location.reload(); };
  clearLegacyLocalMode();
  if (opts.anonymous) return useLocal('local');
  if (!getBase()) saveSettings({ base: PUBLIC_BASE, mode: 'public' });
  void loadFlags();
  let lockedId: string | null;
  try {
    const me = await api.me(4000);
    const account = me.account;
    lockedId = me.lockedProfileId ?? null;
    auth.community = me.community === true || me.subscription?.enabled === true;
    subscriptionRequired = me.subscription?.required === true;
    auth.username = account.username;
    auth.accountId = account.id;
    auth.isOwner = !lockedId && (account.role ? account.role === 'owner' : !!(account.isAdmin || account.isOwner));
    claimLocalConfig(account.username, true);
    claimDownloads(account.username, true);
  } catch (err) {
    if (err instanceof UserApiError && err.status === 401) {
      if (getSession()) clearSession();
      return useLocal('needs-login');
    }
    if (err instanceof UserApiError && err.status === 404) return useLocal('local');
    return useLocal('offline');
  }
  return loadProfiles(lockedId);
}

async function readLockedProfile(): Promise<string | null> {
  try {
    const me = await api.me(4000);
    subscriptionRequired = me.subscription?.required === true;
    return me.lockedProfileId ?? null;
  } catch {
    return null;
  }
}

export async function loadProfiles(known?: string | null): Promise<AuthStatus> {
  try {
    const { profiles } = await api.listProfiles();
    auth.profiles = profiles.map(profileFromDto);
  } catch (err) {
    if (err instanceof UserApiError && err.status === 402) return useLocal('needs-subscription');
    return useLocal('offline');
  }
  const lockedId = known !== undefined ? known : await readLockedProfile();
  if (subscriptionRequired && !onForumHash()) {
    const profiles = auth.profiles;
    useLocal('needs-subscription');
    auth.profiles = profiles;
    auth.locked = lockedId !== null;
    emit();
    return auth.status;
  }
  auth.locked = lockedId !== null;
  if (lockedId !== null) {
    const locked = auth.profiles.find((p) => p.id === lockedId);
    if (!locked) {
      clearSession();
      auth.locked = false;
      return useLocal('needs-login');
    }
    await activate(locked);
    return auth.status;
  }
  const s = getSession();
  const saved = s?.profileId ? auth.profiles.find((p) => p.id === s.profileId) : undefined;
  if (saved && (!saved.hasPin || validProfileToken(saved.id))) {
    await activate(saved);
    return auth.status;
  }
  auth.status = 'needs-profile';
  emit();
  return auth.status;
}

async function activate(profile: Profile): Promise<void> {
  if (subscriptionRequired) {
    const profiles = auth.profiles;
    useLocal('needs-subscription');
    auth.profiles = profiles;
    auth.profile = profile;
    emit();
    return;
  }
  const next = new ServerUserStore(auth.profiles, profile);
  try {
    await next.hydrate();
    await migrateLocalLibrary(next, profile.id);
  } catch (err) {
    if (err instanceof UserApiError && err.status === 403) {
      dropProfileToken(profile.id);
      auth.status = 'needs-profile';
      emit();
      return;
    }
  }
  store = next;
  setUserStore(next);
  auth.profile = profile;
  auth.status = 'ready';
  setActiveProfile(profile.id);
  setHiddenBackend(apiHiddenBackend);
  await syncPrefsIn(profile.id);
  startPresenceV2(!!profile.isKid);
  managerId = null;
  if (profile.isKid) auth.profiles.forEach((p) => { if (p.id !== profile.id) dropProfileToken(p.id); });
  emit();
  emitDataEvent({ kind: 'profile' });
}

const MIGRATED_PREFIX = 'laststream.migrated.';

async function migrateLocalLibrary(target: ServerUserStore, profileId: string): Promise<void> {
  const flag = MIGRATED_PREFIX + auth.username;
  try {
    if (globalThis.localStorage?.getItem(flag)) return;
  } catch {
    return;
  }
  const local = new LocalUserStore().getLibrary();
  for (const e of local) {
    if (!target.inLibrary(`${e.type}:${e.id}`)) await target.addToLibraryNow(e, profileId);
  }
  try {
    globalThis.localStorage?.setItem(flag, '1');
  } catch {
  }
}

async function syncPrefsIn(profileId: string): Promise<void> {
  await loadServerHidden(profileId);
  try {
    const { settings } = await api.getSettings(profileId);
    if (Object.keys(settings).length) applyPrefs(settings);
    else {
      clearDubOnly();
      await api.putSettings(profileId, snapshotPrefs());
    }
    applyAccountFilters(profileId, settings);
  } catch {}
  try {
    const { config } = await api.getAccountConfig(profileId);
    const verdict = await reconcileConfig(config ? { [CONFIG_SETTING_KEY]: config } : {});
    if (verdict === 'push' && isMainProfile()) pushConfig(getConfig());
  } catch {}
  try {
    const { lists } = await api.getTvSources(profileId);
    const verdict = reconcileTvSources(lists);
    if (verdict === 'push' && isMainProfile()) pushTvSources();
    void refreshAll();
  } catch {}
}

setTvSourcesPusher((wire) => {
  if (!isServerMode() || !auth.profile || !isMainProfile()) return;
  api.putTvSources(auth.profile.id, wire).catch(() => undefined);
});

export function pushConfig(config: string): void {
  if (!isServerMode() || !auth.profile || !isMainProfile()) return;
  const value = configForAccount(config);
  if (!value) return;
  api.putAccountConfig(auth.profile.id, value).catch(() => undefined);
}

setFiltersPusher((profileId, settings) => {
  if (!isServerMode()) return false;
  return api.putSettings(profileId, settings).then(() => true, () => false);
});

let pushTimer: ReturnType<typeof setTimeout> | undefined;
export function pushPrefs(): void {
  if (!isServerMode() || !auth.profile) return;
  const id = auth.profile.id;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { api.putSettings(id, snapshotPrefs()).catch(() => undefined); }, 800);
}

export async function signIn(username: string, password: string): Promise<AuthStatus> {
  const res = await api.login(username, password);
  const name = username.trim().toLowerCase();
  setSession(res.token, res.expiresAt, name);
  auth.username = name;
  api.me(4000).then(({ account }) => { if (auth.username === name) auth.accountId = account.id; }).catch(() => undefined);
  claimLocalConfig(name);
  claimDownloads(name);
  return loadProfiles();
}

export async function signUp(username: string, password: string, bootstrapToken?: string, invite?: string, autoFriend?: boolean): Promise<AuthStatus> {
  await api.register(username, password, bootstrapToken || undefined, invite || undefined, autoFriend);
  return signIn(username, password);
}

export async function signInWithDevice(s: { token: string; expiresAt: string }): Promise<AuthStatus> {
  setSession(s.token, s.expiresAt, '');
  return initAuth();
}

export async function adoptSession(s: { token: string; expiresAt: string; profileId: string }): Promise<AuthStatus> {
  setSession(s.token, s.expiresAt, '');
  let username = '';
  let accountId = '';
  let lockedId = s.profileId;
  try {
    const me = await api.me(4000);
    username = me.account.username;
    accountId = me.account.id;
    lockedId = me.lockedProfileId ?? s.profileId;
    auth.community = me.community === true || me.subscription?.enabled === true;
    subscriptionRequired = me.subscription?.required === true;
  } catch {
  }
  try {
    setSession(s.token, s.expiresAt, username);
    auth.username = username;
    auth.accountId = accountId;
    auth.isOwner = false;
    claimLocalConfig(username);
    claimDownloads(username);
    const status = await loadProfiles(lockedId);
    if (status !== 'ready') throw new Error(tr('adoptSession : session non ouverte ({status})', { status }));
    return status;
  } catch (err) {
    clearSession();
    throw err;
  }
}

function serverKey(base: string): string {
  if (isOfficialBase(base)) return 'laststream';
  try {
    const u = new URL(base);
    return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ? 'local' : u.origin;
  } catch {
    return base;
  }
}

function claimDownloads(username: string, adoptUnowned = false): void {
  if (!claimDownloadsOwner(username ? `${serverKey(getBase())}|${username}` : '', adoptUnowned)) return;
  void import('../downloads/service').then((m) => m.purgeForOwnerChange()).catch(() => undefined);
}

export async function signOut(silent = false): Promise<void> {
  if (!silent) {
    markPurgePending();
    setDownloadsOwner(null);
  }
  if (!silent) await api.logout().catch(() => undefined);
  clearSession();
  clearElevation();
  clearLocalAccountData();
  dropSyncedLists();
  if (!silent) void import('../downloads/service').then((m) => m.purgeAll()).catch(() => undefined);
  managerId = null;
  subscriptionRequired = false;
  auth.isOwner = false;
  auth.locked = false;
  auth.username = '';
  auth.accountId = '';
  useLocal('needs-login');
}

export async function chooseProfile(id: string): Promise<void> {
  const p = auth.profiles.find((x) => x.id === id);
  if (!p) throw new UserApiError(404, 'profile_not_found');
  if (p.hasPin && !validProfileToken(id)) throw new UserApiError(403, 'pin_required');
  await activate(p);
}

export async function unlock(id: string, pin: string): Promise<void> {
  const t = await api.unlockProfile(id, pin);
  saveProfileToken(id, t);
}

export const hasValidToken = (id: string): boolean => validProfileToken(id) !== undefined;

const OWN_APPEARANCE_KEYS: ReadonlySet<string> = new Set(['avatar', 'avatarColor']);

export async function saveProfile(id: string | null, input: Partial<ProfileInput>): Promise<ProfileDto> {
  const keys = Object.keys(input);
  const ownAppearance = id !== null && id === auth.profile?.id && keys.length > 0 && keys.every((k) => OWN_APPEARANCE_KEYS.has(k));
  const actor = ownAppearance ? id : managerActor();
  const dto = id
    ? await api.updateProfile(id, input, actor)
    : await api.createProfile(input as ProfileInput, actor);
  const { profiles } = await api.listProfiles();
  auth.profiles = profiles.map(profileFromDto);
  if (auth.profile) auth.profile = auth.profiles.find((p) => p.id === auth.profile!.id) ?? auth.profile;
  emit();
  return dto;
}

export async function removeProfile(id: string): Promise<void> {
  await api.deleteProfile(id, managerActor());
  dropProfileToken(id);
  const { profiles } = await api.listProfiles();
  auth.profiles = profiles.map(profileFromDto);
  emit();
}

export const adultsWithPin = (): Profile[] => { const m = parentalProfile(); return m && m.hasPin ? [m] : []; };

let remoteInflight: Promise<void> | null = null;

export function refreshRemote(): Promise<void> {
  if (!store || !isServerMode()) return Promise.resolve();
  remoteInflight ??= store.refresh().then(() => undefined).finally(() => { remoteInflight = null; });
  return remoteInflight;
}

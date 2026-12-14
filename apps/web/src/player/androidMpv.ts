import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { recordInfoCapabilities, recordPlayerCapabilities, type ShellTransport } from './shell';

/* Lecteur unifié (LAST-1755) : mpv dans l'application Android, piloté par la page comme la coque Windows.
 *
 * Le plugin natif `LaststreamMpv` (gen/android/…/mpv) parle le même protocole que la coque PC : la page lui envoie
 * `[méthode, paramètre]` (mpv-observe-prop, mpv-set-prop, mpv-command, mpv-frame, win-set-visibility, win-set-pip) et reçoit les
 * mêmes signaux (mpv-prop-change, mpv-event-ended, mpv-event-video-ready, mpv-frame, win-visibility-changed, win-pip-changed).
 * La vidéo est dessinée sous la page, rendue transparente : toute l'interface du lecteur web (IA, karaoké, chapitres, musique…)
 * s'affiche donc aussi sur Android, avec un seul code. Un APK sans ce plugin garde l'ancien lecteur natif (libVLC). */

export interface AndroidDevice {
  /** Volume du système, 0 à 1. */
  volume: number;
  /** Luminosité de la fenêtre, 0 à 1 ; -1 : réglage du système. */
  brightness: number;
  fullscreen: boolean;
}

interface LaststreamMpvPlugin {
  isAvailable(): Promise<{ available: boolean }>;
  connect(): Promise<{ info: Record<string, string> }>;
  send(options: { message: string }): Promise<void>;
  getDevice(): Promise<AndroidDevice>;
  setDevice(options: { volume?: number; brightness?: number }): Promise<Partial<AndroidDevice>>;
  addListener(event: 'signal', fn: (d: { event: string; payload: unknown }) => void): Promise<PluginListenerHandle>;
}

const LaststreamMpv = registerPlugin<LaststreamMpvPlugin>('LaststreamMpv');

/** APK qui embarque mpv (plugin annoncé par le pont) ; faux dans le navigateur, la coque Windows et un APK ancien. */
function hasAndroidMpv(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LaststreamMpv');
  } catch {
    return false;
  }
}

/** Charge reçue du plugin : un objet, ou du JSON (selon le pont). */
export function decodePayload(payload: unknown): unknown {
  if (typeof payload !== 'string') return payload;
  const s = payload.trim();
  if (!s.startsWith('{') && !s.startsWith('[')) return payload;
  try { return JSON.parse(s); } catch { return payload; }
}

/** Transport au format de la coque Windows, à partir d'un plugin (injecté pour les tests). */
export async function createAndroidTransport(plugin: LaststreamMpvPlugin = LaststreamMpv): Promise<ShellTransport | null> {
  const listeners = new Map<string, Array<(a: unknown) => void>>();
  const emit = (event: string, payload: unknown): void => {
    (listeners.get(event) ?? []).forEach((fn) => { try { fn(payload); } catch { /* un écouteur ne casse pas les autres */ } });
  };
  // `player-capabilities` : images de mpv (« Qui est à l'écran ? », floutage, chapitres) ; libVLC n'est jamais annoncé ici.
  listeners.set('player-capabilities', [recordPlayerCapabilities]);
  // Écouteur posé avant `connect` : `player-capabilities` part juste après la poignée de main.
  await plugin.addListener('signal', (d) => { if (d && typeof d.event === 'string') emit(d.event, decodePayload(d.payload)); });
  const { info } = await plugin.connect();
  recordInfoCapabilities(info);
  return {
    kind: 'android',
    info: info ?? {},
    send: (event, args) => { plugin.send({ message: JSON.stringify(args === undefined ? [event] : [event, args]) }).catch(() => undefined); },
    on: (event, fn) => { listeners.set(event, [...(listeners.get(event) ?? []), fn]); },
  };
}

let connecting: Promise<ShellTransport | null> | null = null;

/** Se connecte au mpv de l'application Android ; null hors Android, avec un APK ancien ou si libmpv ne se charge pas (repli : libVLC). */
export function connectAndroidMpv(): Promise<ShellTransport | null> {
  if (!hasAndroidMpv()) return Promise.resolve(null);
  if (!connecting) {
    connecting = createAndroidTransport().catch(() => null);
    // Un échec n'est pas définitif (libmpv chargée plus tard, page rechargée) : la prochaine lecture réessaie.
    void connecting.then((t) => { if (!t) connecting = null; });
  }
  return connecting;
}

/** Volume du système et luminosité (gestes du lecteur tactile) ; null sans le plugin. */
export function androidDevice(): Promise<AndroidDevice | null> {
  if (!hasAndroidMpv()) return Promise.resolve(null);
  return LaststreamMpv.getDevice().catch(() => null);
}

/** Règle le volume du système et/ou la luminosité (0 à 1) ; renvoie les valeurs appliquées. */
export function setAndroidDevice(v: { volume?: number; brightness?: number }): Promise<Partial<AndroidDevice> | null> {
  if (!hasAndroidMpv()) return Promise.resolve(null);
  return LaststreamMpv.setDevice(v).catch(() => null);
}

const ISO3: Record<string, string[]> = {
  fr: ['fr', 'fra', 'fre'], en: ['en', 'eng'], es: ['es', 'spa'], de: ['de', 'deu', 'ger'],
  it: ['it', 'ita'], pt: ['pt', 'por'], nl: ['nl', 'nld', 'dut'], pl: ['pl', 'pol'],
  ja: ['ja', 'jpn'], ko: ['ko', 'kor'], ru: ['ru', 'rus'], zh: ['zh', 'zho', 'chi'],
};

/** Liste `alang`/`slang` mpv (« fr,fra,fre ») à partir des codes langue préférés, envoyée avant `loadfile` sur Android. */
export function mpvLangPref(codes: readonly string[]): string {
  const out: string[] = [];
  for (const raw of codes) {
    const c = raw.trim().toLowerCase().slice(0, 2);
    if (!c || c === 'or' || c === 'mu') continue;
    for (const tag of ISO3[c] ?? [c]) if (!out.includes(tag)) out.push(tag);
  }
  return out.join(',');
}

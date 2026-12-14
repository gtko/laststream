/* Lanceur de lecture du salon (watch party), posé par player/sessionLoader.ts et lu par le pont (party/bridge.ts).
 * Module minuscule à part : le chargeur du lecteur, présent dès le démarrage, n'a plus à importer tout le pont du salon
 * (client WebSocket, relais pair à pair…), chargé seulement quand un salon sert. */
import type { LaunchFn } from './bridge';

export const launchSlot: { fn: LaunchFn | null } = { fn: null };

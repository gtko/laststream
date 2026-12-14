/* Mode économie (petits appareils) : posé tôt sur <html> en `data-lite`, il allège ce qui coûte le plus sur une box TV, un vieux
 * téléphone ou une connexion lente :
 *  - images TMDB une taille en dessous (constants.ts IMG) : moins de données, moins de mémoire de décodage ;
 *  - plus de flou d'arrière-plan (backdrop-filter) ni de reflets animés (styles.css) ;
 *  - plus d'animations riches (motion.ts motionOn) ni de bandes-annonces en fond (constants.ts ambientOn) ;
 * « Automatique » (par défaut) : actif si l'appareil a peu de mémoire ou de cœurs, ou si le réseau est lent ou en économie de
 * données. Forçable : localStorage `laststream.perf` = `lite` | `full` | `auto`, ou `?lite=1` / `?lite=0` dans l'adresse. */

export type PerfMode = 'auto' | 'lite' | 'full';
const KEY = 'laststream.perf';
const MODES: readonly PerfMode[] = ['auto', 'lite', 'full'];

type Conn = { saveData?: boolean; effectiveType?: string; addEventListener?: (t: 'change', fn: () => void) => void };
export type DeviceHints = { deviceMemory?: number; hardwareConcurrency?: number; connection?: Conn };

const known = (n: number | undefined): n is number => typeof n === 'number' && n > 0;
const slowNet = (c: Conn | undefined) => !!c && (!!c.saveData || /^(slow-2g|2g|3g)$/.test(c.effectiveType || ''));
/** Peu de mémoire ou de cœurs : ≤ 2 Go, ≤ 2 cœurs, ou ≤ 4 Go avec ≤ 4 cœurs. Valeurs inconnues : appareil supposé correct. */
function weakHardware(mem: number | undefined, cores: number | undefined): boolean {
  if (known(mem) && mem <= 2) return true;
  if (known(cores) && cores <= 2) return true;
  return known(mem) && mem <= 4 && known(cores) && cores <= 4;
}

/** Appareil ou réseau modeste : matériel faible, économie de données, 2G ou 3G. */
export function deviceIsModest(nav: DeviceHints = navigator as unknown as DeviceHints): boolean {
  return slowNet(nav.connection) || weakHardware(nav.deviceMemory, nav.hardwareConcurrency);
}

export function perfMode(): PerfMode {
  try {
    const q = new URLSearchParams(location.search).get('lite');
    if (q === '1') return 'lite';
    if (q === '0') return 'full';
    const v = localStorage.getItem(KEY) as PerfMode | null;
    if (v && MODES.includes(v)) return v;
  } catch (_) { /* stockage indisponible */ }
  return 'auto';
}

/** Mode résolu : vrai si l'interface doit s'alléger. */
export function liteWanted(mode: PerfMode = perfMode(), nav?: DeviceHints): boolean {
  return mode === 'lite' || (mode === 'auto' && deviceIsModest(nav));
}

/** Vrai si le mode économie est actif (lu sur <html>, posé par applyPerfMode). */
export const isLite = (): boolean => !!document.documentElement.dataset.lite;

export function applyPerfMode(): void {
  const root = document.documentElement;
  if (liteWanted()) root.dataset.lite = '1'; else delete root.dataset.lite;
}

export function setPerfMode(mode: PerfMode): void {
  try { if (mode === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, mode); } catch (_) { /* stockage indisponible */ }
  applyPerfMode();
}

/** Tailles TMDB d'une image, de la plus légère à la plus lourde, par famille (affiches/fonds w…, visages h…). */
const STEP_DOWN: Record<string, string> = { original: 'w1280', w1280: 'w780', w780: 'w500', w500: 'w342' };
/** Au-delà de cette largeur réelle d'écran seulement, l'original (souvent 3840 px, 1 à 3 Mo) vaut son poids. */
const ORIGINAL_MIN_PX = 2560;

/**
 * Taille TMDB réellement demandée : l'original seulement sur un très grand écran (sinon w1280, 5 à 10 fois plus léger), et une
 * taille en dessous en mode économie.
 */
export function imgSize(size: string, lite = isLite(), screenPx = (globalThis.screen?.width || 0) * (globalThis.devicePixelRatio || 1)): string {
  let s = size === 'original' && screenPx <= ORIGINAL_MIN_PX ? 'w1280' : size;
  if (lite) s = STEP_DOWN[s] ?? s;
  return s;
}

// Posé dès le chargement du module (avant le premier rendu), puis suivi si le réseau change (Wi-Fi ↔ 3G) en mode automatique.
applyPerfMode();
try {
  (navigator as unknown as DeviceHints).connection?.addEventListener?.('change', () => { if (perfMode() === 'auto') applyPerfMode(); });
} catch (_) { /* API absente */ }

/* Point d'entrée léger du lecteur pour l'interface : le lecteur (session.ts et tout ce qu'il tire, dont mediabunny)
 * est chargé par `import()` au premier appel, pas au démarrage de l'application (LAST-129). */
import { toast } from '../ui/dom';
import { launchSlot } from '../party/launchSlot';
import { t } from '../i18n';

type SessionModule = typeof import('./session');
type Launch = 'playBest' | 'playSource';

let mod: SessionModule | null = null;
let pending: Promise<SessionModule> | null = null;
/** Incrémenté à chaque fermeture demandée avant l'arrivée du module : une lecture lancée avant ne démarre plus. */
let generation = 0;

/** Charge le lecteur (une seule fois) et rend son module ; un échec est signalé et un nouvel essai reste possible. */
function loadSession(): Promise<SessionModule> {
  if (!pending) {
    pending = import('./session').then((m) => {
      if (!m) { pending = null; return m; } // import détourné (preventDefault de Vite) : rien à mémoriser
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

/** Vrai si un lecteur est ouvert ; faux tant que le module n'est pas chargé (aucune lecture n'a pu démarrer). */
export const isPlayerOpen = () => !!mod && mod.isPlayerOpen();

/** Module du lecteur s'il est chargé (téléphone télécommande : état et commandes de lecture), sinon null. */
export const loadedPlayer = () => mod;

/** Lecteur affiché en grand (pas en miniature) ; faux tant que le module n'est pas chargé. */
export const isPlayerFull = () => !!mod && mod.isPlayerFull();

/** Retour du téléphone pendant la lecture : la lecture se réduit en miniature, ou le lecteur se ferme (voir sessionUi.ts). */
export function leavePlayer() {
  if (mod) mod.leavePlayer();
}

/** Bouton Retour d'Android : referme d'abord le panneau ou les commandes du lecteur (mode TV), puis le lecteur. */
export function playerBack() {
  if (mod) mod.playerBack({ system: true });
}

/** Ferme le lecteur (appelé aussi par le retour du navigateur) ; une lecture en cours de chargement du module est annulée (rien ne démarre à l'arrivée du module). */
export function closePlayer() {
  if (mod) mod.closePlayer();
  else generation++;
}

/** Charge le lecteur puis lance `name`, sauf si le lecteur a été fermé pendant le chargement. Tant que le module n'est pas là,
 * le retour du navigateur (popstate) n'a pas d'écouteur de lecteur : il annule la lecture en attente. */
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
  // playBest et playSource rendent toutes deux Promise<void> ; seuls leurs paramètres diffèrent.
  const fn = m[name] as (...a: Parameters<SessionModule[K]>) => Promise<void>;
  return fn(...args);
}

export const playBest = (...args: Parameters<SessionModule['playBest']>) => launch('playBest', args);

/**
 * Lancement anticipé (player/prelaunch.ts) sur une vraie intention de lecture : charge le lecteur en avance et prépare sources,
 * choix et lien de `req`. Silencieux : ni message ni rejet si le lecteur ne se charge pas (le clic réessaiera).
 */
export function prelaunch(...args: Parameters<SessionModule['prelaunch']>): void {
  const run = (m: SessionModule | null) => { if (m) void m.prelaunch(...args); };
  if (mod) { run(mod); return; }
  import('./session').then(run).catch(() => undefined);
}
export const playSource = (...args: Parameters<SessionModule['playSource']>) => launch('playSource', args);

// Salon (watch party) : le pont lance les épisodes demandés par l'hôte avec la source la plus proche de son empreinte.
// Posé au chargement de ce module, et non à celui du lecteur : « Rejoindre » fonctionne avant la première lecture.
// Un lancement annulé pendant le chargement du lecteur quitte le salon, sauf si un autre salon a été rejoint entre-temps.
launchSlot.fn = async (request, o) => {
  const g = generation;
  // Pont du salon déjà chargé ici : c'est lui qui appelle ce lanceur.
  const { partyBridge } = await import('../party/bridge');
  const c = partyBridge.client;
  const r = await playBest(request, null, { resume: o.resume, force: true, prefer: o.prefer, partyLang: o.partyLang, partyFingerprint: o.partyFingerprint, hostLabel: o.hostLabel, chosen: o.chosen, chosenLoaded: o.chosenLoaded });
  if (g !== generation && partyBridge.client === c) partyBridge.leave();
  return r;
};

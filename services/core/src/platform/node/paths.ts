import { realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Racine du projet (src/platform/node ou dist/platform/node : trois niveaux au-dessus). Dans le bundle mono-fichier,
 * import.meta.url est simulé à <dossier du bundle>/bundle/entry/node/ : la racine est alors le dossier du bundle.
 */
export function projectRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
}

/**
 * Vrai si le module d'URL `moduleUrl` est le script lancé par Node (process.argv[1]), liens symboliques résolus. Faux
 * quand il est seulement importé (tests, bundle) ou que le chemin est illisible.
 */
export function isEntryModule(moduleUrl: string, entry: string | undefined = process.argv[1]): boolean {
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

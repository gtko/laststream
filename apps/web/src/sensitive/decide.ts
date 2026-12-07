/*
 * Quand flouter (LAST-1736) : le flou tombe dès la première image signalée (mieux vaut flouter un peu trop que montrer), puis
 * reste tant que les images sont signalées et encore `HOLD_MS` après la dernière : une scène ne clignote pas quand une image
 * isolée passe sous le seuil. Un saut dans la vidéo repart de zéro : l'image d'avant ne dit rien de la nouvelle.
 */
import type { SensitiveCategory } from '../data/sensitivePrefs';

export const HOLD_MS = 2000;

export interface Decision {
  /** Image à masquer maintenant. */
  hidden: boolean;
  /** Catégories qui ont déclenché le masquage en cours (pour l'étiquette). */
  reasons: SensitiveCategory[];
}

export class SceneGate {
  private until = 0;
  private reasons: SensitiveCategory[] = [];

  /** Résultat d'une image analysée à l'instant `now` (ms). */
  push(hits: SensitiveCategory[], now: number): Decision {
    if (hits.length) {
      this.until = now + HOLD_MS;
      this.reasons = [...new Set([...(this.isHidden(now - 1) ? this.reasons : []), ...hits])];
    }
    return this.state(now);
  }

  state(now: number): Decision {
    const hidden = this.isHidden(now);
    if (!hidden) this.reasons = [];
    return { hidden, reasons: hidden ? this.reasons : [] };
  }

  reset(): void {
    this.until = 0;
    this.reasons = [];
  }

  private isHidden(now: number): boolean {
    return now < this.until;
  }
}

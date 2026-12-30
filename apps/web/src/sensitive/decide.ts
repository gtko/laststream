import type { SensitiveCategory } from '../data/sensitivePrefs';

export const HOLD_MS = 2000;

export interface Decision {
  hidden: boolean;
  reasons: SensitiveCategory[];
}

export class SceneGate {
  private until = 0;
  private reasons: SensitiveCategory[] = [];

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

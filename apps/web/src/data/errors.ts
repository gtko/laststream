export type LastAddonErrorKind = 'not_configured' | 'invalid_base' | 'network' | 'http' | 'invalid_response';

export class LastAddonError extends Error {
  readonly kind: LastAddonErrorKind;
  readonly status?: number;
  readonly code?: string;
  readonly issues?: string[];

  constructor(kind: LastAddonErrorKind, message: string, extra: { status?: number; code?: string; issues?: string[] } = {}) {
    super(message);
    this.name = 'LastAddonError';
    this.kind = kind;
    this.status = extra.status;
    this.code = extra.code;
    this.issues = extra.issues;
  }
}

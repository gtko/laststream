export type UnhandledErrorReporter = (error: unknown) => void;

let reporter: UnhandledErrorReporter | undefined;

export function setUnhandledErrorReporter(next: UnhandledErrorReporter | undefined): void {
  reporter = next;
}

export function reportUnhandledError(error: unknown): void {
  if (reporter === undefined) return;
  try {
    reporter(error);
  } catch {
  }
}

export type WarningReporter = (message: string, context: Record<string, unknown>) => void;

let warningReporter: WarningReporter | undefined;

export function setWarningReporter(next: WarningReporter | undefined): void {
  warningReporter = next;
}

export function reportWarning(message: string, context: Record<string, unknown>): void {
  if (warningReporter === undefined) return;
  try {
    warningReporter(message, context);
  } catch {
  }
}

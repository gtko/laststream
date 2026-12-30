type ShellWindow = { initShellComm?: unknown };

export function installShellCompat(win: ShellWindow): void {
  if (typeof win.initShellComm !== 'function') win.initShellComm = () => undefined;
}

installShellCompat(globalThis as unknown as ShellWindow);

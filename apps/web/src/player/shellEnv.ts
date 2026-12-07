interface WebviewLike {
  postMessage(message: string): void;
  addEventListener(type: 'message', fn: (ev: { data: unknown }) => void): void;
  removeEventListener?(type: 'message', fn: (ev: { data: unknown }) => void): void;
}

export interface ShellWindow {
  chrome?: { webview?: WebviewLike };
  qt?: { webChannelTransport?: { onmessage?: (ev: unknown) => void } };
  QWebChannel?: new (transport: unknown, cb: (channel: { objects: Record<string, unknown> }) => void) => unknown;
}

const asShellWindow = (): ShellWindow => window as unknown as ShellWindow;

/** WebView2 (laststream-shell-ng) ou Qt WebChannel (laststream-shell). */
export function isShellEnvironment(win: ShellWindow = asShellWindow()): boolean {
  return typeof win.chrome?.webview?.postMessage === 'function' || (typeof win.qt !== 'undefined' && !!win.qt?.webChannelTransport);
}

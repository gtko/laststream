import { adminErr } from './common';

const tokens = new Map<string, number>();
interface LoadCtx { S: Record<string, { status: string; value: unknown; error: string } | undefined>; isCurrent(): boolean; paint(): void }

export async function loadInto(ctx: LoadCtx, key: string, fn: () => unknown, quiet = false) {
  const token = (tokens.get(key) || 0) + 1;
  tokens.set(key, token);
  const current = ctx.S[key];
  if (!quiet || !current || current.status !== 'ready') {
    ctx.S[key] = { status: 'loading', value: null, error: '' };
    if (ctx.isCurrent()) ctx.paint();
  }
  try {
    const value = await fn();
    if (token !== tokens.get(key)) return;
    ctx.S[key] = { status: 'ready', value, error: '' };
  } catch (err) {
    if (token !== tokens.get(key)) return;
    ctx.S[key] = { status: 'error', value: null, error: adminErr(err) };
  }
  if (ctx.isCurrent()) ctx.paint();
}

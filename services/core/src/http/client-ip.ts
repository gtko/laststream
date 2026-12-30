import type { Ctx } from './app-env.js';

function socketAddress(c: Ctx): string | undefined {
  return c.env?.incoming?.socket?.remoteAddress ?? c.env?.clientIp;
}

export function clientAddress(c: Ctx, trustedHops: number): string | undefined {
  const socket = socketAddress(c);
  if (trustedHops <= 0) return socket;
  const forwarded = (c.req.header('x-forwarded-for') ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .reverse();
  const chain = socket === undefined ? forwarded : [socket, ...forwarded];
  const index = socket === undefined ? trustedHops - 1 : trustedHops;
  return chain[Math.min(index, chain.length - 1)];
}

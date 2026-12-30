declare module 'cloudflare:test' {
  import type { DurableObjectState, DurableObjectStub } from '@cloudflare/workers-types';

  export function runInDurableObject<O, R>(
    stub: DurableObjectStub,
    callback: (instance: O, state: DurableObjectState) => R | Promise<R>,
  ): Promise<R>;
}

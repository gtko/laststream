import { createNodeUserBackend } from '../src/platform/node/user-backend.js';
import type { UserBackend } from '../src/user/repo.js';

export function newBackend(): UserBackend {
  return createNodeUserBackend({ path: ':memory:' });
}

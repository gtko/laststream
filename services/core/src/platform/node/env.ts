import type { RuntimeEnv } from '../types.js';

export const nodeRuntimeEnv: RuntimeEnv = {
  get: (name) => process.env[name],
  all: () => process.env,
  set: (name, value) => {
    process.env[name] = value;
  },
};

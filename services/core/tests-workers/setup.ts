import { env } from 'cloudflare:workers';
import { setPlatform } from '../src/platform/index.js';
import { nodeRuntimeEnv } from '../src/platform/node/env.js';
import { createWorkersPlatform, type WorkerEnv } from '../src/platform/workers/index.js';

setPlatform({ ...createWorkersPlatform(env as unknown as WorkerEnv), env: nodeRuntimeEnv });

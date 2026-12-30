import type { App } from '../http/app-env.js';
import { sendJson } from '../http/respond.js';
import { ConfigDecodeError, decodeConfig } from '../config/codec.js';
import { type Config, ConfigValidationError, parseConfig } from '../config/schema.js';
import type { AppDeps } from '../deps.js';
import { serviceProbes, type ServiceField, type ServiceProbe } from '../lt/checks.js';
import { createLtContext, LtError } from '../lt/context.js';
import { isRecord, maskSecrets, SourceError, type SourceTestResult } from '../sources/http.js';
import { testUpstream, type UpstreamManifestInfo } from '../sources/upstream.js';

type SourceCheckType = Config['sources'][number]['type'];

interface ServiceCheck {
  name: string;
  type: ServiceField;
  ok: boolean;
  error?: string;
  note?: string;
}

interface SourceCheck {
  name: string;
  type: SourceCheckType;
  ok: boolean;
  error?: string;
  manifest?: UpstreamManifestInfo;
  enabled?: boolean;
}

const DISABLED_LABEL = 'désactivée';
const RETIRED_LABEL = 'source retirée, non interrogée';

type SourceConfig = Config['sources'][number];

const UNEXPECTED_ERROR = 'erreur inattendue';

export function scrubSecrets(message: string, secrets: readonly string[]): string {
  return maskSecrets(message, secrets);
}

function secretsOf(config: Config): string[] {
  const secrets = config.sources.flatMap((source) =>
    source.type === 'upstream' ? [] : [source.apiKey],
  );
  if (config.debrid !== undefined) secrets.push(config.debrid.apiKey);
  const { openrouterModel: _model, ...keys } = config.services;
  secrets.push(...Object.values(keys).filter((value): value is string => typeof value === 'string'));
  return secrets;
}

async function probeService(probe: ServiceProbe, secrets: readonly string[]): Promise<ServiceCheck> {
  try {
    const note = await probe.probe();
    const check: ServiceCheck = { name: probe.name, type: probe.type, ok: true };
    if (note !== undefined) check.note = note;
    return check;
  } catch (err) {
    const message = err instanceof LtError || err instanceof SourceError ? err.message : UNEXPECTED_ERROR;
    return { name: probe.name, type: probe.type, ok: false, error: scrubSecrets(message, secrets) };
  }
}

async function settle(
  name: string,
  type: SourceCheckType,
  run: () => Promise<SourceTestResult & { manifest?: UpstreamManifestInfo }>,
  secrets: readonly string[],
): Promise<SourceCheck> {
  let result: SourceTestResult & { manifest?: UpstreamManifestInfo };
  try {
    result = await run();
  } catch {
    result = { ok: false, error: UNEXPECTED_ERROR };
  }
  const check: SourceCheck = { name, type, ok: result.ok };
  if (!result.ok) check.error = scrubSecrets(result.error ?? UNEXPECTED_ERROR, secrets);
  if (result.ok && result.manifest !== undefined) check.manifest = result.manifest;
  return check;
}

function checkSource(source: SourceConfig, fetchOpts: { fetch?: typeof fetch }, secrets: readonly string[]): Promise<SourceCheck> {
  if (source.enabled === false) {
    return Promise.resolve({ name: source.name, type: source.type, enabled: false, ok: false, error: DISABLED_LABEL });
  }
  if (source.type !== 'upstream') {
    return Promise.resolve({ name: source.name, type: source.type, ok: false, error: RETIRED_LABEL });
  }
  return settle(source.name, 'upstream', () => testUpstream(source, fetchOpts), secrets);
}

type Parsed = { config: Config } | { issues: readonly string[] };

function configOfBody(input: unknown, deps: AppDeps): Config {
  if (!isRecord(input) || !('config' in input)) return parseConfig(input);
  const { config } = input;
  if (typeof config === 'string') return decodeConfig(config, deps.secret, { allowPlain: deps.allowPlain });
  if (isRecord(config)) return parseConfig(config);
  throw new ConfigValidationError(['config: chaîne encodée ou objet attendu']);
}

function parseBody(input: unknown, deps: AppDeps): Parsed {
  try {
    return { config: configOfBody(input, deps) };
  } catch (err) {
    if (err instanceof ConfigValidationError) return { issues: err.issues };
    if (err instanceof ConfigDecodeError) return { issues: [`config: ${err.message}`] };
    throw err;
  }
}

export function registerTestRoutes(app: App, deps: AppDeps): void {
  app.post('/config/test', async (c) => {
    const parsed = parseBody(c.get('body'), deps);
    if ('issues' in parsed) {
      return sendJson(c, { error: 'invalid_config', issues: parsed.issues }, 400);
    }
    const { config } = parsed;
    const secrets = secretsOf(config);
    const fetchOpts = { fetch: deps.fetch };

    const sources = await Promise.all(config.sources.map((source) => checkSource(source, fetchOpts, secrets)));
    const ltContext = createLtContext(deps);
    const services = await Promise.all(serviceProbes(ltContext, config).map((probe) => probeService(probe, secrets)));
    c.header('Cache-Control', 'no-store');
    return sendJson(c, { sources, services });
  });
}

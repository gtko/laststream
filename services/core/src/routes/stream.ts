import type { App, Ctx } from '../http/app-env.js';
import { sendJson, queryParams } from '../http/respond.js';
import { ConfigDecodeError, decodeConfig } from '../config/codec.js';
import { serverServicesEnv, withServerServices } from '../config/server-services.js';
import { type Config, ConfigValidationError } from '../config/schema.js';
import type { AppDeps } from '../deps.js';
import { isEdgeRequest } from '../config/edge-middleware.js';
import { platform, type UserBackend } from '../platform/index.js';
import { configuredProbeHosts, configuredPublicUrl, isPublicMode, isTrustProxy } from '../config/runtime-env.js';
import { getStreams, getStreamsStatus, type PipelineContext } from '../pipeline.js';
import type { DeviceFetchEntry } from '../sources/device-fetch.js';
import { warmUpstreamManifest } from '../sources/upstream.js';
import { issuedUrls } from '../play/issued.js';
import { defaultPlayState } from '../play/state.js';
import type { ContentRef, StremioStream } from '../types.js';
import { libreStreams, libresOfDeps } from '../lt/libres.js';

const MOVIE_ID = /^tt\d{1,12}$/;
const SERIES_ID = /^(tt\d{1,12}):(\d{1,4}):(\d{1,4})$/;
const CACHE_CONTROL = 'max-age=60';
const PARTIAL_CACHE_CONTROL = 'no-store';
const HOST_PATTERN = /^(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/;

function parseContentRef(type: string, id: string): ContentRef | undefined {
  if (type === 'movie') {
    return MOVIE_ID.test(id) ? { type: 'movie', id, imdbId: id } : undefined;
  }
  if (type === 'series') {
    const match = SERIES_ID.exec(id);
    if (!match) return undefined;
    const [, imdbId = '', season = '', episode = ''] = match;
    return { type: 'series', id, imdbId, season: Number(season), episode: Number(episode) };
  }
  return undefined;
}

const ALT_ID = /^(?:mal|kitsu):[1-9]\d{0,8}:[1-9]\d{0,3}$/;
const ALT_IDS_MAX = 2;

function withAltIds(ref: ContentRef, alt: string | string[] | undefined): ContentRef {
  if (ref.type !== 'series' || typeof alt !== 'string') return ref;
  const ids = [...new Set(alt.split(',').filter((id) => ALT_ID.test(id)))].slice(0, ALT_IDS_MAX);
  return ids.length === 0 ? ref : { ...ref, altIds: ids };
}

export interface RequestLike {
  url: string;
  header(name: string): string | undefined;
}

function firstToken(value: string | undefined): string | undefined {
  return value?.split(',')[0]?.trim() || undefined;
}

export function publicBaseUrl(req: RequestLike, edge = false): string {
  const configured = configuredPublicUrl();
  if (configured !== undefined) return configured;
  if (isPublicMode()) {
    throw new Error('LASTADDON_PUBLIC=1 exige LASTADDON_PUBLIC_URL');
  }

  const trustProxy = isTrustProxy() || edge;
  const forwardedProto = trustProxy ? firstToken(req.header('x-forwarded-proto'))?.toLowerCase() : undefined;
  const scheme = forwardedProto === 'http' || forwardedProto === 'https' ? forwardedProto : new URL(req.url).protocol.slice(0, -1);
  const hostCandidates = [trustProxy ? firstToken(req.header('x-forwarded-host')) : undefined, req.header('host')];
  const host = hostCandidates.find(
    (candidate): candidate is string => candidate !== undefined && HOST_PATTERN.test(candidate),
  );
  return `${scheme}://${host ?? 'localhost'}`;
}

const noticeOf = (config: Config): { debrid: 'client'; onlyCached: boolean } => ({ debrid: 'client', onlyCached: config.onlyCached });

const deviceOf = (c: Ctx, result: { deviceFetch?: DeviceFetchEntry[] }): { deviceFetch?: DeviceFetchEntry[] } => {
  if (result.deviceFetch === undefined || result.deviceFetch.length === 0) return {};
  c.header('Cache-Control', PARTIAL_CACHE_CONTROL);
  return { deviceFetch: result.deviceFetch };
};

const notYetDigitalOf = (result: { notYetDigital?: boolean; digitalDate?: string }): { notYetDigital?: true; digitalDate?: string } => {
  if (result.notYetDigital !== true) return {};
  return result.digitalDate === undefined ? { notYetDigital: true } : { notYetDigital: true, digitalDate: result.digitalDate };
};

export function registerStreamRoutes(app: App, deps: AppDeps, backend: UserBackend): void {
  const configOf = async (c: Ctx): Promise<Config | Response> => {
    try {
      const decoded = decodeConfig(c.req.param('config') as string, deps.secret, { allowPlain: deps.allowPlain });
      return await withServerServices(decoded, serverServicesEnv(deps.secret, backend.users()));
    } catch (err) {
      if (err instanceof ConfigDecodeError || err instanceof ConfigValidationError) {
        return sendJson(c, { error: 'invalid_config' }, 400);
      }
      throw err;
    }
  };

  const playState = defaultPlayState();

  const contextOf = (c: Ctx, wait: PipelineContext['wait']): PipelineContext => ({
    deliverTorrents: queryParams(c).torrents === '1',
    playBaseUrl: publicBaseUrl(c.req, isEdgeRequest(c)),
    configToken: c.req.param('config') as string,
    secret: deps.secret,
    fetch: deps.fetch,
    probeHosts: configuredProbeHosts(),
    torrentCache: playState.torrentCache,
    packStore: playState.packStore,
    wait,
  });

  const libreStreamsOf = async (imdb: string): Promise<StremioStream[]> => {
    try {
      const film = await libresOfDeps(deps).film(imdb);
      return film === undefined ? [] : libreStreams(film);
    } catch {
      return [];
    }
  };

  app.get('/:config/stream/:type/:idjson{[^/]+\\.json}', async (c) => {
    const config = await configOf(c);
    if (config instanceof Response) return config;

    c.header('Cache-Control', CACHE_CONTROL);
    const parsed = parseContentRef(c.req.param('type'), c.req.param('idjson').replace(/\.json$/, ''));
    if (parsed === undefined) return sendJson(c, { streams: [] });
    const ref = withAltIds(parsed, queryParams(c).alt);

    if (deps.fetch === undefined) {
      for (const source of config.sources) if (source.type === 'upstream' && source.enabled !== false) warmUpstreamManifest(source);
    }
    const result = await getStreams(config, ref, contextOf(c, queryParams(c).wait === 'full' ? 'full' : 'soft'));
    if (ref.type === 'movie') result.streams = [...(await libreStreamsOf(ref.imdbId)), ...result.streams];
    platform().scheduler.background(issuedUrls().noteStreams(result.streams));
    if (result.partial === true) {
      c.header('Cache-Control', PARTIAL_CACHE_CONTROL);
      return sendJson(c, { streams: result.streams, partial: true, pending: result.pending ?? [], ...deviceOf(c, result), ...notYetDigitalOf(result), ...noticeOf(config) });
    }
    return sendJson(c, { streams: result.streams, ...deviceOf(c, result), ...notYetDigitalOf(result), ...noticeOf(config) });
  });

  app.get('/:config/lt/streams/status/:type/:id', async (c) => {
    const config = await configOf(c);
    if (config instanceof Response) return config;
    c.header('Cache-Control', PARTIAL_CACHE_CONTROL);
    const parsed = parseContentRef(c.req.param('type'), c.req.param('id').replace(/\.json$/, ''));
    if (parsed === undefined) return sendJson(c, { pending: [], count: 0 });
    const ref = withAltIds(parsed, queryParams(c).alt);
    return sendJson(c, await getStreamsStatus(config, ref, contextOf(c, 'soft')));
  });
}

import type { ErrorHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppDeps } from '../deps.js';
import { type App, type AppEnv, type Ctx, newApp } from '../http/app-env.js';
import { sendBody, sendJson } from '../http/respond.js';
import { recordMetaEvent } from '../metrics/index.js';
import { issuedUrls } from '../play/issued.js';
import { reportUnhandledError } from '../observability/report.js';
import { platform, runtimeEnv, type ThumbPort, type UserBackend } from '../platform/index.js';
import { catalogMetas, findCatalog, parseSkip } from './catalog.js';
import { type RowRuntime, serveRow } from './rows.js';
import { libresOfDeps } from './libres.js';
import { describeSearch, personWhy, recommend, vibe } from './ai.js';
import { quoteSearch } from './dialog.js';
import { whoAi } from './who-ai.js';
import { dubDate } from './dub-date.js';
import { editorial } from './editorial.js';
import { bodyOf, createLtContext, decodeFor, LtError, type LtContext, queryOf, serviceKey } from './context.js';
import { seriesEpisodes } from './episodes.js';
import { seriesFillers } from './filler.js';
import { ifNoneMatchHits, metaTargetOf, type MetaRuntime, type MetaServices, serveMetaFiche } from './meta.js';
import { mdblistCached } from './mdblist.js';
import { importList } from './list-import.js';
import { getServerServices, serverServicesEnv } from '../config/server-services.js';
import { tmdbGet, tmdbPublicParams, tvdbSeries } from './providers.js';
import { isTopType, top10Page, topWindowOf } from './top10.js';
import { createDocsAvailStore, parseKeys, parseVerdicts, sourceProfile } from './docs-avail.js';
import { MAX_REPORT_DURATION, MIN_REPORT_DURATION, validateMediaUrl } from './detect/media-url.js';
import type { AutoDetector } from '../platform/node/media/detect/index.js';
import { parseSkipTarget } from './skip.js';
import { createSkipCommunity } from './skip-community.js';
import { browseChannels, channelAvatars, channelFeed, channelVideos, idList, MAX_AVATARS, MAX_TW_CHANNELS, MAX_YT_CHANNELS, resolveChannel, searchChannels, TW_LOGIN_PATTERN, YT_ID_PATTERN } from './channels.js';
import { channelUpcoming } from './channelsUpcoming.js';
import { ensureFlags } from '../flags/flags.js';
import type { FrameResult, Registration } from '../platform/node/media/thumbs/index.js';
import { parseTvQuery, signTvUrl, tvChannels, tvEpg, tvFacets, tvHls, tvImport, tvStats } from './tv.js';
import type { TvAlternative, TvChannel } from './tv-catalog.js';

const closers = new WeakMap<App, () => void>();

export function closeLtRoutes(app: App): void {
  closers.get(app)?.();
  closers.delete(app);
}

const NO_STORE = 'no-store';
const PRIVATE_CACHE = 'private, max-age=300';
const PRIVATE_CACHE_MAX_AGE_S = 300;
const THUMB_WAIT_MS = 9000;

export const ltErrorHandler: ErrorHandler<AppEnv> = (err, c) => {
  c.header('Cache-Control', NO_STORE);
  if (err instanceof LtError) {
    const status = err.status as ContentfulStatusCode;
    if (err.status >= 500) {
      c.set('failure', err.thirdParty === undefined ? err.code : `Service tiers ${err.thirdParty} : ${err.code}`);
      if (err.thirdParty !== undefined) c.set('thirdParty', err.thirdParty);
    }
    return sendJson(c, err.service === undefined ? { error: err.code } : { error: err.code, service: err.service }, status);
  }
  c.set('failure', err instanceof Error ? `${err.name}: ${err.message}` : 'erreur inconnue');
  reportUnhandledError(err);
  console.error('[lt] erreur interne', err instanceof Error ? err.name : 'inconnue');
  return sendJson(c, { error: 'internal' }, 500);
};

function cacheable(c: Ctx): void {
  c.header('Cache-Control', PRIVATE_CACHE);
}

type SignedChannel = Omit<TvChannel, 'alternatives'> & {
  sig: string | null;
  alternatives: (TvAlternative & { sig: string | null })[];
};

function signChannel(ctx: LtContext, scope: string, channel: TvChannel, hls: boolean): SignedChannel {
  const sign = (url: string): string | null => (hls ? signTvUrl(ctx, scope, url) : null);
  return {
    ...channel,
    sig: sign(channel.url),
    alternatives: channel.alternatives.map((alt) => ({ ...alt, sig: sign(alt.url) })),
  };
}

const DISABLED_THUMBS: ThumbPort = {
  enabled: false,
  register: (): Promise<Registration | null> => Promise.resolve(null),
  frame: (): Promise<FrameResult> => Promise.resolve({ status: 'unknown' }),
  close: () => Promise.resolve(),
};

export function registerLtRoutes(app: App, deps: AppDeps, backend: UserBackend): void {
  const ctx: LtContext = createLtContext(deps);
  const capabilities = platform().capabilities;
  const openStore = () => backend.skips();
  const detector: AutoDetector | null =
    platform().localMedia?.createDetector(openStore, {
      disabled: runtimeEnv().get('LASTADDON_SKIP_DETECT') === '0' || !capabilities.skipDetect,
      ...deps.skipDetect,
    }) ?? null;
  const community = createSkipCommunity(ctx, openStore, detector ?? undefined);
  const docsAvail = createDocsAvailStore(ctx.blobs);
  const thumbs: ThumbPort = capabilities.thumbs ? (platform().localMedia?.createThumbs({ ...deps.thumbs, issued: deps.thumbs?.issued ?? issuedUrls() }) ?? DISABLED_THUMBS) : DISABLED_THUMBS;
  const tokenOf = (c: Ctx): string => c.req.param('config') ?? '';
  const configOf = (c: Ctx) => decodeFor(deps, backend, tokenOf(c));

  const lt = newApp();
  lt.use('*', async (c, next) => {
    c.header('Cache-Control', NO_STORE);
    await next();
  });

  lt.get('/health', async (c) => {
    const { services } = await configOf(c);
    cacheable(c);
    return sendJson(c, {
      ok: true,
      configured: {
        tmdb: services.tmdbToken !== undefined,
        mdblist: services.mdblistApiKey !== undefined,
        tvdb: services.tvdbApiKey !== undefined,
        openrouter: services.openrouterApiKey !== undefined,
        fanart: services.fanartApiKey !== undefined,
      },
      capabilities: { thumbs: thumbs.enabled, tvHls: capabilities.tvHls },
    });
  });

  lt.get('/tmdb/:rest{.+}', async (c) => {
    const token = serviceKey(await configOf(c), 'tmdb');
    const body = await tmdbGet(ctx, token, c.req.param('rest'), tmdbPublicParams(queryOf(c)));
    cacheable(c);
    return sendJson(c, body);
  });

  lt.get('/top10/:type', async (c) => {
    const type = c.req.param('type');
    if (!isTopType(type)) throw new LtError(404, 'not_found');
    const query = queryOf(c);
    if (topWindowOf(type, query.window) === null) throw new LtError(400, 'bad_request');
    const token = serviceKey(await configOf(c), 'tmdb');
    const region = /^[A-Z]{2}$/.test(query.region ?? '') ? (query.region ?? 'FR') : 'FR';
    const requested = Number(query.page ?? '1');
    const page = Number.isInteger(requested) && requested >= 1 && requested <= 500 ? requested : 1;
    const body = await top10Page(ctx, token, type, region, page, Date.now());
    cacheable(c);
    return sendJson(c, body);
  });

  lt.get('/docs-avail', async (c) => {
    const profile = sourceProfile(await configOf(c));
    const keys = parseKeys(queryOf(c).keys);
    if (profile === null || keys.length === 0) return sendJson(c, { verdicts: {} });
    return sendJson(c, { verdicts: await docsAvail.read(profile, keys) });
  });
  lt.post('/docs-avail', async (c) => {
    const profile = sourceProfile(await configOf(c));
    const verdicts = parseVerdicts(bodyOf(c));
    if (profile !== null && verdicts.length > 0) platform().scheduler.background(docsAvail.write(profile, verdicts));
    return sendJson(c, { ok: true });
  });

  lt.get('/libres', async (c) => {
    await configOf(c);
    const requested = Number(queryOf(c).page ?? '1');
    const page = Number.isInteger(requested) && requested >= 1 && requested <= 100 ? requested : 1;
    const body = await libresOfDeps(deps).page(page);
    cacheable(c);
    return sendJson(c, body);
  });

  lt.get('/mdblist/:type/:id', async (c) => {
    const apiKey = serviceKey(await configOf(c), 'mdblist');
    const body = await mdblistCached(ctx, apiKey, c.req.param('type'), c.req.param('id'));
    if (body.unavailable !== true) cacheable(c);
    return sendJson(c, body);
  });

  lt.get('/list-import', async (c) => {
    const { services } = await configOf(c);
    const server = await getServerServices(serverServicesEnv(deps.secret, backend.users()));
    const body = await importList(ctx, queryOf(c).url ?? '', {
      tmdbToken: services.tmdbToken,
      mdblistApiKey: services.mdblistApiKey,
      traktClientId: server.traktClientId,
    });
    cacheable(c);
    return sendJson(c, body);
  });

  lt.get('/tvdb/series/:id', async (c) => {
    const config = await configOf(c);
    const apiKey = serviceKey(config, 'tvdb');
    const body = await tvdbSeries(ctx, apiKey, c.req.param('id'), config.services.tvdbPin).catch((err: unknown): never => {
      if (err instanceof LtError && err.status === 404) throw err;
      console.warn(`[lt][tvdb] indisponible (statut amont : ${err instanceof LtError ? err.code : 'inconnu'})`);
      throw new LtError(503, 'tvdb_unavailable', undefined, 'tvdb');
    });
    cacheable(c);
    return sendJson(c, body);
  });

  lt.get('/series/:tmdbId/episodes', async (c) => {
    const config = await configOf(c);
    const body = await seriesEpisodes(
      ctx,
      { tmdbToken: serviceKey(config, 'tmdb'), tvdbApiKey: config.services.tvdbApiKey, tvdbPin: config.services.tvdbPin },
      c.req.param('tmdbId'),
      queryOf(c).language,
    );
    cacheable(c);
    return sendJson(c, body);
  });

  lt.get('/series/:tmdbId/fillers', async (c) => {
    const config = await configOf(c);
    const { fillers, degraded } = await seriesFillers(
      ctx,
      { tmdbToken: serviceKey(config, 'tmdb'), tvdbApiKey: config.services.tvdbApiKey, tvdbPin: config.services.tvdbPin },
      c.req.param('tmdbId'),
      queryOf(c).language,
    );
    if (degraded) c.header('Cache-Control', NO_STORE);
    else cacheable(c);
    return sendJson(c, { fillers });
  });

  const metaRuntime = (): MetaRuntime => ({
    ctx,
    blobs: deps.metaBlobs ?? platform().metaBlobs,
    index: () => backend.meta(),
    now: () => Date.now(),
    background: (work) => platform().scheduler.background(work),
  });
  lt.get('/meta/:type/:tmdbId', async (c) => {
    const config = await configOf(c);
    const target = metaTargetOf(c.req.param('type'), c.req.param('tmdbId'));
    const services: MetaServices = {
      tmdbToken: config.services.tmdbToken,
      mdblistApiKey: config.services.mdblistApiKey,
      tvdbApiKey: config.services.tvdbApiKey,
      tvdbPin: config.services.tvdbPin,
    };
    const result = await serveMetaFiche(metaRuntime(), services, target.type, target.tmdbId, queryOf(c).language);
    const remaining = Math.floor((result.expiresAt - Date.now()) / 1000);
    c.header('ETag', result.etag);
    c.header('Access-Control-Expose-Headers', 'ETag');
    c.header('Cache-Control', result.stale ? 'private, no-cache' : `private, max-age=${Math.min(PRIVATE_CACHE_MAX_AGE_S, Math.max(0, remaining))}`);
    if (ifNoneMatchHits(c.req.header('if-none-match'), result.etag)) return c.body(null, 304);
    return c.body(result.body, 200, { 'Content-Type': 'application/json; charset=utf-8' });
  });

  lt.get('/skip/:type/:imdbId/:season/:episode', async (c) => {
    const config = await configOf(c);
    const target = parseSkipTarget(c.req.param('type'), c.req.param('imdbId'), c.req.param('season'), c.req.param('episode'));
    const body = await community.resolve(config.services, target).catch((err: unknown): never => {
      if (err instanceof LtError && err.status === 404) throw err;
      console.warn(`[lt][skip] indisponible (statut amont : ${err instanceof LtError ? err.code : 'inconnu'})`);
      throw new LtError(503, 'skip_unavailable', undefined, 'skip');
    });
    if (body.analyzing !== true) cacheable(c);
    return sendJson(c, body);
  });

  lt.post('/skip/analyze', async (c) => {
    await configOf(c);
    const body = bodyOf(c);
    const { type, imdbId, season, episode, mediaUrl, duration } = body;
    const invalid = (): never => {
      throw new LtError(400, 'invalid_analyze');
    };
    if (typeof type !== 'string' || typeof imdbId !== 'string') return invalid();
    if (typeof season !== 'number' || typeof episode !== 'number' || !Number.isInteger(season) || !Number.isInteger(episode)) return invalid();
    if (typeof duration !== 'number' || !(duration >= MIN_REPORT_DURATION && duration <= MAX_REPORT_DURATION)) return invalid();
    let target;
    try {
      target = parseSkipTarget(type, imdbId, String(season), String(episode));
    } catch {
      return invalid();
    }
    const url = validateMediaUrl(mediaUrl, deps.skipDetect?.allowLocal);
    if (url === null) return invalid();
    const result = detector === null ? { queued: false, reason: 'disabled' } : await detector.report({ target, url, duration });
    return sendJson(c, { queued: result.queued, ...(result.reason === undefined ? {} : { reason: result.reason }) }, 202);
  });

  lt.post('/skip/submit', async (c) => sendJson(c, await community.submit((await configOf(c)).services, bodyOf(c))));

  const channelsOn = async (): Promise<void> => {
    if (!(await ensureFlags()).chaines) throw new LtError(404, 'feature_off');
  };

  lt.get('/channels/resolve', async (c) => {
    await configOf(c);
    await channelsOn();
    const q = queryOf(c);
    const info = await resolveChannel(ctx, q.q ?? '', q.p === 'tw' ? 'tw' : 'yt');
    cacheable(c);
    return sendJson(c, info);
  });

  lt.get('/channels/search', async (c) => {
    await configOf(c);
    await channelsOn();
    const q = queryOf(c);
    const out = await searchChannels(ctx, q.q ?? '', q.p === 'tw' ? 'tw' : 'yt');
    cacheable(c);
    return sendJson(c, out);
  });

  lt.get('/channels/browse', async (c) => {
    await configOf(c);
    await channelsOn();
    const q = queryOf(c);
    const out = await browseChannels(ctx, q.p === 'tw' ? 'tw' : 'yt', q.cat ?? '');
    cacheable(c);
    return sendJson(c, out);
  });

  lt.get('/channels/avatars', async (c) => {
    await configOf(c);
    await channelsOn();
    const q = queryOf(c);
    const yt = idList(q.yt, YT_ID_PATTERN, MAX_AVATARS);
    const tw = idList(q.tw, TW_LOGIN_PATTERN, MAX_TW_CHANNELS, true);
    const out = await channelAvatars(ctx, yt, tw);
    cacheable(c);
    return sendJson(c, out);
  });

  lt.get('/channels/feed', async (c) => {
    await configOf(c);
    await channelsOn();
    const q = queryOf(c);
    const yt = idList(q.yt, YT_ID_PATTERN, MAX_YT_CHANNELS);
    const tw = idList(q.tw, TW_LOGIN_PATTERN, MAX_TW_CHANNELS, true);
    const feed = await channelFeed(ctx, yt, tw);
    c.header('Cache-Control', 'private, max-age=60');
    return sendJson(c, feed);
  });

  lt.get('/channels/upcoming', async (c) => {
    await configOf(c);
    await channelsOn();
    const q = queryOf(c);
    const out = await channelUpcoming(ctx, idList(q.yt, YT_ID_PATTERN, MAX_YT_CHANNELS), idList(q.tw, TW_LOGIN_PATTERN, MAX_TW_CHANNELS, true));
    c.header('Cache-Control', 'private, max-age=300');
    return sendJson(c, out);
  });

  lt.get('/channels/videos', async (c) => {
    await configOf(c);
    await channelsOn();
    const q = queryOf(c);
    const yt = idList(q.yt, YT_ID_PATTERN, MAX_YT_CHANNELS);
    const page = await channelVideos(ctx, yt, Number(q.offset ?? 0));
    c.header('Cache-Control', 'private, max-age=300');
    return sendJson(c, page);
  });

  lt.post('/thumbs', async (c) => {
    await configOf(c);
    if (!thumbs.enabled) throw new LtError(501, 'thumbs_disabled');
    const body = bodyOf(c);
    const registration = await thumbs.register(body.url, body.duration, body.start);
    if (registration === null) throw new LtError(400, 'invalid_source');
    return sendJson(c, registration);
  });

  lt.get('/thumbs/:key/:indexwebp{[^/]+\\.webp}', async (c) => {
    await configOf(c);
    if (!thumbs.enabled) throw new LtError(501, 'thumbs_disabled');
    const key = c.req.param('key');
    const raw = c.req.param('indexwebp').replace(/\.webp$/, '');
    if (!/^[0-9a-f]{40}$/.test(key) || !/^\d{1,4}$/.test(raw)) throw new LtError(404, 'not_found');
    const frame = await thumbs.frame(key, Number(raw), THUMB_WAIT_MS);
    if (frame.status === 'unknown') throw new LtError(404, 'unknown_source');
    if (frame.status === 'missing') throw new LtError(404, 'not_found');
    if (frame.status === 'pending') return sendJson(c, { pending: true }, 202);
    c.header('Cache-Control', 'private, max-age=86400');
    return sendBody(c, frame.data, 200, 'image/webp');
  });

  lt.get('/editorial', async (c) => {
    const body = await editorial(ctx, await configOf(c), queryOf(c));
    cacheable(c);
    return sendJson(c, body);
  });

  lt.post('/recommend', async (c) => sendJson(c, await recommend(ctx, await configOf(c), bodyOf(c))));

  lt.post('/describe', async (c) => sendJson(c, await describeSearch(ctx, await configOf(c), tokenOf(c), bodyOf(c))));

  lt.post('/quote', async (c) => sendJson(c, await quoteSearch(ctx, await configOf(c), bodyOf(c))));

  lt.post('/person-why', async (c) => sendJson(c, await personWhy(ctx, await configOf(c), bodyOf(c))));

  lt.post('/vibe', async (c) => sendJson(c, await vibe(ctx, await configOf(c), bodyOf(c))));

  lt.post('/who-ai', async (c) => sendJson(c, await whoAi(ctx, await configOf(c), tokenOf(c), bodyOf(c))));

  lt.post('/dub-date', async (c) => sendJson(c, await dubDate(ctx, await configOf(c), tokenOf(c), bodyOf(c))));

  lt.get('/tv/channels', async (c) => {
    await configOf(c);
    const scope = tokenOf(c);
    const query = parseTvQuery(queryOf(c));
    const page = await tvChannels(ctx, query);
    const channels = page.items.map((channel) => signChannel(ctx, scope, channel, capabilities.tvHls));
    cacheable(c);
    if (query.limit === undefined) return sendJson(c, channels);
    return sendJson(c, { total: page.total, page: query.page ?? 1, limit: query.limit, channels });
  });

  lt.get('/tv/facets', async (c) => {
    await configOf(c);
    const body = await tvFacets(ctx);
    cacheable(c);
    return sendJson(c, body);
  });

  lt.get('/tv/epg', async (c) => {
    await configOf(c);
    const body = await tvEpg(ctx, queryOf(c));
    cacheable(c);
    return sendJson(c, body);
  });

  lt.get('/tv/hls', async (c) => {
    await configOf(c);
    if (!capabilities.tvHls) throw new LtError(501, 'tv_hls_disabled');
    const query = queryOf(c);
    const text = await tvHls(ctx, tokenOf(c), query.u ?? null, query.s ?? null);
    return sendBody(c, text, 200, 'application/vnd.apple.mpegurl; charset=utf-8');
  });

  lt.get('/tv/stats', async (c) => {
    await configOf(c);
    const body = await tvStats(ctx);
    cacheable(c);
    return sendJson(c, body);
  });

  lt.post('/tv/import', async (c) => {
    await configOf(c);
    const imported = await tvImport(ctx, bodyOf(c));
    return sendJson(c, { count: imported.count, channels: imported.channels.map((channel) => signChannel(ctx, tokenOf(c), channel, capabilities.tvHls)) });
  });

  lt.all('*', () => {
    throw new LtError(404, 'not_found');
  });
  lt.onError(ltErrorHandler);
  app.route('/:config/lt', lt);

  const catalog = newApp();
  catalog.use('*', async (c, next) => {
    c.header('Cache-Control', NO_STORE);
    await next();
  });

  const rowRuntime = (): RowRuntime => ({
    ctx,
    blobs: deps.rowBlobs ?? platform().rowBlobs,
    now: () => Date.now(),
    background: (work) => platform().scheduler.background(work),
  });

  const sendCatalog = async (c: Ctx, extra: string | undefined): Promise<Response> => {
    const token = serviceKey(await configOf(c), 'tmdb');
    const def = findCatalog(c.req.param('type') ?? '', (c.req.param('idjson') ?? '').replace(/\.json$/, ''));
    const skip = parseSkip(extra);
    if (def !== undefined && skip === 0) {
      const row = await serveRow(rowRuntime(), token, def);
      c.header('ETag', row.etag);
      c.header('Access-Control-Expose-Headers', 'ETag');
      cacheable(c);
      if (ifNoneMatchHits(c.req.header('if-none-match'), row.etag)) {
        recordMetaEvent('304', 'rows');
        return c.body(null, 304);
      }
      return c.body(row.body, 200, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    const metas = def === undefined ? [] : await catalogMetas(ctx, token, def, skip);
    cacheable(c);
    return sendJson(c, { metas });
  };
  catalog.get('/:type/:idjson{[^/]+\\.json}', (c) => sendCatalog(c, undefined));
  catalog.get('/:type/:idjson/:extrajson{[^/]+\\.json}', (c) => sendCatalog(c, c.req.param('extrajson').replace(/\.json$/, '')));
  catalog.onError(ltErrorHandler);
  app.route('/:config/catalog', catalog);
  closers.set(app, () => {
    void detector?.close();
    void thumbs.close();
  });
}

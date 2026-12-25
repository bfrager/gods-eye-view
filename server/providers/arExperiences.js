import { coalesceProxyRequest } from './common/http.js';
import { requiredFiniteQueryNumber } from './common/query.js';
import { clientKey, makeCostRateLimiter } from './common/rate-limit.js';
import { admitSameSite, admitSameSiteKeyless } from './common/same-site.js';
import { readArProvider } from './arExperiences/adapters.js';
import { buildArProviders, publicArProvider } from './arExperiences/catalog.js';

const FRESH_MS = 60_000;
const STALE_MAX_MS = 15 * 60_000;
const MAX_CACHED = 300;
const MIN_RADIUS_M = 100;
const MAX_RADIUS_M = 100_000;
const DEFAULT_PER_MINUTE = 60;
const LOCAL_RETRY_SEC = 60;

function parseQuery(params) {
  const lat = requiredFiniteQueryNumber(params, 'lat');
  const lon = requiredFiniteQueryNumber(params, 'lon');
  const radiusM = requiredFiniteQueryNumber(params, 'radiusM');
  if (lat === null || lon === null || radiusM === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  if (radiusM < MIN_RADIUS_M || radiusM > MAX_RADIUS_M) return null;
  return { lat, lon, radiusM: Math.round(radiusM) };
}

/**
 * AR places near the map centre, from every provider set up on this server:
 * `GET /api/ar-experiences?lat&lon&radiusM[&skip=id,id]`. One provider failing
 * never hides another's places; each one's state goes with the answer.
 */
export function arExperiencesProxy({
  env = process.env,
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  warn = (...args) => console.warn(...args),
} = {}) {
  let providers = null;
  let allow;
  const cache = new Map();
  const inFlight = new Map();
  /** What is inside a place, kept longer than the list of places. */
  const memo = new Map();
  /** When each provider that answered 429 may be asked again. */
  const pausedUntil = new Map();

  function setUp() {
    // On the first request, once the server's environment is complete.
    providers ??= buildArProviders(env);
    if (allow === undefined)
      allow = makeCostRateLimiter(
        env.GEV_RATELIMIT_AR_PER_MIN,
        DEFAULT_PER_MINUTE,
      );
  }

  const pauseLeftSec = (id) => {
    const left = (pausedUntil.get(id) ?? 0) - now();
    return left > 0 ? Math.ceil(left / 1000) : null;
  };

  async function load(provider, query) {
    const key = `${provider.id}:${query.lat}:${query.lon}:${query.radiusM}`;
    const held = cache.get(key);
    const age = held ? now() - held.at : Infinity;
    if (age <= FRESH_MS) return { ...held.value, status: 'ok' };
    let failure = 'rate-limited';
    if (pauseLeftSec(provider.id) === null) {
      try {
        const value = await coalesceProxyRequest(inFlight, key, () =>
          readArProvider(provider, query, { fetchImpl, now, memo }),
        ).promise;
        cache.delete(key);
        cache.set(key, { value, at: now() });
        if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
        return { ...value, status: 'ok' };
      } catch (error) {
        if (error.retryInSec)
          pausedUntil.set(provider.id, now() + error.retryInSec * 1000);
        else {
          failure = 'error';
          // The message is one of ours or the runtime's; never a key.
          warn(`[ar-experiences] ${provider.id}: ${error.message}`);
        }
      }
    }
    const retryInSec = pauseLeftSec(provider.id);
    return age <= STALE_MAX_MS
      ? { ...held.value, status: 'stale', retryInSec }
      : { records: [], truncated: false, status: failure, retryInSec };
  }

  async function handler(req, res) {
    const json = (status, value, headers = {}) => {
      if (res.destroyed) return;
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...headers,
      });
      res.end(JSON.stringify(value));
    };
    setUp();
    // A provider's key makes this a quota-bearing route, held to that gate.
    const keyed = providers.some((provider) => provider._apiKey);
    if (keyed ? admitSameSite(req, res) : admitSameSiteKeyless(req, res))
      return;
    if (req.method !== 'GET')
      return json(405, { error: 'method_not_allowed' }, { Allow: 'GET' });
    const url = new URL(req.url || '/', 'http://local');
    if (url.pathname !== '/') return json(404, { error: 'unknown_route' });
    if (allow && !allow(clientKey(req)))
      return json(
        429,
        { error: 'rate_limited' },
        { 'Retry-After': String(LOCAL_RETRY_SEC) },
      );
    const query = parseQuery(url.searchParams);
    if (!query) return json(400, { error: 'invalid_area' });
    const skip = new Set(
      (url.searchParams.get('skip') ?? '').slice(0, 2048).split(','),
    );
    const answers = await Promise.all(
      providers.map(async (provider) => {
        const answer =
          provider.state !== 'ready'
            ? { records: [], status: provider.state }
            : skip.has(provider.id)
              ? { records: [], status: 'skipped' }
              : await load(provider, query);
        const { records, ...state } = answer;
        return {
          records,
          provider: { ...publicArProvider(provider), ...state },
        };
      }),
    );
    return json(200, {
      fetchedAt: now(),
      providers: answers.map(({ provider }) => provider),
      records: answers.flatMap(({ records }) => records),
    });
  }

  const install = ({ middlewares }) => {
    middlewares.use('/api/ar-experiences', handler);
  };
  return {
    name: 'ar-experiences',
    configureServer: install,
    configurePreviewServer: install,
  };
}

import { getHexagonEdgeLengthAvg, latLngToCell } from 'h3-js';
import { haversineKm } from '../common/geo.js';
import { discardBody, readResponseJsonCapped } from '../common/http.js';
import { providerUserAgent } from '../common/userAgent.js';
import { buildArSample } from './sample.js';

const TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_PER_PROVIDER = 250;
const MAX_TOPICS = 8;
const DEFAULT_PAUSE_SEC = 30;
const MAX_PAUSE_SEC = 15 * 60;
/** ARpoise's "No POIs found": a valid, empty answer (php/dir/poiserver). */
const ARPOISE_NO_PLACES = 21;
const UUID = /^[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}$/i;

function cleanText(value, max) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, max).trim() || null;
}

/** A finite number, or null; blank text and null are not zero. */
function number(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function webUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim(), base);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function epochMs(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/** Seconds a 429 asks us to wait: its Retry-After, bounded. */
export function retryAfterSec(value, nowMs) {
  const text = String(value ?? '').trim();
  const seconds = /^\d+$/.test(text)
    ? Number(text)
    : (Date.parse(text) - nowMs) / 1000;
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(MAX_PAUSE_SEC, Math.ceil(seconds))
    : DEFAULT_PAUSE_SEC;
}

const invalidAnswer = () => new Error('invalid_answer');

/** One JSON GET; a 429 throws with `retryInSec`. */
async function getJson(url, { fetchImpl, now, headers = {} }) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const response = await fetchImpl(url, {
    signal,
    redirect: 'error',
    headers: {
      Accept: 'application/json',
      'User-Agent': providerUserAgent('ar-experiences'),
      ...headers,
    },
  });
  if (!response.ok) {
    await discardBody(response);
    const error = new Error(`http_${response.status}`);
    if (response.status === 429)
      error.retryInSec = retryAfterSec(
        response.headers.get('retry-after'),
        now(),
      );
    throw error;
  }
  return readResponseJsonCapped(response, MAX_RESPONSE_BYTES, signal);
}

function withQuery(url, query) {
  return `${url}?${new URLSearchParams(query)}`;
}

function geoverseRows(payload, provider) {
  if (!Array.isArray(payload?.experiences)) throw invalidAnswer();
  return payload.experiences.map((entry) => {
    const id = cleanText(entry?.id, 160);
    const creator = cleanText(entry?.creatorName, 120);
    return {
      id,
      title: entry?.name,
      description: entry?.description,
      // An account id is not a name.
      creator: creator && !UUID.test(creator) ? creator : null,
      lat: entry?.lat,
      lon: entry?.lng,
      startsAt: entry?.startsAt,
      endsAt: entry?.endsAt,
      link:
        id && provider._webUrl
          ? `${provider._webUrl}/e/${encodeURIComponent(id)}`
          : null,
    };
  });
}

async function readGeoverse(provider, query, context) {
  const url = withQuery(`${provider._baseUrl}/v1/experiences/nearby`, {
    lat: query.lat,
    lng: query.lon,
    radiusM: Math.min(query.radiusM, provider.maxRadiusM),
  });
  return geoverseRows(await getJson(url, context), provider);
}

/**
 * MeshMap publishes no API reference, so this contract is unconfirmed: it
 * runs only where an operator supplies the address MeshMap gave them.
 */
async function readMeshmap(provider, query, context) {
  const payload = await getJson(
    withQuery(`${provider._baseUrl}/api/location/pins`, {
      lat: query.lat,
      lon: query.lon,
      radius: query.radiusM,
    }),
    {
      ...context,
      headers: provider._apiKey ? { 'x-app-api-key': provider._apiKey } : {},
    },
  );
  const pins = Array.isArray(payload) ? payload : payload?.pins;
  if (!Array.isArray(pins)) throw invalidAnswer();
  return pins
    .filter((pin) => pin?.visibility === 'public')
    .map((pin) => {
      const at = pin.geoPose?.position ?? {};
      return {
        id: pin.id,
        title: pin.title,
        description: pin.description,
        lat: pin.latitude ?? at.lat,
        lon: pin.longitude ?? at.lon,
        contentType: pin.contentType,
        link: webUrl(pin.contentUrl),
      };
    });
}

async function readArpoise(provider, query, context) {
  const payload = await getJson(
    withQuery(provider._baseUrl, {
      lat: query.lat,
      lon: query.lon,
      layerName: 'Arpoise-Directory',
      userId: 'public',
      radius: provider.maxRadiusM,
      accuracy: 100,
    }),
    context,
  );
  const code = number(payload?.errorCode);
  if (code === ARPOISE_NO_PLACES) return [];
  if (code !== 0 || !Array.isArray(payload.hotspots)) throw invalidAnswer();
  return payload.hotspots.map((spot) => {
    const layer = cleanText(spot?.title, 160);
    const lat = number(spot?.lat);
    const lon = number(spot?.lon);
    return {
      id: spot?.id,
      title: spot?.line1 || layer,
      // line2 and line3 hold a venue or a credit, in no fixed order; line4
      // names an internal image.
      description: [spot?.line2, spot?.line3, spot?.comment]
        .map((line) => cleanText(line, 200))
        .filter(Boolean)
        .join(' · '),
      // Coordinates come in millionths of a degree.
      lat: lat === null ? null : lat / 1e6,
      lon: lon === null ? null : lon / 1e6,
      link: provider.website,
      appLink: layer
        ? `arpoisedeeplink://DeeplinkLayer?${encodeURIComponent(layer)}`
        : null,
    };
  });
}

/** The finest H3 cell whose search box surely covers the circle asked for. */
export function coveringCell({ lat, lon, radiusM }) {
  // The server searches the cell's bounding box doubled about its centre, so
  // it reaches at least 2 × the inner radius (√3/2 of an edge) from there; the
  // point asked about is at most one edge off centre.
  const reach = Math.sqrt(3) - 1;
  for (let resolution = 9; resolution > 0; resolution--)
    // Cells vary in size, by up to about a fifth in edge length.
    if (getHexagonEdgeLengthAvg(resolution, 'm') * reach * 0.8 >= radiusM)
      return latLngToCell(lat, lon, resolution);
  return latLngToCell(lat, lon, 0);
}

function templateLink(provider, id) {
  return provider._launchUrlTemplate
    ? webUrl(
        provider._launchUrlTemplate.replaceAll('{id}', encodeURIComponent(id)),
      )
    : null;
}

const oscpHeaders = (provider) =>
  provider._apiKey ? { 'x-api-key': provider._apiKey } : {};

/** Open AR Cloud's reference server, oscp-spatial-content-discovery. */
async function readOscpScrs(provider, query, context) {
  const options = { ...context, headers: oscpHeaders(provider) };
  const topics = provider._topics.length
    ? provider._topics
    : await getJson(`${provider._baseUrl}/topics`, options);
  if (!Array.isArray(topics)) throw invalidAnswer();
  const h3Index = coveringCell(query);
  const answers = await Promise.all(
    topics
      .filter((topic) => typeof topic === 'string')
      .slice(0, MAX_TOPICS)
      .map((topic) =>
        getJson(
          withQuery(`${provider._baseUrl}/scrs/${encodeURIComponent(topic)}`, {
            h3Index,
          }),
          options,
        ),
      ),
  );
  return answers.flatMap((records) => {
    if (!Array.isArray(records)) throw invalidAnswer();
    return records.map((record) => {
      const content = record?.content ?? {};
      const at = content.geopose?.position ?? {};
      const refs = Array.isArray(content.refs) ? content.refs : [];
      // Only a page opens usefully in a tab; a bare 3D model would download.
      const page = refs.find((ref) =>
        /^text\/html\b/i.test(ref?.contentType ?? ''),
      );
      return {
        id: record?.id,
        title: content.title,
        description: content.description,
        lat: at.lat,
        lon: at.lon,
        contentType: refs[0]?.contentType ?? content.type,
        link:
          templateLink(provider, record?.id) ??
          webUrl(page?.url, `${provider._baseUrl}/`),
      };
    });
  });
}

/** Open AR Cloud's other server, SCD-FastAPI-Tile38. */
async function readOscpNearby(provider, query, context) {
  const payload = await getJson(
    withQuery(`${provider._baseUrl}/search/nearby`, {
      lat: query.lat,
      lon: query.lon,
      radius: query.radiusM,
    }),
    { ...context, headers: oscpHeaders(provider) },
  );
  if (!Array.isArray(payload?.data)) throw invalidAnswer();
  return payload.data.flatMap((entry) => {
    const properties = entry?.object?.properties ?? {};
    const contents = Array.isArray(properties.content)
      ? properties.content
      : [];
    const id = entry?.id ?? properties.id;
    return contents.map((content, index) => {
      const at = content?.geopose?.position ?? {};
      return {
        id: `${id}:${index}`,
        title: content?.tags?.name ?? content?.description,
        description: content?.description,
        lat: at.lat,
        lon: at.lon,
        contentType: content?.contenttype,
        link:
          templateLink(provider, id) ??
          (/^text\/html\b/i.test(content?.contenttype ?? '')
            ? webUrl(content.url)
            : null),
      };
    });
  });
}

const READERS = {
  geoverse: readGeoverse,
  sample: async (provider, _query, { now }) =>
    geoverseRows(buildArSample(now()), provider),
  meshmap: readMeshmap,
  arpoise: readArpoise,
  'oscp-scrs': readOscpScrs,
  'oscp-nearby': readOscpNearby,
};

function normalize(row, provider, query) {
  const id = cleanText(row.id, 160);
  const lat = number(row.lat);
  const lon = number(row.lon);
  if (!id || lat === null || lon === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {
    id: `${provider.id}:${id}`,
    providerId: provider.id,
    title: cleanText(row.title, 120),
    description: cleanText(row.description, 500),
    creator: cleanText(row.creator, 120),
    contentType: cleanText(row.contentType, 80),
    lat,
    lon,
    distanceM: Math.round(haversineKm(query.lat, query.lon, lat, lon) * 1000),
    startsAtMs: epochMs(row.startsAt),
    endsAtMs: epochMs(row.endsAt),
    link: row.link ?? null,
    appLink: row.appLink ?? null,
  };
}

/**
 * Ask one provider for the places round a point, nearest first.
 * @returns {Promise<{records: object[], truncated: boolean}>}
 */
export async function readArProvider(provider, query, context) {
  const rows = await READERS[provider.protocol](provider, query, context);
  const reach = Math.min(query.radiusM, provider.maxRadiusM);
  const found = new Map();
  let valid = 0;
  for (const row of rows) {
    const record = normalize(row, provider, query);
    if (!record) continue;
    valid += 1;
    // A provider that answers by its own ranges is not cut to ours.
    if (!provider.ownRange && record.distanceM > reach) continue;
    if (!found.has(record.id)) found.set(record.id, record);
  }
  // Rows without one usable place among them are a broken answer, not an
  // empty one.
  if (rows.length && !valid) throw invalidAnswer();
  const records = [...found.values()].sort((a, b) => a.distanceM - b.distanceM);
  return {
    records: records.slice(0, MAX_PER_PROVIDER),
    truncated: records.length > MAX_PER_PROVIDER,
  };
}

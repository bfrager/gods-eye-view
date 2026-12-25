/**
 * What an AR experience is to the map: when it is on, and which filter hides
 * it. No rendering, network or translation here.
 */

/** Places within this distance of the search centre pass the near filter. */
export const AR_NEAR_M = 1_000;

export const DEFAULT_AR_FILTERS = Object.freeze({
  past: false,
  upcoming: true,
  near: false,
});

/** What the markers show: each place's own symbol, or the same cube for all. */
export const AR_ICON_STYLES = Object.freeze(['content', 'generic']);

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const text = (value) => (typeof value === 'string' && value ? value : null);
const finite = (value) => (Number.isFinite(value) ? value : null);

/** A link a tab may open; anything else (script, data) is dropped. */
function webLink(value) {
  return typeof value === 'string' && /^https?:\/\/[^\s]+$/i.test(value)
    ? value
    : null;
}

function normalizeProvider(entry) {
  if (!text(entry?.id) || !text(entry.label)) return null;
  return {
    id: entry.id,
    label: entry.label,
    status: text(entry.status) ?? 'error',
    sample: entry.sample === true,
    ownRange: entry.ownRange === true,
    truncated: entry.truncated === true,
    color: HEX_COLOR.test(entry.color) ? entry.color : '#4aa8ff',
    attribution: text(entry.attribution) ?? entry.label,
    website: webLink(entry.website),
    maxRadiusM: finite(entry.maxRadiusM) ?? Infinity,
    retryInSec: entry.retryInSec > 0 ? Number(entry.retryInSec) : null,
  };
}

function normalizeContents(entry) {
  if (!text(entry?.kind)) return null;
  return {
    kind: entry.kind,
    format: text(entry.format),
    count: entry.count > 0 ? Number(entry.count) : null,
    more: entry.more === true,
    animated: entry.animated === true,
  };
}

function normalizeRecord(entry, providers) {
  const provider = providers.get(entry?.providerId);
  if (!provider || !text(entry.id)) return null;
  if (!Number.isFinite(entry.lat) || !Number.isFinite(entry.lon)) return null;
  return {
    id: entry.id,
    provider,
    title: text(entry.title),
    description: text(entry.description),
    creator: text(entry.creator),
    contentType: text(entry.contentType),
    contents: normalizeContents(entry.contents),
    subject: text(entry.subject),
    keywords: (Array.isArray(entry.keywords) ? entry.keywords : []).filter(
      text,
    ),
    visibleM: entry.visibleM > 0 ? finite(entry.visibleM) : null,
    lat: entry.lat,
    lon: entry.lon,
    distanceM: finite(entry.distanceM) ?? 0,
    startsAtMs: finite(entry.startsAtMs),
    endsAtMs: finite(entry.endsAtMs),
    link: provider.sample ? null : webLink(entry.link),
    appLink:
      provider.id === 'arpoise' &&
      /^arpoisedeeplink:\/\/DeeplinkLayer\?[^\s]+$/.test(entry.appLink ?? '')
        ? entry.appLink
        : null,
  };
}

/** The server's answer, checked; null when it is not one. */
export function normalizeArSnapshot(payload) {
  if (!Array.isArray(payload?.providers) || !Array.isArray(payload.records))
    return null;
  const providers = payload.providers.map(normalizeProvider).filter(Boolean);
  const byId = new Map(providers.map((provider) => [provider.id, provider]));
  return {
    fetchedAt: finite(payload.fetchedAt),
    providers,
    records: payload.records
      .map((entry) => normalizeRecord(entry, byId))
      .filter(Boolean),
  };
}

/** @returns {'always'|'now'|'upcoming'|'ended'} */
export function arTiming({ startsAtMs, endsAtMs }, nowMs) {
  if (endsAtMs !== null && endsAtMs < nowMs) return 'ended';
  if (startsAtMs !== null && startsAtMs > nowMs) return 'upcoming';
  return startsAtMs === null && endsAtMs === null ? 'always' : 'now';
}

/** Whether a place passes the filters now. */
export function passesArFilters(record, filters, nowMs) {
  const timing = arTiming(record, nowMs);
  if (timing === 'ended' && !filters.past) return false;
  if (timing === 'upcoming' && !filters.upcoming) return false;
  return !filters.near || record.distanceM <= AR_NEAR_M;
}

const METRES_PER_DEGREE = 111_320;

/** Whether a camera stop is still well inside the last search. */
export function isSameArSearch(previous, next, reachM) {
  if (!previous || !next) return false;
  if (Math.abs(next.radiusM - previous.radiusM) > previous.radiusM * 0.2)
    return false;
  const lonDelta = Math.abs(next.lon - previous.lon);
  const east =
    Math.min(lonDelta, 360 - lonDelta) *
    METRES_PER_DEGREE *
    Math.cos((previous.lat * Math.PI) / 180);
  const north = (next.lat - previous.lat) * METRES_PER_DEGREE;
  return Math.hypot(north, east) <= Math.min(previous.radiusM, reachM) * 0.1;
}

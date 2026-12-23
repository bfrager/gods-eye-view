import * as Cesium from 'cesium';
import {
  clearOverlaySource,
  hitTestWorldOverlay,
  setOverlayEntries,
  setOverlaySourceVisible,
} from '../overlays/worldOverlay.js';
import { governorRequestRender } from '../renderGovernor.js';
import { registerDynamicCredit } from './dataCredits.js';
import {
  registerPickOwner,
  resolvePickId,
  unregisterPickOwner,
} from './pickRegistry.js';
import {
  AR_PROVIDER_ID_PATTERN,
  DEFAULT_AR_PROVIDER_SELECTION,
  normalizeArProviderSelection,
} from './arProviderContract.js';
import {
  AR_MAX_SEARCH_HEIGHT_M,
  arExperienceTiming,
  arHiddenReason,
  describeArEmptyResult,
  describeArExperience,
  describeArResultNote,
  formatArDistance,
  isSampleArRecord,
  normalizeArProvenance,
} from './arExperienceView.js';

export {
  DEFAULT_AR_PROVIDER_SELECTION,
  normalizeArProviderSelection,
} from './arProviderContract.js';

export const AR_EXPERIENCES_LAYER_ID = 'ar-experiences';
export const AR_OVERLAY_SOURCE_ID = 'ar-experiences';
export const AR_OVERLAY_COHORT_LIMIT = 80;
export const AR_OVERLAY_COLLISION_CAPACITY = 56;
export const DEFAULT_AR_INCLUDE_PAST = false;
export const DEFAULT_AR_INCLUDE_UPCOMING = true;
export const DEFAULT_AR_NEARBY_ONLY = false;
/** Camera stops closer together than this share one search. */
export const AR_MOVE_SETTLE_MS = 350;
const MAX_AUTO_RETRY_SEC = 15 * 60;
const MAX_STALE_EXPERIENCE_AGE_MS = 15 * 60_000;
const DEFAULT_OVERLAY_HOST = Object.freeze({
  clearSource: clearOverlaySource,
  hitTest: hitTestWorldOverlay,
  setEntries: setOverlayEntries,
  setVisible: setOverlaySourceVisible,
});

function cleanText(value, maxLength = 240) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, maxLength).trim() : null;
}

function finiteNumber(value) {
  if (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && !value.trim())
  )
    return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function safeLaunchUrl(value, { allowArpoiseDeepLink = false } = {}) {
  if (!value) return null;
  try {
    const url = new URL(String(value).trim());
    if (
      url.protocol === 'https:' ||
      url.protocol === 'http:' ||
      (allowArpoiseDeepLink && url.protocol === 'arpoisedeeplink:')
    ) {
      return url.href;
    }
  } catch {
    // Treat malformed provider links as non-launchable hotspots.
  }
  return null;
}

function normalizedIso(value) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function colorFromCss(value) {
  try {
    return Cesium.Color.fromCssColorString(value) || Cesium.Color.CYAN;
  } catch {
    return Cesium.Color.CYAN;
  }
}

function providerAvailable(provider) {
  return provider?.configured === true && provider?.enabled === true;
}

function normalizeProvider(provider) {
  const id = cleanText(provider?.id, 64)?.toLowerCase();
  if (!id || !AR_PROVIDER_ID_PATTERN.test(id)) return null;
  return {
    id,
    label: cleanText(provider?.label, 80) || id,
    protocol: cleanText(provider?.protocol, 40)?.toLowerCase() || id,
    configured: provider?.configured === true,
    enabled: provider?.enabled === true,
    reason: cleanText(provider?.reason || provider?.error, 180),
    color: cleanText(provider?.color, 24) || '#4aa8ff',
    attribution: cleanText(provider?.attribution, 180),
    website: safeLaunchUrl(provider?.website),
    status: cleanText(provider?.status, 24)?.toLowerCase() || null,
    error: cleanText(provider?.error, 180),
    sample: provider?.sample === true,
    retryInSec: finiteNumber(provider?.retryInSec),
    effectiveRadiusM: finiteNumber(provider?.effectiveRadiusM),
    coverageLimited: provider?.coverageLimited === true,
  };
}

export function resolveSelectedArProviderIds(selection, providers) {
  const available = providers.filter(providerAvailable).map(({ id }) => id);
  const normalized = normalizeArProviderSelection(selection);
  if (normalized === 'all') return available;
  if (normalized === 'none') return [];
  const requested = new Set(normalized.split(','));
  return available.filter((id) => requested.has(id));
}

function canonicalSelection(ids, providers) {
  const available = providers.filter(providerAvailable).map(({ id }) => id);
  const selected = available.filter((id) => ids.has(id));
  if (selected.length === available.length && available.length > 0)
    return 'all';
  return selected.length ? selected.join(',') : 'none';
}

export function toggleArProviderSelection(selection, providerId, providers) {
  const provider = providers.find(({ id }) => id === providerId);
  if (!providerAvailable(provider))
    return normalizeArProviderSelection(selection);
  const selected = new Set(resolveSelectedArProviderIds(selection, providers));
  if (selected.has(providerId)) selected.delete(providerId);
  else selected.add(providerId);
  return canonicalSelection(selected, providers);
}

export function createArProviderChips(
  providers,
  selection,
  includePast,
  { includeUpcoming, nearbyOnly, canClear = false } = {},
) {
  const selected = new Set(resolveSelectedArProviderIds(selection, providers));
  const chips = providers.map((provider) => {
    const available = providerAvailable(provider);
    const error =
      provider.status === 'error' ||
      provider.status === 'rate-limited' ||
      provider.status === 'unconfigured' ||
      !available;
    return {
      id: `provider:${provider.id}`,
      label: provider.label,
      active: available && selected.has(provider.id),
      disabled: !available,
      state: error ? 'error' : selected.has(provider.id) ? 'active' : 'idle',
      title:
        provider.reason ||
        provider.error ||
        `${selected.has(provider.id) ? 'Hide' : 'Show'} ${provider.label} AR experiences`,
      params: available
        ? {
            providers: toggleArProviderSelection(
              selection,
              provider.id,
              providers,
            ),
          }
        : null,
    };
  });
  chips.push({
    id: 'include-past',
    label: 'Past',
    active: includePast === true,
    disabled: false,
    state: includePast ? 'active' : 'idle',
    title: includePast
      ? 'Hide expired AR experiences'
      : 'Include expired AR experiences',
    params: { includePast: includePast !== true },
  });
  if (typeof includeUpcoming === 'boolean')
    chips.push({
      id: 'include-upcoming',
      label: 'Upcoming',
      active: includeUpcoming,
      disabled: false,
      state: includeUpcoming ? 'active' : 'idle',
      title: includeUpcoming
        ? 'Hide AR experiences that have not opened yet'
        : 'Show AR experiences that have not opened yet',
      params: { includeUpcoming: !includeUpcoming },
    });
  if (typeof nearbyOnly === 'boolean')
    chips.push({
      id: 'nearby-only',
      label: 'Within 1 km',
      active: nearbyOnly,
      disabled: false,
      state: nearbyOnly ? 'active' : 'idle',
      title: nearbyOnly
        ? 'Show AR experiences at any distance'
        : 'Show only AR experiences within 1 km of the search center',
      params: { nearbyOnly: !nearbyOnly },
    });
  if (canClear)
    chips.push({
      id: 'clear-filters',
      label: 'Clear filters',
      active: false,
      disabled: false,
      state: 'idle',
      title: 'Show every AR experience found here',
      params: {
        providers: DEFAULT_AR_PROVIDER_SELECTION,
        includePast: true,
        includeUpcoming: true,
        nearbyOnly: false,
      },
    });
  return chips;
}

export function normalizeArExperience(candidate) {
  const id = cleanText(candidate?.id, 160);
  const providerId = cleanText(candidate?.providerId, 64)?.toLowerCase();
  const lat = finiteNumber(candidate?.lat);
  const lon = finiteNumber(candidate?.lon);
  const allowArpoiseDeepLink =
    providerId === 'arpoise' &&
    cleanText(candidate?.protocol, 40)?.toLowerCase() === 'arpoise';
  if (
    !id ||
    !providerId ||
    lat === null ||
    lon === null ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  )
    return null;
  return {
    id,
    providerId,
    providerLabel: cleanText(candidate?.providerLabel, 80) || providerId,
    protocol: cleanText(candidate?.protocol, 40)?.toLowerCase() || providerId,
    provenance: normalizeArProvenance(candidate?.provenance),
    title: cleanText(candidate?.title, 120) || 'Untitled AR experience',
    description: cleanText(candidate?.description, 500),
    creator: cleanText(candidate?.creator, 120),
    lat,
    lon,
    altitudeM: finiteNumber(candidate?.altitudeM),
    distanceM: finiteNumber(candidate?.distanceM),
    contentType: cleanText(candidate?.contentType, 80),
    launchUrl: safeLaunchUrl(candidate?.launchUrl, {
      allowArpoiseDeepLink,
    }),
    sourceUrl: safeLaunchUrl(candidate?.sourceUrl),
    updatedAt: normalizedIso(candidate?.updatedAt),
    startsAt: normalizedIso(candidate?.startsAt),
    endsAt: normalizedIso(candidate?.endsAt),
    attribution: cleanText(candidate?.attribution, 180),
  };
}

function compactUpper(value, maxLength = 30) {
  const text = cleanText(value, maxLength);
  return text ? text.toUpperCase() : null;
}

// Distances run from the search center, never from the viewer's own location.
function distanceLabel(distanceM) {
  const distance = formatArDistance(distanceM);
  return distance ? `${distance.toUpperCase()} FROM CENTER` : null;
}

const TIMING_LABELS = Object.freeze({
  ended: 'ENDED',
  upcoming: 'NOT OPEN YET',
  now: 'ON NOW',
});

export function createArOverlayEntry(
  experience,
  position,
  { accent = '#4aa8ff', select = () => false, now = Date.now() } = {},
) {
  if (!experience || !position) return null;
  const provider = compactUpper(experience.providerLabel, 24);
  const contentType = compactUpper(experience.contentType, 24);
  const proximity = distanceLabel(experience.distanceM);
  const creator = compactUpper(experience.creator, 28);
  const sample = isSampleArRecord(experience);
  const timing = TIMING_LABELS[arExperienceTiming(experience, now)];
  const details = [
    sample
      ? 'SAMPLE DATA · NOT LIVE'
      : [provider, contentType].filter(Boolean).join(' · '),
    [proximity, creator].filter(Boolean).join(' · '),
    timing,
  ].filter(Boolean);
  return {
    id: `${experience.providerId}:${experience.id}`,
    position,
    variant: 'card',
    title: experience.title,
    details,
    accent,
    priority: Math.max(0, 1_000_000 - Math.round(experience.distanceM || 0)),
    collisionGroup: 'ambient-card',
    paintLane: 'ambient-card',
    interactive: true,
    accessibilityLabel: `Show details for ${experience.title} from ${experience.providerLabel}${sample ? ', sample data' : ''}`,
    activate: () => select(experience) !== false,
    anchorRadiusPx: 8,
    minAnchorGapPx: 5,
    verticalOnly: true,
    placement: 'above',
    gapPx: 10,
    edgeFade: 'keyhole',
    horizonCull: true,
    terrainOcclusion: false,
    maxDistance: 20_000_000,
    distanceScale: {
      near: 500,
      nearValue: 1.08,
      far: 20_000_000,
      farValue: 0.82,
    },
    altitudeFadeStart: 1_000_000,
    altitudeFadeEnd: 3_000_000,
  };
}

export function launchArExperience(experience) {
  const target = safeLaunchUrl(experience?.launchUrl || experience?.sourceUrl, {
    allowArpoiseDeepLink:
      experience?.providerId === 'arpoise' &&
      experience?.protocol === 'arpoise',
  });
  if (!target || typeof window === 'undefined') return false;
  const protocol = new URL(target).protocol;
  if (protocol === 'arpoisedeeplink:') {
    window.location.assign(target);
    return true;
  }
  window.open(target, '_blank', 'noopener,noreferrer');
  return true;
}

function defaultQueryResolver(viewer) {
  const camera = viewer?.camera;
  if (!camera) return null;
  const canvas = viewer.scene?.canvas;
  const center = new Cesium.Cartesian2(
    (Number(canvas?.clientWidth) || Number(canvas?.width) || 1) / 2,
    (Number(canvas?.clientHeight) || Number(canvas?.height) || 1) / 2,
  );
  let cartographic = null;
  try {
    const picked = camera.pickEllipsoid?.(center, Cesium.Ellipsoid.WGS84);
    if (picked) cartographic = Cesium.Cartographic.fromCartesian(picked);
  } catch {
    // Fall through to the camera subpoint when center picking is unavailable.
  }
  cartographic ||= camera.positionCartographic || null;
  if (!cartographic) return null;
  const lat = Cesium.Math.toDegrees(cartographic.latitude);
  const lon = Cesium.Math.toDegrees(cartographic.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const height = Math.max(0, Number(camera.positionCartographic?.height) || 0);
  return {
    lat: Math.round(lat * 1_000_000) / 1_000_000,
    lon: Math.round(lon * 1_000_000) / 1_000_000,
    radiusM: Math.round(
      Math.max(1_500, Math.min(100_000, height * 0.5 || 5_000)),
    ),
    tooHigh: height > AR_MAX_SEARCH_HEIGHT_M,
  };
}

/**
 * Whether a new camera stop is still well inside the last search. `reachM` is
 * how far the providers looked, which can be far less than the view's radius.
 */
export function isSameArSearch(previous, next, reachM = previous?.radiusM) {
  if (!previous || !next) return false;
  if (Math.abs(next.radiusM - previous.radiusM) > previous.radiusM * 0.2)
    return false;
  const metersPerDegree = 111_320;
  const north = (next.lat - previous.lat) * metersPerDegree;
  let lonDelta = Math.abs(next.lon - previous.lon);
  if (lonDelta > 180) lonDelta = 360 - lonDelta;
  const east =
    lonDelta * metersPerDegree * Math.cos((previous.lat * Math.PI) / 180);
  return Math.hypot(north, east) <= Math.min(previous.radiusM, reachM) * 0.1;
}

async function defaultFetchJson(url, { signal } = {}) {
  const response = await fetch(url, { signal, cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (response.ok) return payload;
  const error = new Error(
    payload?.error || `AR content request returned HTTP ${response.status}`,
  );
  error.status = response.status;
  error.retryInSec =
    finiteNumber(payload?.retryInSec) ??
    finiteNumber(response.headers?.get?.('retry-after'));
  throw error;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function providerCredit(provider) {
  const label = escapeHtml(provider.attribution || provider.label);
  const linked = provider.website
    ? `<a href="${escapeHtml(provider.website)}" target="_blank" rel="noopener">${label}</a>`
    : label;
  const protocol =
    provider.protocol === 'oscp' ? ' via Open AR Cloud OSCP' : '';
  return {
    key: `ar-provider:${provider.id}`,
    html: `AR experiences: ${linked}${protocol}`,
  };
}

export function createArExperiencesLayer({
  queryResolver = defaultQueryResolver,
  fetchJson = defaultFetchJson,
  overlayHost = DEFAULT_OVERLAY_HOST,
  handlerFactory = (viewer) =>
    new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas),
  launch = launchArExperience,
  now = Date.now,
  setTimer = (callback, delay) => setTimeout(callback, delay),
  clearTimer = (timer) => clearTimeout(timer),
} = {}) {
  let viewer = null;
  let dataSource = null;
  let enabled = false;
  let providers = [];
  let experiences = [];
  let providerSelection = DEFAULT_AR_PROVIDER_SELECTION;
  let includePast = DEFAULT_AR_INCLUDE_PAST;
  let includeUpcoming = DEFAULT_AR_INCLUDE_UPCOMING;
  let nearbyOnly = DEFAULT_AR_NEARBY_ONLY;
  let lastUpdate = null;
  let loading = false;
  let error = null;
  let degraded = false;
  let stale = false;
  let available = true;
  let source = 'AR providers';
  let handler = null;
  let removeMoveEnd = null;
  let requestController = null;
  let requestGeneration = 0;
  let rowControlsListener = null;
  let renderFingerprint = '';
  let lastQuery = null;
  let tooHigh = false;
  let hidden = {};
  let shownByProvider = new Map();
  let sampleCount = 0;
  // `retryAt` is shown to the user. `blockedUntil` also holds back every search,
  // which only this server's own limit does; one slow provider never stops the
  // others.
  let retryAt = 0;
  let blockedUntil = 0;
  let retryTimer = null;
  let moveTimer = null;
  let selected = null;
  let selectionListener = null;
  let requestFailed = false;
  let managedRefresh = null;
  const experienceByEntityId = new Map();
  const experienceByOverlayId = new Map();

  function selectedIds() {
    return new Set(resolveSelectedArProviderIds(providerSelection, providers));
  }

  function clearRetry() {
    if (retryTimer !== null) clearTimer(retryTimer);
    retryTimer = null;
    retryAt = 0;
    blockedUntil = 0;
  }

  function retryInSec() {
    return retryAt > 0
      ? Math.max(0, Math.ceil((retryAt - now()) / 1000))
      : null;
  }

  /**
   * Searches this layer starts by itself go through the layer manager when it
   * is attached. The manager keeps its own record of the last failure, so a
   * private retry that worked would leave the old error on the row.
   */
  function search() {
    if (!managedRefresh) return void update(viewer);
    requestController?.abort();
    void Promise.resolve(managedRefresh()).catch(() => {});
  }

  function selectedReachM() {
    const ids = selectedIds();
    return Math.min(
      ...providers
        .filter(({ id }) => ids.has(id))
        .map(({ effectiveRadiusM }) => effectiveRadiusM ?? Infinity),
    );
  }

  /** Count down once a second so the row stays true, then search again. */
  function scheduleRetry(seconds, { block = false } = {}) {
    clearRetry();
    if (!enabled || !(seconds > 0)) return;
    retryAt = now() + Math.min(MAX_AUTO_RETRY_SEC, seconds) * 1000;
    if (block) blockedUntil = retryAt;
    const tick = () => {
      retryTimer = null;
      if (!enabled) return;
      if (retryAt - now() <= 0) {
        clearRetry();
        search();
        return;
      }
      rowControlsListener?.();
      retryTimer = setTimer(tick, Math.min(1000, retryAt - now()));
    };
    retryTimer = setTimer(tick, Math.min(1000, retryAt - now()));
  }

  function clearMoveTimer() {
    if (moveTimer !== null) clearTimer(moveTimer);
    moveTimer = null;
  }

  /** A camera stop searches again only when it left the last search behind. */
  function onCameraStop() {
    if (!enabled) return;
    clearMoveTimer();
    moveTimer = setTimer(() => {
      moveTimer = null;
      if (!enabled) return;
      const query = queryResolver(viewer);
      if (
        query &&
        !query.tooHigh &&
        !tooHigh &&
        !error &&
        isSameArSearch(lastQuery, query, selectedReachM())
      )
        return;
      search();
    }, AR_MOVE_SETTLE_MS);
  }

  function notifySelection() {
    selectionListener?.(layer.getSelection());
  }

  function styleSelection() {
    for (const [entityId, experience] of experienceByEntityId) {
      const entity = dataSource?.entities.getById(entityId);
      if (!entity?.point) continue;
      const active = selected === experience;
      entity.point.pixelSize = active ? 17 : 10;
      entity.point.outlineWidth = active ? 3 : isSample(experience) ? 2 : 1;
    }
  }

  function select(experience) {
    if (!enabled || !experience) return false;
    selected = experience;
    styleSelection();
    governorRequestRender('ar-experiences-select');
    notifySelection();
    return true;
  }

  function clearSelection() {
    if (!selected) return false;
    selected = null;
    styleSelection();
    governorRequestRender('ar-experiences-select');
    notifySelection();
    return true;
  }

  function providerOf(experience) {
    return providers.find(({ id }) => id === experience?.providerId) || null;
  }

  function isSample(experience) {
    return (
      isSampleArRecord(experience) || isSampleArRecord(providerOf(experience))
    );
  }

  function hiddenTotal() {
    return Object.values(hidden).reduce((sum, count) => sum + count, 0);
  }

  function visualFingerprint(nextProviders, nextExperiences) {
    const at = now();
    return JSON.stringify({
      timing: nextExperiences.map((entry) => arExperienceTiming(entry, at)),
      providers: nextProviders.map(
        ({ id, label, color, configured, enabled }) => ({
          id,
          label,
          color,
          configured,
          enabled,
        }),
      ),
      experiences: nextExperiences,
    });
  }

  function render() {
    if (!dataSource) return;
    dataSource.entities.removeAll();
    experienceByEntityId.clear();
    experienceByOverlayId.clear();
    const filters = {
      selectedIds: selectedIds(),
      includePast,
      includeUpcoming,
      nearbyOnly,
      nowMs: now(),
    };
    const entries = [];
    const selectedKey = selected && `${selected.providerId}:${selected.id}`;
    let nextSelected = null;
    hidden = {};
    shownByProvider = new Map();
    sampleCount = 0;
    for (const experience of experiences) {
      const reason = arHiddenReason(experience, filters);
      if (reason) {
        hidden[reason] = (hidden[reason] || 0) + 1;
        continue;
      }
      const provider = providerOf(experience);
      if (!provider) continue;
      const sample = isSample(experience);
      if (sample) sampleCount += 1;
      shownByProvider.set(
        provider.id,
        (shownByProvider.get(provider.id) || 0) + 1,
      );
      if (`${experience.providerId}:${experience.id}` === selectedKey)
        nextSelected = experience;
      const position = Cesium.Cartesian3.fromDegrees(
        experience.lon,
        experience.lat,
        experience.altitudeM || 0,
      );
      const entityId = `ar-experience:${experience.providerId}:${experience.id}`;
      const color = colorFromCss(provider.color);
      dataSource.entities.add({
        id: entityId,
        position,
        point: {
          pixelSize: 10,
          // Sample places are hollow rings, so they never read as live dots.
          color: color.withAlpha(sample ? 0.12 : 0.92),
          outlineColor: sample
            ? color.withAlpha(0.95)
            : Cesium.Color.WHITE.withAlpha(0.78),
          outlineWidth: sample ? 2 : 1,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          heightReference:
            experience.altitudeM === null
              ? Cesium.HeightReference.CLAMP_TO_GROUND
              : Cesium.HeightReference.NONE,
        },
        properties: {
          layerId: AR_EXPERIENCES_LAYER_ID,
          providerId: experience.providerId,
          experienceId: experience.id,
          name: experience.title,
        },
      });
      experienceByEntityId.set(entityId, experience);
      const entry = createArOverlayEntry(experience, position, {
        accent: provider.color,
        select,
        now: filters.nowMs,
      });
      if (entry) {
        entries.push(entry);
        experienceByOverlayId.set(entry.id, experience);
      }
    }
    if (enabled) {
      overlayHost.setEntries(AR_OVERLAY_SOURCE_ID, entries, {
        cohortLimit: AR_OVERLAY_COHORT_LIMIT,
        collisionCapacity: AR_OVERLAY_COLLISION_CAPACITY,
        moving: false,
      });
    }
    if (selected) {
      selected = nextSelected;
      styleSelection();
      notifySelection();
    }
    governorRequestRender('ar-experiences-render');
  }

  function installInteraction() {
    if (handler || !viewer) return;
    handler = handlerFactory(viewer);
    handler.setInputAction((click) => {
      if (!enabled) return;
      const pickedId = resolvePickId(viewer.scene?.pick?.(click.position));
      let experience = pickedId
        ? experienceByEntityId.get(String(pickedId))
        : null;
      if (!experience) {
        const hit = overlayHost.hitTest?.(
          click.position?.x,
          click.position?.y,
          {
            sourceId: AR_OVERLAY_SOURCE_ID,
          },
        );
        experience = hit ? experienceByOverlayId.get(hit.entryId) : null;
      }
      if (experience) select(experience);
      else if (!pickedId) clearSelection();
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  }

  function registerCredits() {
    for (const provider of providers) {
      if (providerAvailable(provider))
        registerDynamicCredit(viewer, providerCredit(provider));
    }
  }

  function sourceLabel() {
    const active = providers.filter((provider) =>
      selectedIds().has(provider.id),
    );
    if (active.length === 1) return active[0].label;
    if (active.length > 1) return `${active.length} AR providers`;
    return 'AR providers';
  }

  async function update(targetViewer = viewer, { signal } = {}) {
    requestController?.abort();
    requestController = null;
    const generation = ++requestGeneration;
    // This server asked for a pause. Filters still apply to what is loaded, and
    // the scheduled retry reads the newest view and filters.
    if (blockedUntil > now()) {
      loading = false;
      rowControlsListener?.();
      return true;
    }
    const query = queryResolver(targetViewer);
    if (!query) {
      loading = false;
      error = 'Map center is unavailable';
      available = false;
      rowControlsListener?.();
      return true;
    }
    tooHigh = query.tooHigh === true;
    if (tooHigh) {
      clearRetry();
      loading = false;
      error = null;
      available = true;
      rowControlsListener?.();
      return true;
    }
    clearRetry();
    const controller = new AbortController();
    requestController = controller;
    const forwardAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener?.('abort', forwardAbort, { once: true });
    loading = true;
    error = null;
    rowControlsListener?.();
    try {
      const params = new URLSearchParams({
        lat: String(query.lat),
        lon: String(query.lon),
        radiusM: String(query.radiusM),
        providers: providerSelection,
        // Ended records come too, so the row can say how many Past is hiding.
        includePast: '1',
      });
      const payload = await fetchJson(`/api/ar-content?${params}`, {
        signal: controller.signal,
      });
      if (generation !== requestGeneration || controller.signal.aborted)
        return true;
      const nextProviders = (
        Array.isArray(payload?.providers) ? payload.providers : []
      )
        .map(normalizeProvider)
        .filter(Boolean);
      const nextExperiences = (
        Array.isArray(payload?.experiences) ? payload.experiences : []
      )
        .map(normalizeArExperience)
        .filter(Boolean)
        // Entity ids must be unique, so a provider's repeats are dropped.
        .filter(
          (
            (seen) =>
            ({ providerId, id }) => {
              const key = `${providerId}:${id}`;
              return !seen.has(key) && Boolean(seen.add(key));
            }
          )(new Set()),
        );
      const nextFingerprint = visualFingerprint(nextProviders, nextExperiences);
      providers = nextProviders;
      experiences = nextExperiences;
      lastQuery = query;
      registerCredits();
      if (nextFingerprint !== renderFingerprint) {
        renderFingerprint = nextFingerprint;
        render();
      }
      const selected = selectedIds();
      const selectedProviders = providers.filter((provider) =>
        selected.has(provider.id),
      );
      const failures = selectedProviders.filter(({ status }) =>
        ['error', 'rate-limited'].includes(status),
      );
      const staleProviders = selectedProviders.filter(
        (provider) => provider.status === 'stale',
      );
      const providerIssues = [...failures, ...staleProviders];
      const configured = providers.some(providerAvailable);
      const allFailed =
        selectedProviders.length > 0 &&
        failures.length === selectedProviders.length;
      available = configured && !allFailed;
      stale = staleProviders.length > 0;
      degraded = providerIssues.length > 0;
      error =
        providerIssues.length > 0
          ? providerIssues
              .map(
                (provider) =>
                  provider.error ||
                  `${provider.label} ${provider.status === 'stale' ? 'is using cached data' : 'is unavailable'}`,
              )
              .join(' · ')
          : configured
            ? null
            : 'No AR provider is set up on this server yet';
      source = sourceLabel();
      if (!stale && available) lastUpdate = now();
      requestFailed = false;
      if (selected) notifySelection();
      const waits = providerIssues
        .map((provider) => provider.retryInSec)
        .filter((seconds) => seconds > 0);
      if (waits.length > 0) scheduleRetry(Math.min(...waits));
      rowControlsListener?.();
      return true;
    } catch (caught) {
      if (controller.signal.aborted || caught?.name === 'AbortError')
        return true;
      error = cleanText(caught?.message, 180) || 'AR provider request failed';
      const staleAgeMs = Number.isFinite(lastUpdate)
        ? Math.max(0, now() - lastUpdate)
        : Number.POSITIVE_INFINITY;
      const retainStale =
        experiences.length > 0 && staleAgeMs <= MAX_STALE_EXPERIENCE_AGE_MS;
      if (!retainStale && experiences.length > 0) {
        experiences = [];
        renderFingerprint = visualFingerprint(providers, experiences);
        render();
      }
      degraded = retainStale;
      stale = retainStale;
      available = retainStale;
      requestFailed = true;
      if (selected) notifySelection();
      if (caught?.status === 429) {
        error = 'Too many searches in a row';
        scheduleRetry(caught.retryInSec > 0 ? caught.retryInSec : 5, {
          block: true,
        });
      }
      return true;
    } finally {
      signal?.removeEventListener?.('abort', forwardAbort);
      if (requestController === controller) requestController = null;
      if (generation === requestGeneration) {
        loading = false;
        rowControlsListener?.();
      }
    }
  }

  const layer = {
    id: AR_EXPERIENCES_LAYER_ID,
    name: 'AR Experiences',
    icon: '◇',
    source: 'AR providers',
    updateInterval: 120_000,

    init(targetViewer) {
      viewer = targetViewer;
      dataSource = new Cesium.CustomDataSource(AR_EXPERIENCES_LAYER_ID);
      dataSource.show = false;
      viewer.dataSources.add(dataSource);
      registerPickOwner(AR_EXPERIENCES_LAYER_ID, (pickedId) =>
        experienceByEntityId.has(String(pickedId)),
      );
      installInteraction();
      removeMoveEnd =
        viewer.camera?.moveEnd?.addEventListener?.(onCameraStop) || null;
      overlayHost.setVisible(AR_OVERLAY_SOURCE_ID, false);
      return true;
    },

    enable() {
      enabled = true;
      if (dataSource) dataSource.show = true;
      overlayHost.setVisible(AR_OVERLAY_SOURCE_ID, true);
      render();
      return true;
    },

    disable() {
      clearSelection();
      enabled = false;
      clearRetry();
      clearMoveTimer();
      requestController?.abort();
      if (dataSource) dataSource.show = false;
      overlayHost.clearSource(AR_OVERLAY_SOURCE_ID);
      overlayHost.setVisible(AR_OVERLAY_SOURCE_ID, false);
      return true;
    },

    update,

    destroy(targetViewer = viewer) {
      clearSelection();
      selectionListener = null;
      managedRefresh = null;
      enabled = false;
      clearRetry();
      clearMoveTimer();
      requestController?.abort();
      requestController = null;
      removeMoveEnd?.();
      removeMoveEnd = null;
      handler?.destroy?.();
      handler = null;
      unregisterPickOwner(AR_EXPERIENCES_LAYER_ID);
      overlayHost.clearSource(AR_OVERLAY_SOURCE_ID);
      overlayHost.setVisible(AR_OVERLAY_SOURCE_ID, false);
      if (dataSource) targetViewer?.dataSources?.remove?.(dataSource, true);
      dataSource = null;
      experienceByEntityId.clear();
      experienceByOverlayId.clear();
      providers = [];
      experiences = [];
      renderFingerprint = '';
      lastQuery = null;
      hidden = {};
      shownByProvider = new Map();
      sampleCount = 0;
      rowControlsListener = null;
      return true;
    },

    setParams(params = {}) {
      let shouldRefresh = false;
      let visibilityFilterChanged = false;
      if (Object.hasOwn(params, 'providers')) {
        const next = normalizeArProviderSelection(params.providers);
        if (next !== providerSelection) {
          providerSelection = next;
          shouldRefresh = true;
          visibilityFilterChanged = true;
        }
      }
      if (
        Object.hasOwn(params, 'includePast') &&
        typeof params.includePast === 'boolean'
      ) {
        if (params.includePast !== includePast) {
          includePast = params.includePast;
          shouldRefresh = true;
          visibilityFilterChanged = true;
        }
      }
      // These two filter what is already loaded, so they need no search.
      for (const [key, current, apply] of [
        ['includeUpcoming', includeUpcoming, (v) => (includeUpcoming = v)],
        ['nearbyOnly', nearbyOnly, (v) => (nearbyOnly = v)],
      ]) {
        if (typeof params[key] !== 'boolean' || params[key] === current)
          continue;
        apply(params[key]);
        visibilityFilterChanged = true;
      }
      if (!visibilityFilterChanged) return true;
      render();
      rowControlsListener?.();
      if (enabled && shouldRefresh) search();
      return true;
    },

    getParams() {
      return {
        providers: providerSelection,
        includePast,
        includeUpcoming,
        nearbyOnly,
      };
    },

    /** The detail card's content, or null when nothing is selected. */
    getSelection() {
      return selected
        ? describeArExperience(selected, {
            provider: providerOf(selected),
            nowMs: now(),
            stale:
              stale &&
              (requestFailed || providerOf(selected)?.status === 'stale'),
          })
        : null;
    },

    clearSelection,

    /** Open the selected experience. Only an explicit press calls this. */
    launchSelection() {
      if (!selected || isSample(selected)) return false;
      return launch(selected) !== false;
    },

    /** Let the layer manager run and record the searches this layer starts. */
    attachRefresh(refresh) {
      managedRefresh = typeof refresh === 'function' ? refresh : null;
    },

    setSelectionListener(listener) {
      selectionListener = typeof listener === 'function' ? listener : null;
    },

    getRowControls() {
      const shown = experienceByEntityId.size;
      const legend = providers
        .filter(({ id }) => shownByProvider.has(id))
        .map((provider) => ({
          label: provider.sample
            ? `${provider.label} (not live)`
            : provider.label,
          color: provider.color,
          count: shownByProvider.get(provider.id),
          blurb: provider.attribution || '',
        }));
      return {
        chips: createArProviderChips(
          providers,
          providerSelection,
          includePast,
          {
            includeUpcoming,
            nearbyOnly,
            canClear:
              hiddenTotal() > 0 ||
              nearbyOnly ||
              !includeUpcoming ||
              providerSelection !== DEFAULT_AR_PROVIDER_SELECTION,
          },
        ),
        legend: legend.length > 1 ? legend : [],
        info: describeArResultNote({
          sampleCount,
          shown,
          hidden,
          providers: providers.filter(({ id }) => selectedIds().has(id)),
          radiusM: lastQuery?.radiusM,
        }),
      };
    },

    setRowControlsListener(listener) {
      rowControlsListener = typeof listener === 'function' ? listener : null;
    },

    getStats() {
      const shown = experienceByEntityId.size;
      let guidance = null;
      if (tooHigh)
        guidance = {
          status: 'zoom-in',
          statusMessage: 'Zoom in to look for AR experiences.',
        };
      else if (!loading && !error && available && lastQuery) {
        const ids = selectedIds();
        const reaches = providers
          .filter(({ id }) => ids.has(id))
          .map(({ effectiveRadiusM }) => effectiveRadiusM)
          .filter(Number.isFinite);
        const statusMessage = describeArEmptyResult({
          shown,
          hidden,
          selectedCount: ids.size,
          radiusM: reaches.length ? Math.max(...reaches) : lastQuery.radiusM,
        });
        if (statusMessage) guidance = { status: 'empty', statusMessage };
      }
      const wait = retryInSec();
      return {
        count: experienceByEntityId.size,
        lastUpdate,
        source:
          sampleCount > 0 && sampleCount < shown
            ? `${source} (includes sample data)`
            : source,
        loading,
        degraded,
        stale,
        available,
        status: !available && !loading ? 'unavailable' : undefined,
        error,
        ...(guidance || {}),
        ...(wait === null ? {} : { retryInSec: wait }),
        ...(loading ? { loadingLabel: 'looking around the map center' } : {}),
        ...(shown > 0 && sampleCount === shown
          ? { mode: 'sim', coverage: 'sample data, not live' }
          : {}),
      };
    },
  };

  return layer;
}

const arExperiencesLayer = createArExperiencesLayer();

export default arExperiencesLayer;

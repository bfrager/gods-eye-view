import { formatNumber, t, tn } from '../../i18n/index.js';
import { arMark, arMarkerImage } from '../../data/arMarks.js';
import { spriteDrawOrder } from '../../data/spriteOrder.js';
import { createFloorPins, pinAnchor } from '../../data/floorPins.js';
import { inputFor } from '../../input/dispatcher.js';
import {
  SELECTED_CARD_SOURCE_OPTIONS,
  selectedCard,
} from '../../overlays/worldOverlayTokens.js';
import { heightsOf } from '../../queries/heights.js';
import { drawOf, findCamera, findFrame } from '../../render/rendererOf.js';
import { groundAtViewCentre } from '../../render/viewCentre.js';
import {
  arFacts,
  arInside,
  arMoreFacts,
  arTitle,
  arWarning,
  describeArExperience,
  formatArDistance,
} from './cards.js';
import {
  AR_ICON_STYLES,
  AR_NEAR_M,
  DEFAULT_AR_FILTERS,
  isSameArSearch,
  passesArFilters,
} from './records.js';
export * from './cards.js';
export * from './records.js';
export { createArExperiencesSource } from './source.js';

const LAYER_ID = 'ar-experiences';
const PICK_PREFIX = 'ar-experience:';
const MARKER_PX = 26;
const LISTED = 6;
/** Camera stops closer together than this share one search. */
const CAMERA_SETTLE_MS = 600;
const MIN_RADIUS_M = 1_500;
const MAX_RADIUS_M = 100_000;
/** Above this eye height the search covers too little of the view to mean much. */
const MAX_EYE_HEIGHT_M = 250_000;
/** Places a failed search leaves on the map go after this long. */
const MAX_SHOWN_AGE_MS = 15 * 60_000;
const ASKED = new Set(['ok', 'stale', 'error', 'rate-limited']);

/** Where to search: the ground at the view's centre, and how far round it. */
function viewQuery(viewer) {
  const pose = findCamera(viewer)?.pose();
  if (!pose || !Number.isFinite(pose.height)) return null;
  if (pose.height > MAX_EYE_HEIGHT_M) return { tooHigh: true };
  const at = groundAtViewCentre(viewer) ?? pose;
  if (!Number.isFinite(at.lat) || !Number.isFinite(at.lon)) return null;
  return {
    // About ten metres: a nudge of the camera shares the server's cache.
    lat: Number(at.lat.toFixed(4)),
    lon: Number(at.lon.toFixed(4)),
    radiusM: Math.round(
      Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, pose.height / 2)),
    ),
  };
}

/**
 * AR Experiences: places near the map centre where an AR app has something to
 * show, from every provider the server is set up to ask. A marker each, a card
 * on click, and a filter chip per provider.
 */
export function createArExperiencesLayer({
  source,
  overlayHost = null,
  picking = null,
  pointer = null,
  openExternal = null,
  openApp = null,
  // Whether an AR app's own link could open here: a phone or tablet.
  opensApps = () => false,
  credit = null,
  groundFloor = null,
  now = () => Date.now(),
  input = (viewer) => inputFor(viewer),
  queryOf = viewQuery,
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = (timer) => clearTimeout(timer),
} = {}) {
  if (typeof source?.getSnapshot !== 'function')
    throw new TypeError('AR experiences require a snapshot source');
  let _viewer = null;
  let _enabled = false;
  let _markers = null;
  let _manager = null;
  /** @type {{ invalidate: () => void } | null} the panels' handle, from init */
  let _panel = null;
  let _request = null;
  let _query = null;
  let _tooHigh = false;
  let _providers = [];
  let _records = [];
  let _shown = new Map();
  let _updatedAt = null;
  /** The whole search failing, as a function that words it; null when it worked. */
  let _failure = null;
  let _filters = { ...DEFAULT_AR_FILTERS };
  let _hiddenProviders = new Set();
  let _icons = AR_ICON_STYLES[0];
  let _selectedId = null;
  let _selectedTarget = null;
  let _removeClick = null;
  let _removeCamera = null;
  let _cameraTimer = null;
  let _retryTimer = null;
  let _retryAt = null;
  /** Until then this server refuses every search, not one provider. */
  let _blockedUntil = 0;

  const notifyRow = () => _panel?.invalidate();
  const requestRender = () => {
    if (_viewer) findFrame(_viewer)?.requestRender(LAYER_ID);
  };

  /** Markers stand on the ground: drawn again when its height arrives. */
  const floors = createFloorPins({
    groundFloor,
    redraw: () => draw(),
    live: () => _enabled && _markers !== null,
  });

  const asked = () => _providers.filter(({ status }) => ASKED.has(status));
  const ready = () =>
    _providers.filter(
      ({ status }) => status !== 'off' && status !== 'unconfigured',
    );
  const isHidden = ({ id }) => _hiddenProviders.has(id);
  const reachOf = ({ maxRadiusM }) => Math.min(_query.radiusM, maxRadiusM);

  // ---- the map -------------------------------------------------------------
  function draw() {
    const at = now();
    _shown = new Map(
      _records
        .filter(
          (record) =>
            !isHidden(record.provider) && passesArFilters(record, _filters, at),
        )
        .map((record) => [record.id, record]),
    );
    const images = new Map();
    const items = [];
    floors.begin();
    // Nearest last, so the nearest draws on top.
    for (const record of [..._shown.values()].sort(
      (a, b) => b.distanceM - a.distanceM,
    )) {
      const { id, provider, lat, lon } = record;
      const ground = floors.place(lat, lon);
      if (!ground) continue;
      const mark = _icons === 'content' ? arMark(record) : 'model';
      const look = `${provider.id}:${mark}`;
      if (!images.has(look)) images.set(look, arMarkerImage(provider, mark));
      items.push({
        id: `${PICK_PREFIX}${id}`,
        pos: { lon, lat, height: ground.height },
        height: ground.clamp,
        floor: ground.floor,
        image: images.get(look),
        size: [MARKER_PX, MARKER_PX],
        disableDepthTest: Number.POSITIVE_INFINITY,
      });
    }
    _markers?.set(items);
    floors.warm();
    requestRender();
    if (_selectedId) publishCard();
    notifyRow();
  }

  // ---- the selected place --------------------------------------------------
  function openSelected() {
    if (!_selectedTarget) return false;
    if (/^https?:/i.test(_selectedTarget)) openExternal?.(_selectedTarget);
    else openApp?.(_selectedTarget);
    return true;
  }

  /** The place's ground, or the scene's own where no height was read for it. */
  const groundHeight = ({ lat, lon }) =>
    floors.peek(lat, lon)?.floor ?? heightsOf(_viewer).now({ lon, lat }) ?? 0;

  function publishCard() {
    const record = _shown.get(_selectedId);
    if (!record) return clearSelection();
    if (!overlayHost) return undefined;
    const { title, details, target } = describeArExperience(record, now(), {
      opensApps: opensApps(),
    });
    _selectedTarget = target;
    const card = selectedCard({
      id: `ar-experience-card:${record.id}`,
      interactive: Boolean(target),
      title,
      details,
      accent: record.provider.color,
      // At its marker as drawn, wherever the ground puts that.
      position: pinAnchor(
        () => _markers,
        `${PICK_PREFIX}${record.id}`,
        record.lon,
        record.lat,
        groundHeight(record),
      ),
    });
    if (target) {
      card.accessibilityLabel = t('Open {title} in {provider}', {
        title,
        provider: record.provider.label,
      });
      card.activate = openSelected;
    }
    overlayHost.setEntries(LAYER_ID, [card], SELECTED_CARD_SOURCE_OPTIONS);
    overlayHost.setVisible(LAYER_ID, true);
    return undefined;
  }

  function select(id) {
    if (!_shown.has(id)) return;
    _selectedId = id;
    publishCard();
    requestRender();
    notifyRow();
  }

  function clearSelection() {
    if (!_selectedId) return;
    _selectedId = null;
    _selectedTarget = null;
    overlayHost?.setEntries(LAYER_ID, [], SELECTED_CARD_SOURCE_OPTIONS);
    requestRender();
    notifyRow();
  }

  function pickedId(pickId) {
    if (typeof pickId !== 'string' || !pickId.startsWith(PICK_PREFIX))
      return null;
    const id = pickId.slice(PICK_PREFIX.length);
    return _shown.has(id) ? id : null;
  }

  function onClick(click) {
    if (pointer && !pointer.isPointerFree()) return;
    // A card painted on top takes the click, whatever is drawn under it.
    const card = picking.clickCard(click);
    if (card) {
      if (card.sourceId === LAYER_ID) openSelected();
      return;
    }
    const pickId = click.topHit
      ? (picking.resolvePickId(click.topHit) ?? null)
      : null;
    const id = pickedId(pickId);
    if (id) select(id);
    else if (!pickId || !picking.isOwnedByOtherLayer(LAYER_ID, pickId))
      clearSelection();
  }

  function listenForClicks() {
    if (!picking || !overlayHost || _removeClick) return;
    picking.registerPickOwner(
      LAYER_ID,
      (id) => typeof id === 'string' && id.startsWith(PICK_PREFIX),
    );
    let clicks = null;
    try {
      clicks = input(_viewer);
    } catch {
      // A viewer with no renderer input bound takes no clicks.
    }
    _removeClick = clicks?.onClick(onClick) ?? null;
  }

  // ---- searching -----------------------------------------------------------
  /** Through the manager, which keeps the row's record of the last refresh. */
  function search() {
    if (!_enabled) return;
    const run = _manager
      ? _manager.refreshLayer(LAYER_ID, { supersede: true })
      : layer.update();
    // `update` reports failures through getStats.
    Promise.resolve(run).catch(() => {});
  }

  function stopRetry() {
    clearTimer(_retryTimer);
    _retryTimer = null;
    _retryAt = null;
  }

  /** Search again after a pause, counting down on the row meanwhile. */
  function retryIn(seconds) {
    stopRetry();
    if (!_enabled) return;
    _retryAt = now() + seconds * 1000;
    const tick = () => {
      const left = _retryAt - now();
      if (left <= 0) {
        stopRetry();
        search();
        return;
      }
      _retryTimer = setTimer(tick, Math.min(1000, left));
      notifyRow();
    };
    tick();
  }

  function onCameraStop() {
    if (!_enabled) return;
    clearTimer(_cameraTimer);
    _cameraTimer = setTimer(() => {
      const next = queryOf(_viewer);
      if (!next) return;
      const reach = Math.min(
        Infinity,
        ...asked().map(({ maxRadiusM }) => maxRadiusM),
      );
      const same =
        Boolean(next.tooHigh) === _tooHigh &&
        (next.tooHigh || isSameArSearch(_query, next, reach));
      if (!same) search();
    }, CAMERA_SETTLE_MS);
  }

  function apply(snapshot, query) {
    _query = query;
    _providers = snapshot.providers;
    _records = snapshot.records;
    _updatedAt = now();
    _failure = null;
    for (const provider of asked()) credit?.(_viewer, provider);
    const waits = asked()
      .map(({ retryInSec }) => retryInSec)
      .filter(Boolean);
    if (waits.length) retryIn(Math.min(...waits));
    draw();
  }

  function fail(error) {
    if (error?.retryInSec) {
      _failure = () => t('Too many searches in a row');
      _blockedUntil = now() + error.retryInSec * 1000;
      retryIn(error.retryInSec);
    } else {
      _failure = () => t('AR search is unavailable');
      console.warn('[Data:AR Experiences] Search failed:', error);
    }
    if (_updatedAt !== null && now() - _updatedAt > MAX_SHOWN_AGE_MS) {
      _records = [];
      _updatedAt = null;
      draw();
    }
  }

  // ---- what the row says ---------------------------------------------------
  /** One provider's trouble in words, or null. */
  function trouble({ label, status }) {
    if (status === 'rate-limited')
      return t('{provider} asked for a pause', { provider: label });
    return status === 'error' || status === 'stale'
      ? t('{provider} didn’t answer', { provider: label })
      : null;
  }

  function emptyMessage() {
    if (ready().every(isHidden)) return t('Every AR provider is switched off');
    const hidden = _records.length;
    if (hidden)
      return tn(
        hidden,
        'Your filters hide {count} AR experience here',
        'Your filters hide {count} AR experiences here',
        { count: formatNumber(hidden) },
      );
    const reaches = asked()
      .filter(({ ownRange }) => !ownRange)
      .map(reachOf);
    return reaches.length
      ? t('No AR experiences within {distance} of the map centre', {
          distance: formatArDistance(Math.max(...reaches)),
        })
      : t('No AR experiences at the map centre');
  }

  function infoLine() {
    if (!_query) return '';
    const seen = asked().filter((provider) => !isHidden(provider));
    const short = seen.filter(
      (provider) => !provider.ownRange && reachOf(provider) < _query.radiusM,
    );
    const hidden = _records.length - _shown.size;
    return [
      seen.some(({ sample }) => sample) &&
        t('Sample places are made up, not live'),
      hidden > 0 &&
        _shown.size > 0 &&
        tn(hidden, '{count} hidden by filters', '{count} hidden by filters', {
          count: formatNumber(hidden),
        }),
      ...short.map((provider) =>
        t('{provider} looks up to {distance} round the map centre', {
          provider: provider.label,
          distance: formatArDistance(reachOf(provider)),
        }),
      ),
      ...seen
        .filter(({ ownRange }) => ownRange)
        .map(({ label }) =>
          t('{provider} lists a place only from inside its own range', {
            provider: label,
          }),
        ),
      ...seen
        .filter(({ truncated }) => truncated)
        .map(({ label }) =>
          t('{provider} has more here: the nearest are shown', {
            provider: label,
          }),
        ),
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function providerChip(provider) {
    const { id, label, color, status } = provider;
    const available = status !== 'off' && status !== 'unconfigured';
    const active = available && !isHidden(provider);
    return {
      id: `provider:${id}`,
      group: t('Providers'),
      label,
      active,
      disabled: !available,
      state: trouble(provider) ? 'error' : active ? 'active' : 'idle',
      ...(active
        ? {
            swatch: color,
            count: [..._shown.values()].filter((r) => r.provider.id === id)
              .length,
          }
        : {}),
      title:
        status === 'unconfigured'
          ? t('Not set up on this server')
          : status === 'off'
            ? t('Switched off on this server')
            : (trouble(provider) ?? label),
      params: { provider: id, on: !active },
    };
  }

  const filterChip = (key, label, title) => ({
    id: key,
    group: t('Show'),
    label,
    title,
    active: _filters[key],
    params: { [key]: !_filters[key] },
  });

  const layer = {
    id: LAYER_ID,
    name: 'AR Experiences',
    icon: '◈',
    source: 'AR providers',
    updateInterval: 120_000,

    attachDataManager(manager) {
      _manager = manager;
    },

    init(viewer, { panel = null } = {}) {
      if (_viewer)
        throw new Error('AR experiences layer is already initialized');
      _viewer = viewer;
      _panel = panel;
      _markers = drawOf(viewer).icons({
        id: `${LAYER_ID}:markers`,
        blend: 'translucent',
        drawOrder: spriteDrawOrder(LAYER_ID),
        // Markers skip the depth test so buildings do not hide them; this
        // hides the ones past the horizon.
        horizonCull: true,
        show: false,
      });
      _removeCamera = findCamera(viewer)?.on('moveEnd', onCameraStop) ?? null;
    },

    enable() {
      _enabled = true;
      if (_markers) _markers.show = true;
      listenForClicks();
      draw();
    },

    disable() {
      _enabled = false;
      _request?.abort();
      _request = null;
      stopRetry();
      clearTimer(_cameraTimer);
      if (_markers) _markers.show = false;
      _removeClick?.();
      _removeClick = null;
      picking?.unregisterPickOwner(LAYER_ID);
      clearSelection();
      requestRender();
    },

    /** Search the current view. Failures show on the row; none is thrown. */
    async update(_unused, { signal } = {}) {
      if (!_enabled || !_viewer) return false;
      _request?.abort();
      _request = null;
      if (_blockedUntil > now()) return true;
      const query = queryOf(_viewer);
      _tooHigh = Boolean(query?.tooHigh);
      if (!query || _tooHigh) {
        // Not this view's to search. What was found stays where it is.
        stopRetry();
        _failure = null;
        notifyRow();
        return true;
      }
      stopRetry();
      const request = new AbortController();
      _request = request;
      const forward = () => request.abort(signal.reason);
      signal?.addEventListener('abort', forward, { once: true });
      if (signal?.aborted) forward();
      notifyRow();
      try {
        const snapshot = await source.getSnapshot(
          { ...query, skip: [..._hiddenProviders] },
          { signal: request.signal },
        );
        if (_request === request && !request.signal.aborted)
          apply(snapshot, query);
      } catch (error) {
        if (_request === request && !request.signal.aborted) fail(error);
      } finally {
        signal?.removeEventListener('abort', forward);
        if (_request === request) _request = null;
        notifyRow();
      }
      return true;
    },

    destroy() {
      layer.disable();
      _removeCamera?.();
      _removeCamera = null;
      _markers?.dispose();
      _markers = null;
      _records = [];
      _providers = [];
      _shown = new Map();
      _query = null;
      _updatedAt = null;
      _failure = null;
      _blockedUntil = 0;
      _viewer = null;
      _panel = null;
    },

    /** What a share link keeps. Providers differ by server, so they are not. */
    getParams() {
      return { ..._filters, icons: _icons };
    },

    setParams(params = {}) {
      if (typeof params.select === 'string') {
        select(params.select);
        return true;
      }
      let searchAgain = false;
      if (typeof params.provider === 'string') {
        if (params.on === false) _hiddenProviders.add(params.provider);
        else searchAgain = _hiddenProviders.delete(params.provider);
      }
      if (params.allProviders === true && _hiddenProviders.size) {
        _hiddenProviders = new Set();
        searchAgain = true;
      }
      for (const key of Object.keys(DEFAULT_AR_FILTERS))
        if (typeof params[key] === 'boolean')
          _filters = { ..._filters, [key]: params[key] };
      if (AR_ICON_STYLES.includes(params.icons)) _icons = params.icons;
      draw();
      if (searchAgain) search();
      return true;
    },

    getRowControls() {
      const filtered =
        _records.length > _shown.size ||
        ready().some(isHidden) ||
        _filters.near ||
        !_filters.upcoming;
      const nearest = [..._shown.values()]
        .sort((a, b) => a.distanceM - b.distanceM)
        .slice(0, LISTED);
      return {
        chips: [
          ..._providers.map(providerChip),
          filterChip(
            'past',
            t('Past'),
            t('Show AR experiences that have ended'),
          ),
          filterChip(
            'upcoming',
            t('Upcoming'),
            t('Show AR experiences that have not opened yet'),
          ),
          filterChip(
            'near',
            t('Within {distance}', { distance: formatArDistance(AR_NEAR_M) }),
            t('Show only AR experiences near the map centre'),
          ),
          ...(filtered
            ? [
                {
                  id: 'clear-filters',
                  label: t('Clear filters'),
                  action: true,
                  params: {
                    allProviders: true,
                    past: true,
                    upcoming: true,
                    near: false,
                  },
                },
              ]
            : []),
        ],
        segmented: {
          id: 'ar-icons',
          label: t('Icons'),
          ariaLabel: t('What the AR markers show'),
          options: [
            {
              id: 'ar-icons-content',
              label: t('By content'),
              title: t('A symbol for what each AR experience holds'),
              active: _icons === 'content',
              params: { icons: 'content' },
            },
            {
              id: 'ar-icons-generic',
              label: t('Generic'),
              title: t('The same cube for every AR experience'),
              active: _icons === 'generic',
              params: { icons: 'generic' },
            },
          ],
        },
        list: {
          ariaLabel: t('Nearest AR experiences'),
          items: nearest.map((record) => ({
            id: record.id,
            lead: formatArDistance(record.distanceM),
            text: arTitle(record),
            swatch: record.provider.color,
            active: record.id === _selectedId,
            params: { select: record.id },
          })),
        },
        info: infoLine(),
      };
    },

    getStats() {
      const seen = asked().filter((provider) => !isHidden(provider));
      const troubled = seen.filter(trouble);
      const loading = _request !== null;
      const failed =
        _failure !== null ||
        (seen.length > 0 &&
          seen.every(({ status }) =>
            ['error', 'rate-limited'].includes(status),
          ));
      const stats = {
        count: _shown.size,
        lastUpdate: _updatedAt,
        loading,
        stale:
          _records.length > 0 &&
          (_failure !== null || seen.some(({ status }) => status === 'stale')),
        error:
          _failure?.() ??
          (troubled.length ? troubled.map(trouble).join(' · ') : null),
        ...(_retryAt === null
          ? {}
          : { retryInSec: Math.max(1, Math.ceil((_retryAt - now()) / 1000)) }),
      };
      if (_tooHigh)
        return {
          ...stats,
          error: null,
          status: 'zoom-in',
          statusMessage: t('Zoom in to look for AR experiences'),
        };
      if (failed && !_shown.size) return { ...stats, status: 'unavailable' };
      if (_updatedAt !== null && !ready().length)
        return {
          ...stats,
          status: 'unavailable',
          error: t('No AR provider is set up on this server'),
        };
      if (!loading && !stats.error && _query && !_shown.size)
        return { ...stats, status: 'empty', statusMessage: emptyMessage() };
      return stats;
    },

    /** Context rows and the item card use the place's id, without the prefix. */
    recordIdForPick: pickedId,

    /** The places on the map as plain objects, for the item card and tools. */
    getAnalystRecords(maxCount = 2000) {
      if (!_enabled) return [];
      const at = now();
      return [..._shown.values()].slice(0, maxCount).map((record) => ({
        id: record.id,
        title: arTitle(record),
        source: record.provider.label,
        lat: record.lat,
        lon: record.lon,
        ...(record.description ? { description: record.description } : {}),
        ...(record.link ? { sourceLink: record.link } : {}),
        ...(arWarning(record) ? { warning: arWarning(record) } : {}),
        ...Object.fromEntries(
          arInside(record).map(({ field, value }) => [field, value]),
        ),
        arMark: arMark(record),
        details: [...arFacts(record, at), ...arMoreFacts(record)],
      }));
    },
  };
  return layer;
}

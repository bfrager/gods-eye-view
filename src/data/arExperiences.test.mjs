import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createArExperiencesLayer,
  createArOverlayEntry,
  createArProviderChips,
  normalizeArExperience,
  resolveSelectedArProviderIds,
  toggleArProviderSelection,
} from './arExperiences.js';
import { LayerLifecycle } from './lifecycle.js';

const PROVIDERS = Object.freeze([
  { id: 'geoverse', label: 'Geoverse', enabled: true, configured: true, color: '#44d7b6' },
  { id: 'meshmap', label: 'MeshMap', enabled: true, configured: true, color: '#8b7cff' },
  { id: 'arpoise', label: 'ARpoise', enabled: false, configured: true, color: '#ffb347', reason: 'Awaiting maintainer confirmation' },
  { id: 'oscp:city-lab', label: 'City Lab AR', enabled: true, configured: true, protocol: 'oscp', color: '#4aa8ff' },
]);

const EXPERIENCES = Object.freeze([
  {
    id: 'geo-1',
    providerId: 'geoverse',
    providerLabel: 'Geoverse',
    protocol: 'geoverse',
    title: 'Valencia Mural',
    description: '',
    creator: 'Creator',
    lat: 37.7599,
    lon: -122.4148,
    altitudeM: 2,
    distanceM: 40,
    contentType: 'GXP',
    launchUrl: 'https://geoverse.example/e/geo-1',
    sourceUrl: 'https://geoverse.example/e/geo-1',
    updatedAt: null,
    startsAt: null,
    endsAt: null,
    attribution: 'Geoverse',
  },
  {
    id: 'mesh-1',
    providerId: 'meshmap',
    providerLabel: 'MeshMap',
    protocol: 'meshmap',
    title: 'Wilderlands Portal',
    description: '',
    creator: null,
    lat: 37.76,
    lon: -122.415,
    altitudeM: 0,
    distanceM: 55,
    contentType: 'URL',
    launchUrl: 'https://play.meshmap.example/wilderlands',
    sourceUrl: 'https://play.meshmap.example/wilderlands',
    updatedAt: '2026-08-01T12:00:00.000Z',
    startsAt: null,
    endsAt: null,
    attribution: 'MeshMap',
  },
]);

test('provider selections support all, none, and individual source filters', () => {
  assert.deepEqual(resolveSelectedArProviderIds('all', PROVIDERS), [
    'geoverse',
    'meshmap',
    'oscp:city-lab',
  ]);
  assert.equal(toggleArProviderSelection('all', 'meshmap', PROVIDERS), 'geoverse,oscp:city-lab');
  assert.equal(toggleArProviderSelection('geoverse', 'meshmap', PROVIDERS), 'geoverse,meshmap');
  assert.equal(toggleArProviderSelection('geoverse,meshmap', 'oscp:city-lab', PROVIDERS), 'all');
  assert.equal(toggleArProviderSelection('geoverse', 'geoverse', PROVIDERS), 'none');
});

test('provider chips are independent, preserve OSCP operator identity, and expose past filter', () => {
  const chips = createArProviderChips(PROVIDERS, 'geoverse,oscp:city-lab', false);

  assert.deepEqual(chips.map(({ id, active, disabled }) => ({ id, active, disabled })), [
    { id: 'provider:geoverse', active: true, disabled: false },
    { id: 'provider:meshmap', active: false, disabled: false },
    { id: 'provider:arpoise', active: false, disabled: true },
    { id: 'provider:oscp:city-lab', active: true, disabled: false },
    { id: 'include-past', active: false, disabled: false },
  ]);
  assert.equal(chips[3].label, 'City Lab AR');
  assert.deepEqual(chips[1].params, { providers: 'all' });
  assert.deepEqual(chips.at(-1).params, { includePast: true });
});

test('experience normalization rejects invalid coordinates and unsafe launch URLs', () => {
  assert.equal(normalizeArExperience({ ...EXPERIENCES[0], lat: 120 }), null);
  assert.equal(normalizeArExperience({ ...EXPERIENCES[0], launchUrl: 'javascript:alert(1)' }).launchUrl, null);
  assert.equal(
    normalizeArExperience({
      ...EXPERIENCES[0],
      launchUrl: 'arpoisedeeplink://DeeplinkLayer?Default-Test',
    }).launchUrl,
    null,
  );
  assert.equal(
    normalizeArExperience({
      ...EXPERIENCES[0],
      providerId: 'arpoise',
      protocol: 'arpoise',
      launchUrl: 'arpoisedeeplink://DeeplinkLayer?Default-Test',
    }).launchUrl,
    'arpoisedeeplink://DeeplinkLayer?Default-Test',
  );
  assert.equal(
    normalizeArExperience({ ...EXPERIENCES[0], altitudeM: null }).altitudeM,
    null,
  );
  assert.equal(
    normalizeArExperience({ ...EXPERIENCES[0], altitudeM: '  ' }).altitudeM,
    null,
  );
});

test('overlay entries retain provider details and activation opens details, not the link', () => {
  const picked = [];
  const entry = createArOverlayEntry(
    normalizeArExperience(EXPERIENCES[0]),
    { x: 1, y: 2, z: 3 },
    { accent: '#44d7b6', select: (experience) => picked.push(experience.id) },
  );

  assert.equal(entry.title, 'Valencia Mural');
  assert.deepEqual(entry.details, ['GEOVERSE · GXP', '40 M FROM CENTER · CREATOR']);
  assert.match(entry.accessibilityLabel, /Geoverse/);
  assert.equal(picked.length, 0);
  assert.equal(entry.activate(), true);
  assert.deepEqual(picked, ['geo-1']);
});

test('layer fetches map-centered hotspots and republishes immediately when a source is filtered', async () => {
  const publications = [];
  const fetchUrls = [];
  const dataSources = [];
  const layer = createArExperiencesLayer({
    queryResolver: () => ({ lat: 37.7599, lon: -122.4148, radiusM: 5000 }),
    fetchJson: async (url) => {
      fetchUrls.push(String(url));
      return { providers: PROVIDERS, experiences: EXPERIENCES, query: { lat: 37.7599, lon: -122.4148, radiusM: 5000 } };
    },
    overlayHost: {
      setEntries(sourceId, entries, options) { publications.push({ sourceId, entries, options }); },
      setVisible() {},
      clearSource() {},
      hitTest() { return null; },
    },
    handlerFactory: () => ({ setInputAction() {}, destroy() {} }),
    launch: () => true,
  });
  const viewer = {
    dataSources: {
      add(source) { dataSources.push(source); return source; },
      remove(source) { dataSources.splice(dataSources.indexOf(source), 1); },
    },
    scene: { canvas: {} },
  };

  layer.init(viewer);
  layer.enable(viewer);
  assert.equal(await layer.update(viewer), true);
  assert.match(fetchUrls[0], /lat=37\.7599/);
  assert.match(fetchUrls[0], /providers=all/);
  assert.equal(publications.at(-1).entries.length, 2);
  const publicationCount = publications.length;
  assert.equal(await layer.update(viewer), true);
  assert.equal(publications.length, publicationCount, 'unchanged payload avoids Cesium rebuild');
  const fetchCount = fetchUrls.length;
  assert.equal(layer.setParams({ providers: 'all', includePast: false }), true);
  assert.equal(fetchUrls.length, fetchCount, 'unchanged params avoid a redundant refresh');

  assert.equal(layer.setParams({ providers: 'geoverse' }), true);
  assert.deepEqual(layer.getParams(), {
    providers: 'geoverse',
    includePast: false,
    includeUpcoming: true,
    nearbyOnly: false,
  });
  assert.equal(publications.at(-1).entries.length, 1);
  assert.equal(publications.at(-1).entries[0].id, 'geoverse:geo-1');
  assert.equal(dataSources[0].entities.values.length, 1);

  layer.destroy(viewer);
  assert.equal(dataSources.length, 0);
});

test('stale provider responses remain degraded without advancing the fresh update timestamp', async () => {
  let currentTime = 1_000;
  let requestCount = 0;
  const dataSources = [];
  const layer = createArExperiencesLayer({
    now: () => currentTime,
    queryResolver: () => ({ lat: 37.7599, lon: -122.4148, radiusM: 5000 }),
    fetchJson: async () => {
      requestCount += 1;
      return {
        providers: requestCount === 1
          ? PROVIDERS
          : PROVIDERS.map((provider) => (
            provider.id === 'geoverse'
              ? { ...provider, status: 'stale', error: 'Geoverse upstream timed out; using cached data' }
              : provider
          )),
        experiences: EXPERIENCES,
      };
    },
    overlayHost: {
      setEntries() {},
      setVisible() {},
      clearSource() {},
      hitTest() { return null; },
    },
    handlerFactory: () => ({ setInputAction() {}, destroy() {} }),
  });
  const viewer = {
    dataSources: {
      add(source) { dataSources.push(source); return source; },
      remove() {},
    },
    scene: { canvas: {} },
  };

  layer.init(viewer);
  layer.enable();
  await layer.update(viewer);
  assert.deepEqual(layer.getStats(), {
    count: 2,
    lastUpdate: 1_000,
    source: '3 AR providers',
    loading: false,
    degraded: false,
    stale: false,
    available: true,
    status: undefined,
    error: null,
  });

  currentTime = 2_000;
  await layer.update(viewer);
  const staleStats = layer.getStats();
  assert.equal(staleStats.lastUpdate, 1_000);
  assert.equal(staleStats.degraded, true);
  assert.equal(staleStats.stale, true);
  assert.match(staleStats.error, /using cached data/i);

  layer.destroy(viewer);
});

test('turning Past off immediately removes expired hotspots even when refresh fails', async () => {
  const publications = [];
  const dataSources = [];
  let requestCount = 0;
  let rejectRefresh;
  const expiredExperience = {
    ...EXPERIENCES[0],
    id: 'expired-geo',
    endsAt: '2026-01-01T00:00:00.000Z',
  };
  const currentExperience = {
    ...EXPERIENCES[1],
    endsAt: '2028-01-01T00:00:00.000Z',
  };
  const layer = createArExperiencesLayer({
    now: () => Date.parse('2027-01-01T00:00:00.000Z'),
    queryResolver: () => ({ lat: 37.7599, lon: -122.4148, radiusM: 5000 }),
    fetchJson: () => {
      requestCount += 1;
      if (requestCount === 1) {
        return Promise.resolve({
          providers: PROVIDERS,
          experiences: [expiredExperience, currentExperience],
        });
      }
      return new Promise((resolve, reject) => {
        rejectRefresh = reject;
      });
    },
    overlayHost: {
      setEntries(sourceId, entries) { publications.push({ sourceId, entries }); },
      setVisible() {},
      clearSource() {},
      hitTest() { return null; },
    },
    handlerFactory: () => ({ setInputAction() {}, destroy() {} }),
  });
  const viewer = {
    dataSources: {
      add(source) { dataSources.push(source); return source; },
      remove() {},
    },
    scene: { canvas: {} },
  };

  layer.setParams({ includePast: true });
  layer.init(viewer);
  layer.enable();
  await layer.update(viewer);
  assert.equal(publications.at(-1).entries.length, 2);
  assert.equal(dataSources[0].entities.values.length, 2);

  layer.setParams({ includePast: false });
  assert.equal(publications.at(-1).entries.length, 1);
  assert.equal(publications.at(-1).entries[0].id, 'meshmap:mesh-1');
  assert.equal(dataSources[0].entities.values.length, 1);

  rejectRefresh(new Error('Provider refresh failed'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(publications.at(-1).entries.length, 1);
  assert.equal(dataSources[0].entities.values.length, 1);
  assert.equal(layer.getStats().stale, true);

  layer.destroy(viewer);
});

test('invalid configured provider colors fall back without preventing rendering', async () => {
  const dataSources = [];
  const layer = createArExperiencesLayer({
    queryResolver: () => ({ lat: 37.7599, lon: -122.4148, radiusM: 5000 }),
    fetchJson: async () => ({
      providers: PROVIDERS.map((provider) => (
        provider.id === 'geoverse' ? { ...provider, color: 'definitely-not-a-color' } : provider
      )),
      experiences: [EXPERIENCES[0]],
    }),
    overlayHost: {
      setEntries() {},
      setVisible() {},
      clearSource() {},
      hitTest() { return null; },
    },
    handlerFactory: () => ({ setInputAction() {}, destroy() {} }),
  });
  const viewer = {
    dataSources: {
      add(source) { dataSources.push(source); return source; },
      remove() {},
    },
    scene: { canvas: {} },
  };

  layer.init(viewer);
  layer.enable();
  await layer.update(viewer);
  assert.equal(dataSources[0].entities.values.length, 1);
  assert.equal(layer.getStats().count, 1);
  assert.equal(layer.getStats().error, null);

  layer.destroy(viewer);
});

test('a centerless refresh invalidates an older request even when fetch ignores abort', async () => {
  const dataSources = [];
  const publications = [];
  let hasCenter = true;
  let resolveFetch;
  const layer = createArExperiencesLayer({
    queryResolver: () =>
      hasCenter
        ? { lat: 37.7599, lon: -122.4148, radiusM: 5000 }
        : null,
    fetchJson: () =>
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
    overlayHost: {
      setEntries(sourceId, entries) {
        publications.push({ sourceId, entries });
      },
      setVisible() {},
      clearSource() {},
      hitTest() {
        return null;
      },
    },
    handlerFactory: () => ({ setInputAction() {}, destroy() {} }),
  });
  const viewer = {
    dataSources: {
      add(source) {
        dataSources.push(source);
        return source;
      },
      remove() {},
    },
    scene: { canvas: {} },
  };

  layer.init(viewer);
  layer.enable();
  const olderUpdate = layer.update(viewer);
  await new Promise((resolve) => setImmediate(resolve));
  hasCenter = false;
  await layer.update(viewer);
  const publicationCount = publications.length;

  resolveFetch({ providers: PROVIDERS, experiences: EXPERIENCES });
  await olderUpdate;

  assert.equal(publications.length, publicationCount);
  assert.equal(dataSources[0].entities.values.length, 0);
  assert.equal(layer.getStats().loading, false);
  assert.equal(layer.getStats().available, false);
  assert.match(layer.getStats().error, /center is unavailable/i);
  layer.destroy(viewer);
});

test('failed refreshes expire displayed hotspots after fifteen minutes', async () => {
  const dataSources = [];
  let currentTime = 1_000;
  let requestCount = 0;
  const layer = createArExperiencesLayer({
    now: () => currentTime,
    queryResolver: () => ({ lat: 37.7599, lon: -122.4148, radiusM: 5000 }),
    fetchJson: async () => {
      requestCount += 1;
      if (requestCount === 1)
        return { providers: PROVIDERS, experiences: EXPERIENCES };
      throw new Error('AR endpoint unavailable');
    },
    overlayHost: {
      setEntries() {},
      setVisible() {},
      clearSource() {},
      hitTest() {
        return null;
      },
    },
    handlerFactory: () => ({ setInputAction() {}, destroy() {} }),
  });
  const viewer = {
    dataSources: {
      add(source) {
        dataSources.push(source);
        return source;
      },
      remove() {},
    },
    scene: { canvas: {} },
  };

  layer.init(viewer);
  layer.enable();
  await layer.update(viewer);
  assert.equal(layer.getStats().count, 2);

  currentTime += 15 * 60_000;
  await layer.update(viewer);
  assert.equal(layer.getStats().count, 2);
  assert.equal(layer.getStats().stale, true);

  currentTime += 1;
  await layer.update(viewer);
  assert.equal(layer.getStats().count, 0);
  assert.equal(dataSources[0].entities.values.length, 0);
  assert.equal(layer.getStats().stale, false);
  assert.equal(layer.getStats().available, false);
  assert.match(layer.getStats().error, /endpoint unavailable/i);
  layer.destroy(viewer);
});

const NOW = Date.parse('2027-01-10T12:00:00.000Z');
const DAY = 24 * 60 * 60_000;

/** A layer on a fake clock, with every provider answer supplied by the test. */
async function harness({ fetchJson, query, launch = () => true } = {}) {
  let current = NOW;
  let nextTimer = 1;
  const timers = new Map();
  const listeners = {};
  const layer = createArExperiencesLayer({
    now: () => current,
    queryResolver:
      query || (() => ({ lat: 37.7599, lon: -122.4148, radiusM: 5000 })),
    fetchJson,
    launch,
    setTimer: (callback, delay) => {
      const id = nextTimer++;
      timers.set(id, { callback, at: current + delay });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    overlayHost: {
      setEntries(_, entries) {
        listeners.entries = entries;
      },
      setVisible() {},
      clearSource() {},
      hitTest: () => listeners.hit || null,
    },
    handlerFactory: () => ({
      setInputAction(callback) {
        listeners.click = callback;
      },
      destroy() {},
    }),
  });
  const dataSources = [];
  const viewer = {
    dataSources: { add: (source) => dataSources.push(source), remove() {} },
    scene: { canvas: {}, pick: () => listeners.pick },
    camera: {
      moveEnd: {
        addEventListener(callback) {
          listeners.move = callback;
          return () => {};
        },
      },
    },
  };
  layer.init(viewer);
  layer.enable();
  await layer.update(viewer);
  return {
    layer,
    listeners,
    timers,
    entities: () => dataSources[0].entities.values,
    entries: () => listeners.entries,
    async advance(ms) {
      const end = current + ms;
      for (;;) {
        const due = [...timers]
          .filter(([, { at }]) => at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        current = Math.max(current, due[1].at);
        due[1].callback();
        await new Promise((resolve) => setImmediate(resolve));
      }
      current = end;
    },
  };
}

const answer =
  (experiences, providers = PROVIDERS) =>
  async () => ({ providers, experiences });

test('an empty result says why, and names the filters when they are the reason', async () => {
  const none = await harness({ fetchJson: answer([]) });
  assert.equal(none.layer.getStats().status, 'empty');
  assert.match(
    none.layer.getStats().statusMessage,
    /No AR experiences within 5 km of the map center/,
  );

  const ended = {
    ...EXPERIENCES[0],
    endsAt: new Date(NOW - DAY).toISOString(),
  };
  const filtered = await harness({ fetchJson: answer([ended]) });
  assert.match(
    filtered.layer.getStats().statusMessage,
    /filters hide 1 experience here/,
  );
  const clear = filtered.layer
    .getRowControls()
    .chips.find(({ id }) => id === 'clear-filters');
  filtered.layer.setParams(clear.params);
  assert.equal(filtered.layer.getStats().count, 1);
  assert.equal(filtered.layer.getStats().status, undefined);

  filtered.layer.setParams({ providers: 'none' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(
    filtered.layer.getStats().statusMessage,
    /Every provider is switched off/,
  );
});

test('no configured provider is unavailable with a reason, not silently empty', async () => {
  const { layer } = await harness({
    fetchJson: answer(
      [],
      PROVIDERS.map((provider) => ({ ...provider, enabled: false })),
    ),
  });
  assert.equal(layer.getStats().status, 'unavailable');
  assert.match(layer.getStats().error, /No AR provider is set up/);
});

test('Upcoming and Within 1 km filter loaded records without another search', async () => {
  let calls = 0;
  const h = await harness({
    fetchJson: async () => {
      calls += 1;
      return {
        providers: PROVIDERS,
        experiences: [
          EXPERIENCES[0],
          { ...EXPERIENCES[1], startsAt: new Date(NOW + DAY).toISOString() },
          { ...EXPERIENCES[1], id: 'far', distanceM: 4000 },
        ],
      };
    },
  });
  assert.equal(h.layer.getStats().count, 3);
  h.layer.setParams({ includeUpcoming: false });
  assert.deepEqual(
    h.entries().map(({ id }) => id),
    ['geoverse:geo-1', 'meshmap:far'],
  );
  h.layer.setParams({ nearbyOnly: true });
  assert.deepEqual(
    h.entries().map(({ id }) => id),
    ['geoverse:geo-1'],
  );
  assert.match(h.layer.getRowControls().info, /2 hidden by filters/);
  assert.equal(calls, 1);
});

test('a rate-limited search counts down, holds camera searches, then retries by itself', async () => {
  let calls = 0;
  const h = await harness({
    fetchJson: async () => {
      calls += 1;
      if (calls === 2) {
        throw Object.assign(new Error('Rate limit exceeded'), {
          status: 429,
          retryInSec: 5,
        });
      }
      return { providers: PROVIDERS, experiences: EXPERIENCES };
    },
  });
  await h.layer.update();
  assert.equal(h.layer.getStats().retryInSec, 5);
  assert.equal(h.layer.getStats().count, 2, 'loaded places stay on the map');
  assert.match(h.layer.getStats().error, /Too many searches/);

  h.listeners.move();
  await h.advance(2_000);
  await h.layer.update();
  assert.equal(calls, 2, 'nothing searches during the pause');
  assert.equal(h.layer.getStats().retryInSec, 3);

  await h.advance(3_000);
  assert.equal(calls, 3);
  assert.equal(h.layer.getStats().error, null);
  assert.equal(h.layer.getStats().retryInSec, undefined);
});

test('one rate-limited provider reports itself while the others keep searching', async () => {
  let calls = 0;
  const h = await harness({
    fetchJson: async () => {
      calls += 1;
      return {
        providers: PROVIDERS.map((provider) =>
          provider.id === 'meshmap'
            ? {
                ...provider,
                status: 'rate-limited',
                error: 'MeshMap asked us to slow down',
                retryInSec: 60,
              }
            : provider,
        ),
        experiences: [EXPERIENCES[0]],
      };
    },
  });
  assert.equal(h.layer.getStats().degraded, true);
  assert.equal(h.layer.getStats().available, true);
  assert.equal(h.layer.getStats().retryInSec, 60);
  await h.layer.update();
  assert.equal(calls, 2);
  h.layer.disable();
  assert.equal(h.timers.size, 0, 'switching the layer off cancels its retry');
});

test('every selected provider failing with nothing loaded is unavailable', async () => {
  const { layer } = await harness({
    fetchJson: answer(
      [],
      [
        {
          ...PROVIDERS[0],
          status: 'error',
          error: 'Geoverse returned HTTP 503',
        },
      ],
    ),
  });
  assert.equal(layer.getStats().status, 'unavailable');
  assert.equal(layer.getStats().lastUpdate, null);
});

test('small camera moves reuse the last search and larger ones search once', async () => {
  let calls = 0;
  let query = { lat: 37.7599, lon: -122.4148, radiusM: 5000 };
  const h = await harness({
    query: () => query,
    fetchJson: async () => {
      calls += 1;
      return { providers: PROVIDERS, experiences: EXPERIENCES };
    },
  });
  query = { ...query, lat: 37.7601 };
  h.listeners.move();
  await h.advance(1_000);
  assert.equal(calls, 1);
  query = { ...query, lat: 37.8 };
  h.listeners.move();
  await h.advance(100);
  h.listeners.move();
  await h.advance(1_000);
  assert.equal(calls, 2);
});

test('a view from far above asks for a closer look instead of searching', async () => {
  let calls = 0;
  const h = await harness({
    query: () => ({ lat: 0, lon: 0, radiusM: 100_000, tooHigh: true }),
    fetchJson: async () => {
      calls += 1;
      return { providers: PROVIDERS, experiences: [] };
    },
  });
  assert.equal(calls, 0);
  assert.equal(h.layer.getStats().status, 'zoom-in');
  assert.match(h.layer.getStats().statusMessage, /Zoom in/);
});

test('a click opens details, and only the explicit action opens the link', async () => {
  const launched = [];
  const selections = [];
  const h = await harness({
    fetchJson: answer(EXPERIENCES),
    launch: (experience) => launched.push(experience.id),
  });
  h.layer.setSelectionListener((selection) => selections.push(selection));
  h.listeners.pick = { id: 'ar-experience:geoverse:geo-1' };
  h.listeners.click({ position: { x: 1, y: 1 } });
  assert.deepEqual(launched, []);
  assert.equal(selections.at(-1).title, 'Valencia Mural');
  assert.equal(selections.at(-1).launch.label, 'Open in Geoverse');
  assert.match(selections.at(-1).launch.hint, /geoverse\.example/);
  assert.equal(h.entities()[0].point.pixelSize.getValue(), 17);
  assert.equal(h.layer.launchSelection(), true);
  assert.deepEqual(launched, ['geo-1']);

  h.layer.setParams({ providers: 'meshmap' });
  assert.equal(
    selections.at(-1),
    null,
    'filtering the place away closes its details',
  );

  h.listeners.pick = { id: 'ar-experience:meshmap:mesh-1' };
  h.listeners.click({ position: { x: 1, y: 1 } });
  assert.equal(selections.at(-1).title, 'Wilderlands Portal');
  h.listeners.pick = undefined;
  h.listeners.click({ position: { x: 5, y: 5 } });
  assert.equal(
    selections.at(-1),
    null,
    'a click on empty map closes the details',
  );
});

test('sample places are labeled everywhere and can never be opened', async () => {
  const launched = [];
  const sampleProvider = {
    ...PROVIDERS[0],
    id: 'geoverse-sample',
    label: 'Geoverse sample',
    sample: true,
    color: '#ff8fc7',
  };
  const place = {
    ...EXPERIENCES[0],
    providerId: 'geoverse-sample',
    providerLabel: 'Geoverse sample',
  };
  const h = await harness({
    fetchJson: answer([{ ...place, provenance: 'sample' }], [sampleProvider]),
    launch: (experience) => launched.push(experience.id),
  });
  assert.equal(h.entries()[0].details[0], 'SAMPLE DATA · NOT LIVE');
  assert.match(h.entries()[0].accessibilityLabel, /sample data/);
  assert.equal(h.layer.getStats().mode, 'sim');
  assert.match(h.layer.getStats().coverage, /not live/);
  assert.match(h.layer.getRowControls().info, /Sample data, not live/);
  h.entries()[0].activate();
  const selection = h.layer.getSelection();
  assert.equal(selection.noticeKind, 'sample');
  assert.equal(selection.launch.available, false);
  assert.equal(h.layer.launchSelection(), false);
  assert.deepEqual(launched, []);

  // A record that lost its own mark is still covered by its provider's.
  const unmarked = await harness({
    fetchJson: answer([place], [sampleProvider]),
  });
  unmarked.entries()[0].activate();
  assert.equal(unmarked.layer.getSelection().noticeKind, 'sample');
});

test('a repeated record is drawn once instead of failing the search', async () => {
  const { layer } = await harness({
    fetchJson: answer([EXPERIENCES[0], EXPERIENCES[0], EXPERIENCES[1]]),
  });
  assert.equal(layer.getStats().count, 2);
  assert.equal(layer.getStats().error, null);
});

test('a retry that works clears the failure the layer manager recorded', async () => {
  let calls = 0;
  let clock = NOW;
  const timers = [];
  const layer = createArExperiencesLayer({
    now: () => clock,
    setTimer: (callback, delay) => timers.push({ callback, at: clock + delay }),
    clearTimer: () => {},
    queryResolver: () => ({ lat: 37.7599, lon: -122.4148, radiusM: 5000 }),
    fetchJson: async () => {
      calls += 1;
      if (calls === 2) throw Object.assign(new Error('Rate limit exceeded'), { status: 429, retryInSec: 1 });
      return { providers: PROVIDERS, experiences: EXPERIENCES };
    },
    overlayHost: { setEntries() {}, setVisible() {}, clearSource() {}, hitTest: () => null },
    handlerFactory: () => ({ setInputAction() {}, destroy() {} }),
  });
  const manager = new LayerLifecycle({ dataSources: { add() {}, remove() {} }, scene: { canvas: {} } });
  manager.register(layer);
  layer.attachRefresh(() => manager.refreshLayer('ar-experiences'));
  const row = () => manager.getAll().find(({ id }) => id === 'ar-experiences').stats;
  await manager.setEnabled('ar-experiences', true);
  await manager.refreshLayer('ar-experiences');
  if (calls === 1) await manager.refreshLayer('ar-experiences');
  assert.match(row().managerRefreshError, /Too many searches/);

  clock += 1_000;
  timers.at(-1).callback();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(calls, 3);
  assert.equal(row().error, null);
  assert.equal(row().managerRefreshError, null);
  await manager.setEnabled('ar-experiences', false);
});

test('a pan past what the providers searched looks again, even in a wide view', async () => {
  let calls = 0;
  let query = { lat: 37.7599, lon: -122.4148, radiusM: 100_000 };
  const h = await harness({
    query: () => query,
    fetchJson: async () => {
      calls += 1;
      return {
        providers: [{ ...PROVIDERS[0], effectiveRadiusM: 5000, coverageLimited: true }],
        experiences: [],
      };
    },
  });
  query = { ...query, lat: 37.8408 };
  h.listeners.move();
  await h.advance(1_000);
  assert.equal(calls, 2);
});

test('open details say when they became a saved copy and when they are fresh again', async () => {
  let reply = answer(EXPERIENCES);
  const h = await harness({ fetchJson: (...args) => reply(...args) });
  const kinds = [];
  h.entries()[0].activate();
  h.layer.setSelectionListener((selection) => kinds.push(selection?.noticeKind));
  reply = async () => { throw new Error('AR search is down'); };
  await h.layer.update();
  assert.equal(kinds.at(-1), 'stale');
  reply = answer(EXPERIENCES);
  await h.layer.update();
  assert.equal(kinds.at(-1), null);
  reply = answer(EXPERIENCES, PROVIDERS.map((provider) => ({ ...provider, status: 'stale' })));
  await h.layer.update();
  assert.equal(kinds.at(-1), 'stale');
});

test('a mix of live and sample places names the sample data in its source', async () => {
  const { layer } = await harness({
    fetchJson: answer([EXPERIENCES[0], { ...EXPERIENCES[1], provenance: 'sample' }]),
  });
  assert.equal(layer.getStats().mode, undefined);
  assert.match(layer.getStats().source, /includes sample data/);
});

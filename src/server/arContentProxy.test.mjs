import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildArProviderCatalog,
  buildArpoiseRequestUrl,
  createArContentProxyPlugin,
  filterExperiencesByTime,
  normalizeArpoiseExperiences,
  normalizeGeoverseExperiences,
  normalizeMeshmapExperiences,
  normalizeOscpExperiences,
} from './arContentProxy.js';

const QUERY = Object.freeze({ lat: 48.158662, lon: 11.580377, radiusM: 1500 });

function arProxyHandler(plugin) {
  let handler = null;
  plugin.configureServer({
    middlewares: {
      use(path, candidate) {
        assert.equal(path, '/api/ar-content');
        handler = candidate;
      },
    },
  });
  assert.equal(typeof handler, 'function');
  return handler;
}

async function invokeArProxy(handler, query) {
  let body = '';
  const headers = new Map();
  const response = {
    statusCode: 0,
    setHeader(name, value) { headers.set(name.toLowerCase(), value); },
    end(value = '') { body = String(value); },
  };
  await handler({
    method: 'GET',
    url: `/?${new URLSearchParams(query)}`,
    socket: { remoteAddress: '127.0.0.1' },
  }, response);
  return { statusCode: response.statusCode, headers, body, payload: JSON.parse(body) };
}

test('provider catalog keeps OSCP operators distinct and ARpoise production-gated', () => {
  const providers = buildArProviderCatalog({
    GEOVERSE_API_URL: 'http://localhost:8787',
    GEOVERSE_WEB_URL: 'http://localhost:3000',
    MESHMAP_API_URL: 'https://api.meshmap.example',
    MESHMAP_API_KEY: 'secret',
    OSCP_INSTANCES_JSON: JSON.stringify([
      {
        id: 'city-lab',
        name: 'City Lab AR',
        baseUrl: 'https://oscp.city.example',
        apiKey: 'test-key',
      },
      {
        id: 'museum',
        name: 'Museum Spatial Catalog',
        baseUrl: 'https://oscp.museum.example',
      },
    ]),
  });

  assert.deepEqual(providers.map(({ id }) => id), [
    'geoverse',
    'meshmap',
    'arpoise',
    'oscp:city-lab',
    'oscp:museum',
  ]);
  assert.equal(providers.find(({ id }) => id === 'arpoise').enabled, false);
  assert.match(providers.find(({ id }) => id === 'arpoise').reason, /maintainer/i);
  assert.deepEqual(
    providers.filter(({ protocol }) => protocol === 'oscp').map(({ label }) => ({ label })),
    [{ label: 'City Lab AR' }, { label: 'Museum Spatial Catalog' }],
  );
});

test('provider catalog requires a Geoverse launch origin and caps OSCP operators', () => {
  const oscpInstances = Array.from({ length: 30 }, (_, index) => ({
    id: `operator-${index}`,
    name: `Operator ${index}`,
    baseUrl: `https://oscp-${index}.example`,
  }));
  const providers = buildArProviderCatalog({
    GEOVERSE_API_URL: 'https://api.geoverse.example',
    OSCP_INSTANCES_JSON: JSON.stringify(oscpInstances),
  });

  const geoverse = providers.find(({ id }) => id === 'geoverse');
  assert.equal(geoverse.configured, false);
  assert.equal(geoverse.enabled, false);
  assert.match(geoverse.reason, /launch URL/i);
  assert.equal(providers.filter(({ protocol }) => protocol === 'oscp').length, 24);
});

test('provider catalog skips duplicate OSCP ids and reports the configuration issue', (t) => {
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  const providers = buildArProviderCatalog({
    OSCP_INSTANCES_JSON: JSON.stringify([
      { id: 'city-lab', baseUrl: 'https://first.example' },
      { id: 'CITY-LAB', baseUrl: 'https://duplicate.example' },
    ]),
  });

  assert.deepEqual(
    providers.filter(({ protocol }) => protocol === 'oscp').map(({ id }) => id),
    ['oscp:city-lab'],
  );
  assert.match(warnings[0], /duplicate OSCP provider id "oscp:city-lab"/i);
});

test('configured nearby paths cannot change the trusted provider origin', async () => {
  const providers = buildArProviderCatalog({
    MESHMAP_API_URL: 'https://api.meshmap.example',
    MESHMAP_API_KEY: 'mesh-secret',
    MESHMAP_NEARBY_PATH: 'https://evil.example/collect',
    OSCP_INSTANCES_JSON: JSON.stringify([{
      id: 'city-lab',
      baseUrl: 'https://oscp.city.example',
      nearbyPath: '//evil.example/collect',
    }]),
  });
  assert.equal(providers.find(({ id }) => id === 'meshmap')._nearbyPath, '/api/location/pins');
  assert.equal(providers.find(({ id }) => id === 'oscp:city-lab')._nearbyPath, '/search/nearby');

  const upstreamUrls = [];
  const plugin = createArContentProxyPlugin({
    env: {
      MESHMAP_API_URL: 'https://api.meshmap.example',
      MESHMAP_API_KEY: 'mesh-secret',
      MESHMAP_NEARBY_PATH: '//evil.example/collect',
      GEV_RATELIMIT_AR_PER_MIN: '0',
    },
    fetchImpl: async (url, options) => {
      upstreamUrls.push(String(url));
      assert.equal(url.hostname, 'api.meshmap.example');
      assert.equal(url.pathname, '/api/location/pins');
      assert.equal(options.headers['x-app-api-key'], 'mesh-secret');
      return new Response(JSON.stringify({ pins: [] }), { status: 200 });
    },
  });
  const response = await invokeArProxy(arProxyHandler(plugin), {
    ...QUERY,
    providers: 'meshmap',
  });

  assert.equal(response.statusCode, 200);
  assert.equal(upstreamUrls.length, 1);
  assert.doesNotMatch(upstreamUrls[0], /evil\.example/);
});

test('ARpoise requests use the raw directory backend and normalize microdegrees', () => {
  const provider = buildArProviderCatalog({ ARPOISE_ENABLED: 'true' })
    .find(({ id }) => id === 'arpoise');
  const url = buildArpoiseRequestUrl(provider, QUERY);

  assert.equal(url.pathname, '/php/dir/web/porpoise.php');
  assert.doesNotMatch(url.href, /cgi-bin/i);
  assert.equal(url.searchParams.get('lat'), String(QUERY.lat));
  assert.equal(url.searchParams.get('lon'), String(QUERY.lon));

  const experiences = normalizeArpoiseExperiences({
    errorCode: 0,
    hotspots: [
      {
        id: '73',
        lat: 48158540,
        lon: 11578610,
        title: 'Default-ParadoQc2Extern',
        line1: 'ParadoQc2 Extern',
        line2: 'by Tamiko Thiel and /p',
        attribution: 'Tamiko Thiel and /p',
        distance: 131.7,
        type: 0,
      },
      {
        id: 'near-origin',
        lat: 120000,
        lon: -50000,
        title: 'Near Origin',
      },
    ],
  }, provider, QUERY);

  assert.equal(experiences.length, 2);
  assert.equal(experiences[0].lat, 48.15854);
  assert.equal(experiences[0].lon, 11.57861);
  assert.equal(experiences[0].title, 'ParadoQc2 Extern');
  assert.equal(experiences[0].creator, 'by Tamiko Thiel and /p');
  assert.equal(
    experiences[0].launchUrl,
    'arpoisedeeplink://DeeplinkLayer?Default-ParadoQc2Extern',
  );
  assert.equal(experiences[1].lat, 0.12);
  assert.equal(experiences[1].lon, -0.05);
});

test('Geoverse nearby results become launchable normalized experiences', () => {
  const provider = buildArProviderCatalog({
    GEOVERSE_API_URL: 'https://api.geoverse.example',
    GEOVERSE_WEB_URL: 'https://geoverse.example',
  }).find(({ id }) => id === 'geoverse');

  const experiences = normalizeGeoverseExperiences({
    experiences: [{
      id: 'a9dfbd1d-603a-48ef-b34d-207917d0bd61',
      name: 'Valencia Mural',
      creatorId: 'creator-42',
      lat: 37.7599,
      lng: -122.4148,
      h3Cell: '872830828ffffff',
      distanceM: 42.5,
    }],
  }, provider, QUERY);

  assert.equal(experiences[0].providerId, 'geoverse');
  assert.equal(experiences[0].protocol, 'geoverse');
  assert.equal(experiences[0].title, 'Valencia Mural');
  assert.equal(experiences[0].creator, null, 'an account id is not a name');
  assert.equal(experiences[0].lat, 37.7599);
  assert.equal(experiences[0].lon, -122.4148);
  assert.equal(experiences[0].altitudeM, null);
  assert.equal(experiences[0].distanceM, 42.5);
  assert.equal(
    experiences[0].launchUrl,
    'https://geoverse.example/e/a9dfbd1d-603a-48ef-b34d-207917d0bd61',
  );
});

test('MeshMap nearby pins retain public AR content and source timestamps', () => {
  const provider = buildArProviderCatalog({
    MESHMAP_API_URL: 'https://api.meshmap.example',
  }).find(({ id }) => id === 'meshmap');

  const experiences = normalizeMeshmapExperiences({
    pins: [
      {
        id: 12,
        title: 'Wilderlands Portal',
        latitude: 37.3318,
        longitude: -121.8913,
        contentType: 'URL',
        contentUrl: 'https://play.meshmap.example/wilderlands',
        visibility: 'public',
        updatedAt: '2026-08-01T12:00:00.000Z',
        distance: 95,
      },
      {
        id: 13,
        title: 'Private prototype',
        latitude: 37.33,
        longitude: -121.89,
        contentType: 'GLB',
        contentUrl: 'https://assets.meshmap.example/private.glb',
        visibility: 'private',
      },
      {
        id: 14,
        title: 'Unclassified prototype',
        latitude: 37.34,
        longitude: -121.88,
        contentUrl: 'https://assets.meshmap.example/unclassified.glb',
      },
    ],
  }, provider, QUERY);

  assert.equal(experiences.length, 1);
  assert.equal(experiences[0].id, '12');
  assert.equal(experiences[0].providerId, 'meshmap');
  assert.equal(experiences[0].title, 'Wilderlands Portal');
  assert.equal(experiences[0].contentType, 'URL');
  assert.equal(experiences[0].launchUrl, 'https://play.meshmap.example/wilderlands');
  assert.equal(experiences[0].updatedAt, '2026-08-01T12:00:00.000Z');
});

test('OSCP content is attributed to the configured operator rather than OSCP', () => {
  const provider = buildArProviderCatalog({
    OSCP_INSTANCES_JSON: JSON.stringify([{
      id: 'city-lab',
      name: 'City Lab AR',
      baseUrl: 'https://oscp.city.example',
    }]),
  }).find(({ id }) => id === 'oscp:city-lab');

  const experiences = normalizeOscpExperiences({
    data: [{
      distance: 214,
      id: 'uuid1',
      object: {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [-1.47276, 50.93965] },
        properties: {
          id: 'uuid1',
          content: [{
            geopose: {
              position: { lat: 50.93965, lon: -1.47276, h: 12 },
              quaternion: { x: 0, y: 0, z: 0, w: 1 },
            },
            metatype: 'model3D',
            contenttype: 'model/gltf+json',
            description: 'Harbor sculpture',
            url: 'https://content.city.example/harbor.gltf',
            tags: { name: 'Harbor Sculpture', artist: 'City Lab' },
          }],
        },
      },
    }],
  }, provider, QUERY);

  assert.equal(experiences.length, 1);
  assert.equal(experiences[0].id, 'uuid1:0');
  assert.equal(experiences[0].providerId, 'oscp:city-lab');
  assert.equal(experiences[0].providerLabel, 'City Lab AR');
  assert.equal(experiences[0].protocol, 'oscp');
  assert.equal(experiences[0].title, 'Harbor Sculpture');
  assert.equal(experiences[0].creator, 'City Lab');
  assert.equal(experiences[0].altitudeM, 12);
});

test('only ARpoise records may retain the ARpoise native deep-link scheme', () => {
  const oscpProvider = buildArProviderCatalog({
    OSCP_INSTANCES_JSON: JSON.stringify([
      { id: 'city-lab', baseUrl: 'https://oscp.city.example' },
    ]),
  }).find(({ id }) => id === 'oscp:city-lab');
  const [experience] = normalizeOscpExperiences(
    {
      data: [
        {
          id: 'native-crossing',
          object: {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [-1.47, 50.93] },
            properties: {
              content: [
                {
                  url: 'arpoisedeeplink://DeeplinkLayer?Untrusted',
                  tags: { name: 'Untrusted Native Link' },
                },
              ],
            },
          },
        },
      ],
    },
    oscpProvider,
    QUERY,
  );

  assert.equal(experience.launchUrl, null);
  assert.equal(experience.sourceUrl, null);
});

test('expired experiences are hidden unless the past filter is enabled', () => {
  const experiences = [
    { id: 'past', endsAt: '2025-01-01T00:00:00.000Z' },
    { id: 'current', startsAt: '2025-01-01T00:00:00.000Z', endsAt: null },
    { id: 'future', startsAt: '2027-01-01T00:00:00.000Z', endsAt: null },
  ];
  const now = Date.parse('2026-08-29T00:00:00.000Z');

  assert.deepEqual(
    filterExperiencesByTime(experiences, { includePast: false, now }).map(({ id }) => id),
    ['current', 'future'],
  );
  assert.deepEqual(
    filterExperiencesByTime(experiences, { includePast: true, now }).map(({ id }) => id),
    ['past', 'current', 'future'],
  );
});

test('AR proxy fetches only selected providers, keeps keys private, and caches viewport results', async () => {
  const upstreamCalls = [];
  const plugin = createArContentProxyPlugin({
    env: {
      MESHMAP_API_URL: 'https://api.meshmap.example',
      MESHMAP_API_KEY: 'mesh-secret',
      OSCP_INSTANCES_JSON: JSON.stringify([{
        id: 'city-lab',
        name: 'City Lab AR',
        baseUrl: 'https://oscp.city.example',
        apiKey: 'oscp-secret',
      }]),
      GEV_RATELIMIT_AR_PER_MIN: '0',
    },
    now: () => Date.parse('2026-08-29T12:00:00.000Z'),
    fetchImpl: async (url, options) => {
      upstreamCalls.push({ url: String(url), headers: options.headers });
      assert.equal(url.hostname, 'api.meshmap.example');
      assert.equal(options.headers['x-app-api-key'], 'mesh-secret');
      assert.equal(options.redirect, 'error');
      return new Response(JSON.stringify({
        pins: [{
          id: 'mesh-1',
          title: 'Map Portal',
          latitude: QUERY.lat,
          longitude: QUERY.lon,
          visibility: 'public',
          contentType: 'URL',
          contentUrl: 'https://play.meshmap.example/map-portal',
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  const handler = arProxyHandler(plugin);
  const query = {
    lat: String(QUERY.lat),
    lon: String(QUERY.lon),
    radiusM: String(QUERY.radiusM),
    providers: 'meshmap',
  };

  const [first, concurrent] = await Promise.all([
    invokeArProxy(handler, query),
    invokeArProxy(handler, query),
  ]);
  const cached = await invokeArProxy(handler, query);

  assert.equal(first.statusCode, 200);
  assert.equal(concurrent.statusCode, 200);
  assert.equal(cached.statusCode, 200);
  assert.equal(upstreamCalls.length, 1);
  assert.deepEqual(first.payload.experiences.map(({ providerId }) => providerId), ['meshmap']);
  assert.equal(first.payload.providers.find(({ id }) => id === 'oscp:city-lab').status, 'filtered');
  assert.doesNotMatch(first.body, /mesh-secret|oscp-secret/);
});

test('AR proxy exposes Geoverse effective radius when upstream coverage is limited', async () => {
  const requestedRadiusM = 10_000;
  const plugin = createArContentProxyPlugin({
    env: {
      GEOVERSE_API_URL: 'https://api.geoverse.example',
      GEOVERSE_WEB_URL: 'https://geoverse.example',
      GEV_RATELIMIT_AR_PER_MIN: '0',
    },
    fetchImpl: async (url) => {
      assert.equal(url.searchParams.get('radiusM'), '5000');
      return new Response(JSON.stringify({ experiences: [] }), { status: 200 });
    },
  });
  const response = await invokeArProxy(arProxyHandler(plugin), {
    lat: String(QUERY.lat),
    lon: String(QUERY.lon),
    radiusM: String(requestedRadiusM),
    providers: 'geoverse',
  });

  const geoverse = response.payload.providers.find(({ id }) => id === 'geoverse');
  assert.equal(response.payload.query.radiusM, requestedRadiusM);
  assert.equal(geoverse.maxRadiusM, 5_000);
  assert.equal(geoverse.effectiveRadiusM, 5_000);
  assert.equal(geoverse.coverageLimited, true);
});

test('AR proxy cache keys use exact validated viewport values', async () => {
  const upstreamUrls = [];
  const plugin = createArContentProxyPlugin({
    env: {
      MESHMAP_API_URL: 'https://api.meshmap.example',
      GEV_RATELIMIT_AR_PER_MIN: '0',
    },
    fetchImpl: async (url) => {
      upstreamUrls.push(String(url));
      return new Response(JSON.stringify({ pins: [] }), { status: 200 });
    },
  });
  const handler = arProxyHandler(plugin);
  const base = {
    lat: '48.158662',
    lon: '11.580377',
    providers: 'meshmap',
  };

  await invokeArProxy(handler, { ...base, radiusM: '1500' });
  await invokeArProxy(handler, { ...base, radiusM: '1501' });
  await invokeArProxy(handler, { ...base, lat: '48.158663', radiusM: '1500' });
  await invokeArProxy(handler, { ...base, radiusM: '1500' });

  assert.equal(upstreamUrls.length, 3);
  assert.deepEqual(
    upstreamUrls.map((value) => new URL(value).searchParams.get('radius')),
    ['1500', '1501', '1500'],
  );
});

test('AR proxy serves stale cache on transient failure and expires it after fifteen minutes', async () => {
  let timestamp = 0;
  let upstreamCalls = 0;
  const plugin = createArContentProxyPlugin({
    env: {
      MESHMAP_API_URL: 'https://api.meshmap.example',
      GEV_RATELIMIT_AR_PER_MIN: '0',
    },
    now: () => timestamp,
    fetchImpl: async () => {
      upstreamCalls += 1;
      if (upstreamCalls > 1) throw new Error('temporary provider outage');
      return new Response(JSON.stringify({
        pins: [{
          id: 'cached-pin',
          title: 'Cached Portal',
          latitude: QUERY.lat,
          longitude: QUERY.lon,
          visibility: 'public',
        }],
      }), { status: 200 });
    },
  });
  const handler = arProxyHandler(plugin);
  const query = { ...QUERY, providers: 'meshmap' };

  const fresh = await invokeArProxy(handler, query);
  timestamp = 61_000;
  const stale = await invokeArProxy(handler, query);
  timestamp = (15 * 60_000) + 1;
  const expired = await invokeArProxy(handler, query);

  assert.equal(fresh.payload.providers.find(({ id }) => id === 'meshmap').status, 'ok');
  assert.deepEqual(stale.payload.experiences.map(({ id }) => id), ['cached-pin']);
  assert.equal(stale.payload.providers.find(({ id }) => id === 'meshmap').status, 'stale');
  assert.match(stale.payload.providers.find(({ id }) => id === 'meshmap').error, /temporary provider outage/);
  assert.deepEqual(expired.payload.experiences, []);
  assert.equal(expired.payload.providers.find(({ id }) => id === 'meshmap').status, 'error');
  assert.equal(upstreamCalls, 3);
});

test('invalid HTTP 200 provider payload uses stale cache instead of replacing it', async () => {
  let timestamp = 0;
  let upstreamCalls = 0;
  const plugin = createArContentProxyPlugin({
    env: {
      MESHMAP_API_URL: 'https://api.meshmap.example',
      GEV_RATELIMIT_AR_PER_MIN: '0',
    },
    now: () => timestamp,
    fetchImpl: async () => {
      upstreamCalls += 1;
      if (upstreamCalls === 1) {
        return new Response(
          JSON.stringify({
            pins: [
              {
                id: 'cached-pin',
                title: 'Cached Portal',
                latitude: QUERY.lat,
                longitude: QUERY.lon,
                visibility: 'public',
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: 'schema changed' }), {
        status: 200,
      });
    },
  });
  const handler = arProxyHandler(plugin);
  const query = { ...QUERY, providers: 'meshmap' };

  const fresh = await invokeArProxy(handler, query);
  timestamp = 61_000;
  const stale = await invokeArProxy(handler, query);

  assert.deepEqual(fresh.payload.experiences.map(({ id }) => id), [
    'cached-pin',
  ]);
  assert.deepEqual(stale.payload.experiences.map(({ id }) => id), [
    'cached-pin',
  ]);
  const meshmap = stale.payload.providers.find(({ id }) => id === 'meshmap');
  assert.equal(meshmap.status, 'stale');
  assert.match(meshmap.error, /invalid pins payload/i);
});

test('invalid Geoverse records use stale cache instead of becoming healthy empty data', async () => {
  let timestamp = 0;
  let upstreamCalls = 0;
  const plugin = createArContentProxyPlugin({
    env: {
      GEOVERSE_API_URL: 'https://api.geoverse.example',
      GEOVERSE_WEB_URL: 'https://geoverse.example',
      GEV_RATELIMIT_AR_PER_MIN: '0',
    },
    now: () => timestamp,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return new Response(
        JSON.stringify({
          experiences:
            upstreamCalls === 1
              ? [
                  {
                    id: 'cached-geoverse',
                    name: 'Cached Mural',
                    lat: QUERY.lat,
                    lng: QUERY.lon,
                  },
                ]
              : [{ unexpected: 'schema changed' }],
        }),
        { status: 200 },
      );
    },
  });
  const handler = arProxyHandler(plugin);
  const query = { ...QUERY, providers: 'geoverse' };

  const fresh = await invokeArProxy(handler, query);
  timestamp = 61_000;
  const stale = await invokeArProxy(handler, query);

  assert.deepEqual(fresh.payload.experiences.map(({ id }) => id), [
    'cached-geoverse',
  ]);
  assert.deepEqual(stale.payload.experiences.map(({ id }) => id), [
    'cached-geoverse',
  ]);
  const geoverse = stale.payload.providers.find(
    ({ id }) => id === 'geoverse',
  );
  assert.equal(geoverse.status, 'stale');
  assert.match(geoverse.error, /invalid experience records/i);
});

test('AR proxy enforces the per-client request rate limit', async () => {
  const plugin = createArContentProxyPlugin({
    env: { GEV_RATELIMIT_AR_PER_MIN: '1' },
    now: () => 10_000,
  });
  const handler = arProxyHandler(plugin);
  const query = { ...QUERY, providers: 'none' };

  const first = await invokeArProxy(handler, query);
  const limited = await invokeArProxy(handler, query);

  assert.equal(first.statusCode, 200);
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.payload.error, 'Rate limit exceeded');
  assert.equal(limited.headers.get('retry-after'), '5');
});

test('AR proxy rejects missing or blank coordinates instead of coercing them to zero', async () => {
  const plugin = createArContentProxyPlugin({
    env: { GEV_RATELIMIT_AR_PER_MIN: '0' },
  });
  const handler = arProxyHandler(plugin);

  for (const query of [
    { lon: String(QUERY.lon), radiusM: String(QUERY.radiusM) },
    { lat: '', lon: String(QUERY.lon), radiusM: String(QUERY.radiusM) },
    { lat: String(QUERY.lat), radiusM: String(QUERY.radiusM) },
  ]) {
    const response = await invokeArProxy(handler, query);
    assert.equal(response.statusCode, 400);
    assert.match(response.payload.error, /lat, lon, and radiusM/);
  }
});

test('AR proxy fetches providers with at most four concurrent upstream requests', async () => {
  const instances = Array.from({ length: 7 }, (_, index) => ({
    id: `operator-${index}`,
    baseUrl: `https://oscp-${index}.example`,
  }));
  let active = 0;
  let maxActive = 0;
  const plugin = createArContentProxyPlugin({
    env: {
      OSCP_INSTANCES_JSON: JSON.stringify(instances),
      GEV_RATELIMIT_AR_PER_MIN: '0',
    },
    fetchImpl: async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    },
  });

  const response = await invokeArProxy(arProxyHandler(plugin), {
    ...QUERY,
    providers: 'all',
  });

  assert.equal(response.statusCode, 200);
  assert.equal(maxActive, 4);
  assert.equal(response.payload.providers.filter(({ protocol }) => protocol === 'oscp').length, 7);
});

test('AR proxy preserves a long selection containing all supported OSCP operators', async () => {
  const instances = Array.from({ length: 24 }, (_, index) => ({
    id: `${String(index).padStart(2, '0')}${'x'.repeat(46)}`,
    baseUrl: `https://oscp-${index}.example`,
  }));
  const selected = instances.map(({ id }) => `oscp:${id}`).join(',');
  assert.ok(selected.length > 512);
  let upstreamCalls = 0;
  const plugin = createArContentProxyPlugin({
    env: {
      OSCP_INSTANCES_JSON: JSON.stringify(instances),
      GEV_RATELIMIT_AR_PER_MIN: '0',
    },
    fetchImpl: async () => {
      upstreamCalls += 1;
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    },
  });

  const response = await invokeArProxy(arProxyHandler(plugin), {
    ...QUERY,
    providers: selected,
  });

  assert.equal(response.statusCode, 200);
  assert.equal(upstreamCalls, 24);
  assert.equal(
    response.payload.providers.filter(({ protocol }) => protocol === 'oscp')
      .length,
    24,
  );
  assert.equal(
    response.payload.providers.filter(
      ({ protocol, status }) => protocol === 'oscp' && status === 'ok',
    ).length,
    24,
  );
});

test('sample data is off by default, separate from Geoverse, and never fetched', async () => {
  const ids = (env) => buildArProviderCatalog(env).map(({ id }) => id);
  assert.ok(!ids({}).includes('geoverse-sample'));
  assert.ok(!ids({ GEOVERSE_SAMPLE_DATA: '0' }).includes('geoverse-sample'));
  const now = Date.parse('2027-01-10T12:00:00.000Z');
  const handler = arProxyHandler(
    createArContentProxyPlugin({
      env: { GEOVERSE_SAMPLE_DATA: '1' },
      now: () => now,
      fetchImpl: async () =>
        assert.fail('sample data must not use the network'),
    }),
  );
  const query = {
    lat: '37.7949',
    lon: '-122.4000',
    radiusM: '9000',
    providers: 'all',
  };
  const { payload } = await invokeArProxy(handler, {
    ...query,
    includePast: '1',
  });
  const provider = payload.providers.find(({ id }) => id === 'geoverse-sample');
  assert.equal(provider.sample, true);
  assert.equal(provider.status, 'ok');
  assert.equal(provider.effectiveRadiusM, 5000);
  assert.equal(
    payload.providers.find(({ id }) => id === 'geoverse').status,
    'unconfigured',
  );
  assert.ok(payload.experiences.length >= 5);
  for (const experience of payload.experiences) {
    assert.equal(experience.provenance, 'sample');
    assert.match(experience.title, /^Sample: /);
    assert.equal(experience.launchUrl, null);
    assert.ok(experience.distanceM <= 5000);
  }
  const ends = payload.experiences.map(
    ({ endsAt }) => endsAt && Date.parse(endsAt),
  );
  assert.ok(
    ends.some((end) => end && end < now),
    'one has ended',
  );
  const current = await invokeArProxy(handler, query);
  assert.equal(
    current.payload.experiences.length,
    payload.experiences.length - ends.filter((end) => end && end < now).length,
  );
  const elsewhere = await invokeArProxy(handler, {
    ...query,
    lat: '48.1',
    lon: '11.5',
  });
  assert.deepEqual(elsewhere.payload.experiences, []);
});

test('a provider 429 pauses that provider for its Retry-After and keeps recent results', async () => {
  let now = 1_000_000;
  let limited = false;
  let calls = 0;
  const handler = arProxyHandler(
    createArContentProxyPlugin({
      env: {
        GEOVERSE_API_URL: 'https://api.geoverse.example',
        GEOVERSE_WEB_URL: 'https://geoverse.example',
      },
      now: () => now,
      fetchImpl: async () => {
        calls += 1;
        return limited
          ? new Response('slow down', {
              status: 429,
              headers: { 'Retry-After': '40' },
            })
          : Response.json({
              experiences: [
                { id: 'one', name: 'One', lat: 48.158, lng: 11.58 },
              ],
            });
      },
    }),
  );
  const at = (lat) =>
    invokeArProxy(handler, { lat, lon: '11.58', radiusM: '1500' });
  const geoverse = ({ payload }) =>
    payload.providers.find(({ id }) => id === 'geoverse');
  assert.equal(geoverse(await at('48.158')).status, 'ok');

  limited = true;
  now += 61_000;
  const kept = await at('48.158');
  assert.equal(geoverse(kept).status, 'stale');
  assert.equal(geoverse(kept).retryInSec, 40);
  assert.equal(kept.payload.experiences.length, 1);
  assert.equal(calls, 2);

  now += 10_000;
  const paused = geoverse(await at('48.2'));
  assert.equal(paused.status, 'rate-limited');
  assert.equal(paused.retryInSec, 30);
  assert.match(paused.error, /slow down/);
  assert.equal(calls, 2, 'the pause is honored without asking again');

  limited = false;
  now += 30_000;
  assert.equal(geoverse(await at('48.2')).status, 'ok');
  assert.equal(calls, 3);
});

test('an account id is never shown as a creator name', () => {
  const provider = {
    id: 'geoverse',
    label: 'Geoverse',
    protocol: 'geoverse',
    _webUrl: 'https://geoverse.example',
  };
  const entry = {
    id: 'one',
    name: 'One',
    lat: 48.158,
    lng: 11.58,
    creatorId: '3b241101-e2bb-4255-8caf-4136c566a901',
  };
  const read = (record) =>
    normalizeGeoverseExperiences({ experiences: [record] }, provider, QUERY)[0];
  assert.equal(read(entry).creator, null);
  assert.equal(read({ ...entry, creatorName: 'Ada' }).creator, 'Ada');
  assert.equal(read(entry).provenance, 'live');
});

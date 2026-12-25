import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { getResolution, isValidCell, cellToBoundary } from 'h3-js';
import { greatCircleKm } from '../../src/geoDistance.js';
import { arExperiencesProxy } from './arExperiences.js';
import {
  coveringCell,
  readArProvider,
  retryAfterSec,
} from './arExperiences/adapters.js';
import { buildArProviders, providerBaseUrl } from './arExperiences/catalog.js';
import { contentKind, likelySubject } from './arExperiences/contents.js';

const SF = { lat: 37.79, lon: -122.4, radiusM: 3000 };
const PATH = '/?lat=37.79&lon=-122.4&radiusM=3000';
const GEOVERSE = {
  GEOVERSE_API_URL: 'https://api.example.com/base/',
  GEOVERSE_WEB_URL: 'https://web.example.com',
};
const oscp = (entry) => ({ OSCP_INSTANCES_JSON: JSON.stringify([entry]) });

async function listen(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

/** The mounted route over real HTTP, asking `upstream` in place of the web. */
async function route(t, { env, upstream, now = () => Date.now() }) {
  const asked = [];
  let handler;
  arExperiencesProxy({
    // Each test turns on the providers it is about.
    env: { ARPOISE_ENABLED: '0', ...env },
    now,
    warn: () => {},
    fetchImpl: async (url, init) => {
      asked.push({ url: new URL(url), headers: init.headers });
      return upstream(new URL(url), init);
    },
  }).configureServer({ middlewares: { use: (_path, h) => (handler = h) } });
  const base = await listen(t, handler);
  return {
    asked,
    get: async (path, init) => {
      const response = await fetch(base + path, init);
      return {
        status: response.status,
        headers: response.headers,
        body: await response.json(),
      };
    },
  };
}
const status = (body, id) =>
  body.providers.find((provider) => provider.id === id)?.status;

const experience = (extra) => ({
  id: 'a/1',
  name: ' Whale ',
  lat: 37.79,
  lng: -122.4,
  creatorName: 'Studio',
  ...extra,
});

test('ARpoise alone is on by default, and can be switched off', () => {
  const ready = (env) =>
    buildArProviders(env)
      .filter(({ state }) => state === 'ready')
      .map(({ id }) => id);
  assert.deepEqual(ready({}), ['arpoise']);
  assert.deepEqual(ready({ ARPOISE_ENABLED: '0' }), []);
});

test('with nothing set up it asks no one and says so', async (t) => {
  const { get, asked } = await route(t, { env: {} });
  const { body } = await get(PATH);
  assert.deepEqual(
    body.providers.map(({ id, status }) => [id, status]),
    [
      ['geoverse', 'unconfigured'],
      ['meshmap', 'unconfigured'],
      ['arpoise', 'off'],
    ],
  );
  assert.deepEqual(body.records, []);
  assert.equal(asked.length, 0);
});

test('Geoverse: asks its nearby route and makes each place openable', async (t) => {
  const { get, asked } = await route(t, {
    env: GEOVERSE,
    upstream: () =>
      Response.json({
        experiences: [
          experience({ creatorName: '6f9619ff-8b86-d011-b42d-00c04fc964ff' }),
          experience({ id: 'far', lat: 37.9 }),
          experience({ id: 'nowhere', lat: null }),
        ],
      }),
  });
  const { body } = await get(PATH);
  assert.equal(
    asked[0].url.href,
    'https://api.example.com/base/v1/experiences/nearby?lat=37.79&lng=-122.4&radiusM=3000',
  );
  assert.equal(
    body.records.length,
    1,
    'beyond the radius or nowhere is left out',
  );
  const [record] = body.records;
  assert.equal(record.id, 'geoverse:a/1');
  assert.equal(record.title, 'Whale');
  assert.equal(record.creator, null, 'an account id is not a name');
  assert.equal(record.link, 'https://web.example.com/e/a%2F1');
  assert.ok(!JSON.stringify(body).includes('api.example.com'));
});

test('ARpoise: reads its directory, and "no POIs" is an empty answer', async (t) => {
  // As www.arpoise.com answered on 2026-12-23, shortened.
  const answers = [
    {
      hotspots: [
        {
          distance: 283.98,
          visibilityRange: 300,
          id: '91',
          lat: 48139943,
          lon: 11575854,
          title: 'KH-Muc-waldwandel',
          line1: 'Waldwandel / Forest Flux',
          line2: 'Kunsthalle München',
          line3: 'by Tamiko Thiel and /p',
          line4: 'WaldWandelSprite',
        },
      ],
      errorCode: 0,
    },
    { hotspots: [], errorCode: 21, errorString: 'No POIs found.' },
    { errorCode: 20, errorString: 'broken' },
  ];
  const { get, asked } = await route(t, {
    env: { ARPOISE_ENABLED: '1' },
    upstream: () => Response.json(answers.shift()),
  });
  const found = await get('/?lat=48.1374&lon=11.5755&radiusM=1500');
  assert.equal(asked[0].url.pathname, '/php/dir/web/porpoise.php');
  assert.equal(asked[0].url.searchParams.get('layerName'), 'Arpoise-Directory');
  const [record] = found.body.records;
  assert.equal(record.title, 'Waldwandel / Forest Flux');
  assert.deepEqual([record.lat, record.lon], [48.139943, 11.575854]);
  assert.equal(
    record.appLink,
    'arpoisedeeplink://DeeplinkLayer?KH-Muc-waldwandel',
  );
  const none = await get(PATH);
  assert.equal(status(none.body, 'arpoise'), 'ok');
  assert.deepEqual(none.body.records, []);
  const broken = await get('/?lat=1&lon=1&radiusM=1500');
  assert.equal(status(broken.body, 'arpoise'), 'error');
});

/** ARpoise's directory naming one place, whose layer redirects once. */
const ARPOISE_SPOT = {
  distance: 38,
  visibilityRange: 300,
  id: '91',
  lat: 48139943,
  lon: 11575854,
  title: 'KH-Muc-waldwandel',
  line1: 'Untitled',
  object: { baseURL: 'www.arpoise.com/cgi-bin/ArpoiseDirectory.cgi' },
};
const arpoiseWeb =
  (layers, spot = ARPOISE_SPOT) =>
  (url) => {
    const name = url.searchParams.get('layerName');
    if (name === 'Arpoise-Directory')
      return Response.json({ hotspots: [spot], errorCode: 0 });
    const layer = layers[name];
    return layer ? Response.json(layer) : new Response('', { status: 500 });
  };
const MUNICH = '/?lat=48.1374&lon=11.5755&radiusM=1500';

test('ARpoise: looks inside each place once, following its redirect', async (t) => {
  // As www.arpoise.com answered on 2026-12-25, shortened.
  const branch = {
    dimension: 3,
    title: 'Fichte E 140',
    object: { full: 'Fichte-37-Branch', poiLayerName: 'Default-Ww-fichte' },
    animations: { onCreate: [{ type: 'rotate' }] },
  };
  const { get, asked } = await route(t, {
    env: { ARPOISE_ENABLED: '1' },
    upstream: arpoiseWeb({
      'KH-Muc-waldwandel': {
        errorCode: 21,
        redirectionUrl: 'www.arpoise.com/cgi-bin/ArpoiseDirectory.cgi',
        redirectionLayer: 'Default-Waldwandel',
      },
      'Default-Waldwandel': {
        errorCode: 0,
        hotspots: [
          { dimension: 3, object: { full: 'InvisibleCube' } },
          branch,
          { ...branch, title: 'Pollen Storm' },
        ],
      },
    }),
  });
  const [record] = (await get(MUNICH)).body.records;
  assert.deepEqual(record.contents, {
    kind: 'model',
    format: null,
    count: 2,
    more: true,
    animated: true,
  });
  assert.equal(record.subject, 'plants', 'told by its objects’ names');
  assert.equal(record.visibleM, 300);
  assert.equal(asked.length, 3);
  assert.equal(asked[1].url.searchParams.get('lat'), '48.139943');
  await get('/?lat=48.1375&lon=11.5755&radiusM=1500');
  assert.equal(asked.length, 4, 'what is inside is remembered');
});

test('ARpoise: a place whose insides fail, or lie elsewhere, is still listed', async (t) => {
  const broken = await route(t, {
    env: { ARPOISE_ENABLED: '1' },
    upstream: arpoiseWeb({}),
  });
  const { body } = await broken.get(MUNICH);
  assert.equal(status(body, 'arpoise'), 'ok');
  assert.equal(body.records[0].contents, null);

  const looping = await route(t, {
    env: { ARPOISE_ENABLED: '1' },
    upstream: arpoiseWeb({
      'KH-Muc-waldwandel': { redirectionLayer: 'KH-Muc-waldwandel' },
    }),
  });
  assert.equal((await looping.get(MUNICH)).body.records.length, 1);
  assert.equal(looping.asked.length, 4);

  const elsewhere = await route(t, {
    env: { ARPOISE_ENABLED: '1' },
    upstream: arpoiseWeb(
      {},
      { ...ARPOISE_SPOT, object: { baseURL: 'internal.example/secret' } },
    ),
  });
  assert.equal((await elsewhere.get(MUNICH)).body.records.length, 1);
  assert.equal(elsewhere.asked.length, 1, 'no other server is asked');
});

test('reads a kind from stated types and guesses a subject from words', () => {
  assert.equal(contentKind('GAUSSIAN_SPLATS', ['model/ply']), 'splat');
  assert.equal(contentKind('POI', ['audio/wav']), 'audio');
  assert.equal(contentKind('model/gltf+json'), 'model');
  assert.equal(contentKind('constructor'), null);
  assert.equal(likelySubject(['Whale Under the Bridge']), 'sealife');
  assert.equal(likelySubject([null, ['castle'], 'A music show']), 'heritage');
  assert.equal(likelySubject(['Bäume im Nebel']), 'plants');
  assert.equal(likelySubject(['Lighthouse keeper', 'constructor']), null);
  assert.equal(likelySubject([]), null);
});

test('Open AR Cloud reference server: topics, then records by H3 cell', async (t) => {
  const seen = [];
  // The routes of oscp-spatial-content-discovery (src/router.ts).
  const base = await listen(t, (req, res) => {
    const url = new URL(req.url, 'http://x');
    seen.push(url);
    if (url.pathname === '/topics')
      return res.end(JSON.stringify(['transit', 'history']));
    const topic = /^\/scrs\/(\w+)$/.exec(url.pathname)?.[1];
    if (!topic || !isValidCell(url.searchParams.get('h3Index') ?? '')) {
      res.statusCode = 400;
      return res.end('Invalid h3Index');
    }
    res.setHeader('Content-Type', 'application/vnd.oscp+json; version=1.0');
    return res.end(
      JSON.stringify([
        {
          id: `${topic}-1`,
          type: 'scr',
          content: {
            id: 'c',
            type: '3D',
            title: topic,
            keywords: ['castle', 'castle', 7, null],
            definitions: [null, { type: 'animation', value: 'SPIN_UP' }],
            refs: [
              { contentType: 'model/gltf-binary', url: '/assets/a.glb' },
              ...(topic === 'history'
                ? [{ contentType: 'text/html', url: '/page' }]
                : []),
            ],
            geopose: {
              position: { lat: 37.79, lon: -122.4, h: 12 },
              quaternion: { x: 0, y: 0, z: 0, w: 1 },
            },
          },
          tenant: 'noauthtest',
          timestamp: 1700000000,
        },
      ]),
    );
  });
  const [provider] = buildArProviders(
    oscp({ id: 'city', name: 'City', baseUrl: base }),
  ).slice(-1);
  const read = (extra, query = SF) =>
    readArProvider({ ...provider, ...extra }, query, {
      fetchImpl: fetch,
      now: Date.now,
    });
  const { records } = await read();
  assert.deepEqual(
    records.map(({ id, contentType, link }) => [id, contentType, link]),
    [
      // A bare model would only download, so it is not offered as a link.
      ['oscp:city:transit-1', 'model/gltf-binary', null],
      ['oscp:city:history-1', 'model/gltf-binary', `${base}/page`],
    ],
  );
  assert.deepEqual(records[0].contents, {
    kind: 'model',
    format: 'glTF',
    count: null,
    more: false,
    animated: true,
  });
  assert.deepEqual(records[0].keywords, ['castle', '7']);
  seen.length = 0;
  await read({ _topics: ['history'] });
  assert.deepEqual(
    seen.map(({ pathname }) => pathname),
    ['/scrs/history'],
    'named topics need no list',
  );
});

test('the H3 cell always covers the circle asked for', () => {
  for (const lat of [-60, 0, 37.79, 65])
    for (const radiusM of [100, 1500, 5000, 30_000, 100_000]) {
      const cell = coveringCell({ lat, lon: 11.5, radiusM });
      // As the server does: the box round the cell, doubled about its centre.
      const ring = cellToBoundary(cell);
      const lats = ring.map(([y]) => y);
      const lons = ring.map(([, x]) => x);
      const box = (values) => {
        const [min, max] = [Math.min(...values), Math.max(...values)];
        return [min - (max - min) / 2, max + (max - min) / 2];
      };
      const [south, north] = box(lats);
      const [west, east] = box(lons);
      const here = { lat, lon: 11.5 };
      const edges = [
        { lat: south, lon: 11.5 },
        { lat: north, lon: 11.5 },
        { lat, lon: west },
        { lat, lon: east },
      ].map((edge) => greatCircleKm(here, edge) * 1000);
      assert.ok(
        Math.min(...edges) >= radiusM,
        `${lat}° ${radiusM} m, resolution ${getResolution(cell)}: ${edges}`,
      );
    }
});

test('Open AR Cloud Tile38 server: nearby search with its key', async (t) => {
  const { get, asked } = await route(t, {
    env: {
      ...oscp({
        id: 'lab',
        name: 'Lab',
        api: 'nearby',
        baseUrl: 'https://scd.example.org',
        apiKeyEnv: 'LAB_KEY',
        launchUrlTemplate: 'https://viewer.example.org/?id={id}',
      }),
      LAB_KEY: 'secret-lab-key',
    },
    // As SCD-FastAPI-Tile38's README shows it.
    upstream: () =>
      Response.json({
        data: [
          {
            distance: 214,
            id: 'uuid1',
            object: {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [-122.4, 37.79] },
              properties: {
                id: 'uuid1',
                content: [
                  {
                    contenttype: 'model/gltf+json',
                    description: 'test model',
                    geopose: { position: { h: 10, lat: 37.79, lon: -122.4 } },
                    url: 'http://path_to_model',
                  },
                ],
              },
            },
          },
        ],
      }),
  });
  const { body } = await get(PATH);
  assert.equal(asked[0].url.pathname, '/search/nearby');
  assert.equal(asked[0].headers['x-api-key'], 'secret-lab-key');
  assert.equal(body.records[0].title, 'test model');
  assert.equal(body.records[0].contents.kind, 'model');
  assert.equal(body.records[0].link, 'https://viewer.example.org/?id=uuid1');
  assert.ok(!JSON.stringify(body).includes('secret-lab-key'));
  const foreign = await get(PATH, {
    headers: { 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(foreign.status, 403, 'another site cannot spend the key');
});

test('MeshMap: only public pins, with the key in its header', async (t) => {
  const { get, asked } = await route(t, {
    env: {
      MESHMAP_API_URL: 'https://mesh.example.com',
      MESHMAP_API_KEY: 'secret-mesh-key',
    },
    upstream: () =>
      Response.json({
        pins: [
          { id: 1, visibility: 'public', title: 'Open', ...pin },
          { id: 2, visibility: 'private', title: 'Closed', ...pin },
          { id: 3, title: 'Unsaid', ...pin },
        ],
      }),
  });
  const { body } = await get(PATH);
  assert.equal(asked[0].headers['x-app-api-key'], 'secret-mesh-key');
  assert.deepEqual(
    body.records.map(({ title }) => title),
    ['Open'],
  );
  assert.ok(!JSON.stringify(body).includes('secret-mesh-key'));
});
const pin = { latitude: 37.79, longitude: -122.4 };

test('a 429 pauses that provider alone and serves its saved copy', async (t) => {
  let at = 1_000_000;
  let limited = false;
  const { get, asked } = await route(t, {
    env: { ...GEOVERSE, GEOVERSE_SAMPLE_DATA: '1' },
    now: () => at,
    upstream: () =>
      limited
        ? new Response('', { status: 429, headers: { 'Retry-After': '90' } })
        : Response.json({ experiences: [experience()] }),
  });
  await get(PATH);
  await get(PATH);
  assert.equal(asked.length, 1, 'a fresh answer is reused');
  limited = true;
  at += 61_000;
  const stale = await get(PATH);
  assert.equal(status(stale.body, 'geoverse'), 'stale');
  assert.equal(status(stale.body, 'geoverse-sample'), 'ok');
  assert.ok(stale.body.records.some(({ id }) => id === 'geoverse:a/1'));
  const elsewhere = await get('/?lat=10&lon=10&radiusM=3000');
  assert.equal(status(elsewhere.body, 'geoverse'), 'rate-limited');
  assert.equal(elsewhere.body.providers[0].retryInSec, 90);
  assert.equal(asked.length, 2, 'nothing is sent during the pause');
  at += 90_000;
  limited = false;
  const back = await get('/?lat=10&lon=10&radiusM=3000');
  assert.equal(status(back.body, 'geoverse'), 'ok');
});

test('broken answers are errors, never empty results', async (t) => {
  const bodies = [
    () => new Response('nope', { status: 500 }),
    () => new Response('<html>'),
    () => Response.json({ rows: [] }),
    () => Response.json({ experiences: [{ id: 'a' }] }),
    () => new Response('x'.repeat(3 * 1024 * 1024)),
  ];
  const { get } = await route(t, {
    env: GEOVERSE,
    upstream: () => bodies.shift()(),
  });
  for (let lat = 1; bodies.length; lat++) {
    const { body } = await get(`/?lat=${lat}&lon=1&radiusM=3000`);
    assert.equal(status(body, 'geoverse'), 'error', `answer ${lat}`);
  }
});

test('the route checks its query, its method and its own rate', async (t) => {
  const { get, asked } = await route(t, {
    env: { ...GEOVERSE, GEV_RATELIMIT_AR_PER_MIN: '6' },
    upstream: () => Response.json({ experiences: [] }),
  });
  for (const query of [
    '',
    '?lat=&lon=1&radiusM=500',
    '?lat=91&lon=1&radiusM=500',
    '?lat=1&lon=1&radiusM=1e9',
  ])
    assert.equal((await get(`/${query}`)).status, 400, query);
  assert.equal((await get(PATH, { method: 'POST' })).status, 405);
  assert.equal((await get('/other')).status, 404);
  const skipped = await get(`${PATH}&skip=geoverse`);
  assert.equal(status(skipped.body, 'geoverse'), 'skipped');
  assert.equal(asked.length, 0);
  assert.equal((await get(PATH)).status, 200);
  const over = await get(PATH);
  assert.equal(over.status, 429);
  assert.equal(over.headers.get('retry-after'), '60');
});

test('provider addresses and pauses are bounded', (t) => {
  t.mock.method(console, 'warn', () => {});
  assert.equal(providerBaseUrl('http://api.example.com'), null);
  assert.equal(providerBaseUrl('https://user:pw@api.example.com'), null);
  assert.equal(
    providerBaseUrl('http://localhost:8032/'),
    'http://localhost:8032',
  );
  assert.equal(retryAfterSec('5', 0), 5);
  assert.equal(retryAfterSec('99999', 0), 900);
  assert.equal(retryAfterSec('Thu, 01 Jan 1970 00:00:20 GMT', 0), 20);
  assert.equal(retryAfterSec(null, 0), 30);
  const ids = (env) => buildArProviders(env).map(({ id }) => id);
  assert.deepEqual(ids({ OSCP_INSTANCES_JSON: '{bad' }).length, 3);
  assert.deepEqual(
    ids(oscp({ id: 'a', baseUrl: 'http://plain.example.org' })).length,
    3,
  );
  assert.ok(
    ids(oscp({ id: 'a', baseUrl: 'https://a.example.org' })).includes('oscp:a'),
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arTiming,
  isSameArSearch,
  normalizeArSnapshot,
  passesArFilters,
} from './records.js';
import { createArExperiencesSource } from './source.js';

const providers = [
  { id: 'one', label: 'One', status: 'ok', color: 'red;}' },
  { id: 'demo', label: 'Demo', status: 'ok', sample: true },
];
const record = (extra) => ({
  id: 'one:a',
  providerId: 'one',
  lat: 1,
  lon: 2,
  distanceM: 5,
  ...extra,
});

test('keeps only web links, known providers and real positions', () => {
  const snapshot = normalizeArSnapshot({
    providers,
    records: [
      record({ link: 'javascript:alert(1)' }),
      record({ id: 'one:b', link: 'https://a.example/' }),
      record({ id: 'demo:c', providerId: 'demo', link: 'https://a.example/' }),
      record({ id: 'one:d', appLink: 'arpoisedeeplink://DeeplinkLayer?x' }),
      record({ id: 'x:e', providerId: 'unknown' }),
      record({ id: 'one:f', lat: null }),
    ],
  });
  assert.deepEqual(
    snapshot.records.map(({ id, link, appLink }) => [id, link, appLink]),
    [
      ['one:a', null, null],
      ['one:b', 'https://a.example/', null],
      // A made-up place has nothing to open.
      ['demo:c', null, null],
      // Only ARpoise may name its app.
      ['one:d', null, null],
    ],
  );
  assert.equal(snapshot.providers[0].color, '#4aa8ff');
  assert.equal(normalizeArSnapshot({ records: [] }), null);
});

test('timing and filters', () => {
  const at = (startsAtMs, endsAtMs) => arTiming({ startsAtMs, endsAtMs }, 100);
  assert.equal(at(null, null), 'always');
  assert.equal(at(50, null), 'now');
  assert.equal(at(50, 150), 'now');
  assert.equal(at(150, null), 'upcoming');
  assert.equal(at(50, 99), 'ended');
  const near = { startsAtMs: null, endsAtMs: null, distanceM: 1000 };
  const filters = { past: false, upcoming: true, near: true };
  assert.equal(passesArFilters(near, filters, 0), true);
  assert.equal(
    passesArFilters({ ...near, distanceM: 1001 }, filters, 0),
    false,
  );
});

test('a small camera move is the same search, by how far the providers look', () => {
  const from = { lat: 0, lon: 179.999, radiusM: 10_000 };
  const moved = { ...from, lon: -179.999 };
  assert.equal(isSameArSearch(from, moved, 5000), true);
  assert.equal(isSameArSearch(from, moved, 1500), false);
  assert.equal(isSameArSearch(from, { ...from, radiusM: 13_000 }, 5000), false);
  assert.equal(isSameArSearch(null, from, 5000), false);
});

test('the source passes on what to skip and how long to wait', async () => {
  const asked = [];
  const responses = [
    Response.json({ providers, records: [] }),
    Response.json({}, { status: 429, headers: { 'Retry-After': '7' } }),
    Response.json({ nope: true }),
  ];
  const source = createArExperiencesSource({
    fetchImpl: async (url) => {
      asked.push(url);
      return responses.shift();
    },
  });
  const query = { lat: 1, lon: 2, radiusM: 300, skip: ['one', 'demo'] };
  assert.equal((await source.getSnapshot(query)).providers.length, 2);
  assert.equal(
    asked[0],
    '/api/ar-experiences?lat=1&lon=2&radiusM=300&skip=one%2Cdemo',
  );
  await assert.rejects(source.getSnapshot(query), { retryInSec: 7 });
  await assert.rejects(source.getSnapshot(query), /Malformed/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arExperienceTiming,
  describeArExperience,
  describeArResultNote,
  formatArDistance,
  normalizeArProvenance,
} from './arExperienceView.js';

const NOW = Date.parse('2027-01-10T12:00:00.000Z');
const experience = {
  id: 'one',
  providerId: 'geoverse',
  providerLabel: 'Geoverse',
  title: 'One',
  description: null,
  creator: null,
  altitudeM: null,
  distanceM: 1200,
  contentType: null,
  launchUrl: null,
  sourceUrl: null,
  updatedAt: null,
  startsAt: null,
  endsAt: null,
  attribution: 'Geoverse',
};

test('timing separates always, now, upcoming and ended', () => {
  const at = (startsAt, endsAt) =>
    arExperienceTiming({ startsAt, endsAt }, NOW);
  assert.equal(at(null, null), 'always');
  assert.equal(at('2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'), 'now');
  assert.equal(at('2027-02-01T00:00:00Z', null), 'upcoming');
  assert.equal(at('2027-01-01T00:00:00Z', '2027-01-02T00:00:00Z'), 'ended');
  assert.equal(at('not a date', null), 'always');
});

test('unknown provenance is never promoted to live', () => {
  assert.equal(normalizeArProvenance(undefined), 'live');
  assert.equal(normalizeArProvenance('live'), 'live');
  assert.equal(normalizeArProvenance('modeled'), 'sample');
});

test('details leave out what the provider did not send and say when height is a guess', () => {
  const details = describeArExperience(experience, { nowMs: NOW });
  assert.deepEqual(
    details.facts.map(({ id }) => id),
    ['distance', 'height'],
  );
  assert.equal(details.facts[0].text, '1.2 km from the center of your search');
  assert.match(details.facts[1].text, /placed on the ground/);
  assert.equal(details.notice, null);
  assert.equal(details.launch.available, false);
  assert.match(details.launch.hint, /give a link/);
});

test('a stale provider marks its details as a saved copy', () => {
  const details = describeArExperience(experience, { nowMs: NOW, stale: true });
  assert.equal(details.noticeKind, 'stale');
});

test('the result note covers mixed sample data and a shorter provider reach', () => {
  const note = describeArResultNote({
    sampleCount: 2,
    shown: 5,
    hidden: { past: 1 },
    radiusM: 20_000,
    providers: [
      { label: 'Geoverse', coverageLimited: true, effectiveRadiusM: 5000 },
    ],
  });
  assert.equal(
    note,
    '2 of 5 are sample data, not live. 1 hidden by filters. Geoverse searched 5 km around the map center, not the whole view.',
  );
  assert.equal(formatArDistance(12_400), '12 km');
  assert.equal(formatArDistance(0), '1 m');
});

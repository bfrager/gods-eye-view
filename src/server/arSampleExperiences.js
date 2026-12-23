/**
 * Made-up nearby experiences for demos and tests, in the payload shape that the
 * Geoverse provider reads. Nothing here is a real experience, creator or venue
 * partnership. The records run through the same normalizer as a real response;
 * they are served only while GEOVERSE_SAMPLE_DATA is on and always carry sample
 * provenance.
 */

const DAY_MS = 24 * 60 * 60_000;
const SAMPLE_CREATOR = 'Sample Studio';

// Offsets are days from the moment of the request, so a demo always holds one
// of each kind: always on, on now, not open yet, and ended.
const SAMPLE_RECORDS = Object.freeze([
  {
    id: 'sample-bridge-whale',
    name: 'Sample: Whale Under the Bridge',
    description:
      'A life-size whale surfaces beside the south tower and swims toward the bay.',
    lat: 37.8105,
    lng: -122.477,
    altitude: 40,
    updatedDay: -6,
  },
  {
    id: 'sample-fog-choir',
    name: 'Sample: Fog Choir',
    description: 'Twelve floating bells that ring louder as the fog thickens.',
    lat: 37.8078,
    lng: -122.4752,
    startsDay: -4,
    endsDay: 24,
    updatedDay: -4,
  },
  {
    id: 'sample-presidio-owls',
    name: 'Sample: Night Owls of the Grove',
    description: 'Paper owls follow you between the trees after sunset.',
    lat: 37.8021,
    lng: -122.4662,
    startsDay: 12,
    endsDay: 60,
    updatedDay: -1,
  },
  {
    id: 'sample-pyramid-signal',
    name: 'Sample: Pyramid Signal',
    description:
      'A column of light climbs the tower and shows the wind at the top.',
    lat: 37.7951,
    lng: -122.4029,
    altitude: 90,
    updatedDay: -2,
  },
  {
    id: 'sample-ferry-tide',
    name: 'Sample: Tide Line 2100',
    description:
      'Walk the waterfront as it might look with the water a meter higher.',
    lat: 37.7956,
    lng: -122.3934,
    startsDay: -10,
    endsDay: 35,
    updatedDay: -9,
  },
  {
    id: 'sample-market-lanterns',
    name: 'Sample: Lantern Market',
    description: 'A night market that closed last week.',
    lat: 37.7929,
    lng: -122.3971,
    startsDay: -30,
    endsDay: -7,
    updatedDay: -30,
  },
  {
    id: 'sample-garden-koi',
    name: 'Sample: Koi Over the Garden',
    description: 'Giant koi drift between the towers above the rooftop park.',
    lat: 37.7897,
    lng: -122.3966,
    altitude: 60,
    updatedDay: -3,
  },
  {
    id: 'sample-square-orchestra',
    name: 'Sample: Pocket Orchestra With a Rather Long Title for Testing',
    description: 'Tiny musicians set up on whatever flat surface you point at.',
    lat: 37.7879,
    lng: -122.4075,
    updatedDay: -14,
  },
  {
    id: 'sample-mission-mural',
    name: 'Sample: Mural That Paints Itself',
    description: 'Brush strokes appear in the order they were first drawn.',
    lat: 37.7602,
    lng: -122.4149,
    updatedDay: -5,
  },
  {
    id: 'sample-park-comet',
    name: 'Sample: Backyard Comet',
    description: 'A slow comet you can walk around. Opens next month.',
    lat: 37.7597,
    lng: -122.4271,
    startsDay: 30,
    updatedDay: -1,
  },
]);

function isoDay(now, offset) {
  return Number.isFinite(offset)
    ? new Date(now + offset * DAY_MS).toISOString()
    : undefined;
}

/** @returns {{experiences: object[]}} A Geoverse-shaped nearby payload. */
export function buildArSamplePayload(query, { now = Date.now(), distance }) {
  const experiences = SAMPLE_RECORDS.map(
    ({ startsDay, endsDay, updatedDay, ...record }) => ({
      ...record,
      creatorName: SAMPLE_CREATOR,
      distanceM: distance(query.lat, query.lon, record.lat, record.lng),
      startsAt: isoDay(now, startsDay),
      endsAt: isoDay(now, endsDay),
      updatedAt: isoDay(now, updatedDay),
    }),
  )
    .filter(({ distanceM }) => distanceM <= query.radiusM)
    .sort((a, b) => a.distanceM - b.distanceM);
  return { experiences };
}

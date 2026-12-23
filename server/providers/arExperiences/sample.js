/**
 * Made-up places for demos and tests, in the shape a Geoverse server answers
 * with. Nothing here is a real experience, creator or venue. Served only while
 * GEOVERSE_SAMPLE_DATA is on, and always marked as sample data.
 */

const DAY_MS = 24 * 60 * 60_000;

// Days run from the moment of the request, so there is always one of each
// kind: always on, on now, not open yet, and ended.
const SAMPLES = [
  {
    id: 'bridge-whale',
    name: 'Sample: Whale Under the Bridge',
    description:
      'A life-size whale surfaces beside the south tower and swims toward the bay.',
    lat: 37.8105,
    lng: -122.477,
  },
  {
    id: 'fog-choir',
    name: 'Sample: Fog Choir',
    description: 'Twelve floating bells that ring louder as the fog thickens.',
    lat: 37.8078,
    lng: -122.4752,
    starts: -4,
    ends: 24,
  },
  {
    id: 'pyramid-signal',
    name: 'Sample: Pyramid Signal',
    description:
      'A column of light climbs the tower and shows the wind at the top.',
    lat: 37.7951,
    lng: -122.4029,
  },
  {
    id: 'ferry-tide',
    name: 'Sample: Tide Line 2100',
    description:
      'Walk the waterfront as it might look with the water a metre higher.',
    lat: 37.7956,
    lng: -122.3934,
    starts: -10,
    ends: 35,
  },
  {
    id: 'market-lanterns',
    name: 'Sample: Lantern Market',
    description: 'A night market that closed last week.',
    lat: 37.7929,
    lng: -122.3971,
    starts: -30,
    ends: -7,
  },
  {
    id: 'garden-koi',
    name: 'Sample: Koi Over the Garden',
    description: 'Giant koi drift between the towers above the rooftop park.',
    lat: 37.7897,
    lng: -122.3966,
  },
  {
    id: 'square-orchestra',
    name: 'Sample: Pocket Orchestra With a Rather Long Title for Testing',
    description: 'Tiny musicians set up on whatever flat surface you point at.',
    lat: 37.7879,
    lng: -122.4075,
  },
  {
    id: 'park-comet',
    name: 'Sample: Backyard Comet',
    description: 'A slow comet you can walk around. Opens next month.',
    lat: 37.7875,
    lng: -122.4001,
    starts: 30,
  },
];

/** @returns {{experiences: object[]}} A Geoverse-shaped answer. */
export function buildArSample(nowMs) {
  const day = (offset) =>
    offset === undefined
      ? undefined
      : new Date(nowMs + offset * DAY_MS).toISOString();
  return {
    experiences: SAMPLES.map(({ starts, ends, ...place }) => ({
      ...place,
      creatorName: 'Sample Studio',
      startsAt: day(starts),
      endsAt: day(ends),
    })),
  };
}

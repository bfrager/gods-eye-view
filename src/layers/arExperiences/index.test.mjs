import test from 'node:test';
import assert from 'node:assert/strict';
import { toLonLatH } from '../../geo/ellipsoid.js';
import { bindFakeDraw } from '../../testSupport/fakeDrawPort.mjs';
import * as picking from '../../data/pickRegistry.js';
import { describeEntity } from '../../data/entityContext.js';
import { createArExperiencesLayer, normalizeArSnapshot } from './index.js';

const NOW = Date.UTC(2026, 11, 23);
const DAY = 86_400_000;

const provider = (id, extra = {}) => ({
  id,
  label: id.toUpperCase(),
  status: 'ok',
  color: '#44d7b6',
  attribution: id,
  maxRadiusM: 5000,
  ...extra,
});
const place = (id, extra = {}) => ({
  id: `one:${id}`,
  providerId: 'one',
  title: id,
  lat: 37.79,
  lon: -122.4,
  distanceM: 100,
  link: `https://ar.example/e/${id}`,
  ...extra,
});
const answer = (records = [], providers = [provider('one')]) =>
  normalizeArSnapshot({ fetchedAt: NOW, providers, records });

async function settle() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

function harness({ answers = [], opensApps = false, sceneHeight } = {}) {
  const viewer = {};
  const { draw } = bindFakeDraw(viewer, {
    query: { sampleHeightNow: () => sceneHeight ?? null },
  });
  const state = {
    now: NOW,
    query: { lat: 37.79, lon: -122.4, radiusM: 3000 },
    hit: null,
    cardHit: null,
    timers: new Map(),
    queries: [],
    cards: [],
    opened: [],
    apps: [],
    credits: [],
    paints: 0,
  };
  let click = null;
  let nextTimer = 1;
  picking.setClickCardHitTest(() => state.cardHit);
  const layer = createArExperiencesLayer({
    source: {
      async getSnapshot(query, { signal }) {
        state.queries.push({ ...query, signal });
        const next = answers.shift();
        if (next instanceof Error) throw next;
        return next;
      },
    },
    overlayHost: {
      setEntries: (_source, entries) => state.cards.push(entries),
      setVisible() {},
    },
    picking,
    pointer: { isPointerFree: () => true },
    openExternal: (url) => state.opened.push(url),
    openApp: (url) => state.apps.push(url),
    opensApps: () => opensApps,
    credit: (_viewer, { id }) => state.credits.push(id),
    now: () => state.now,
    queryOf: () => state.query,
    input: () => ({
      onClick(callback) {
        click = callback;
        return () => (click = null);
      },
    }),
    setTimer: (callback, ms) => {
      state.timers.set(nextTimer, { callback, at: state.now + ms });
      return nextTimer++;
    },
    clearTimer: (id) => state.timers.delete(id),
  });
  layer.init(viewer, { panel: { invalidate: () => state.paints++ } });
  return {
    layer,
    state,
    markers: () => [...draw.find('ar-experiences:markers').items.values()],
    pickMarker(id) {
      state.hit = { set: 'ar-experiences:markers', id: `ar-experience:${id}` };
      click({ topHit: state.hit, position: { x: 1, y: 1 } });
    },
    clickNothing: () => click({ topHit: null, position: { x: 1, y: 1 } }),
    async advance(ms) {
      const end = state.now + ms;
      for (;;) {
        const due = [...state.timers].find(([, timer]) => timer.at <= end);
        if (!due) break;
        state.timers.delete(due[0]);
        state.now = Math.max(state.now, due[1].at);
        due[1].callback();
        await settle();
      }
      state.now = end;
    },
  };
}

async function shown(options) {
  const h = harness(options);
  h.layer.enable();
  await h.layer.update();
  return h;
}

test('draws a marker per place that passes the filters, and credits who was asked', async () => {
  const { layer, markers, state } = await shown({
    answers: [
      answer([
        place('always'),
        place('ended', { endsAtMs: NOW - DAY }),
        place('soon', { startsAtMs: NOW + DAY }),
        place('nearer', { distanceM: 50 }),
      ]),
    ],
  });
  assert.equal(layer.getStats().count, 3);
  assert.deepEqual(
    markers().map(({ id, height }) => [id, height]),
    [
      ['ar-experience:one:always', 'clampGround'],
      ['ar-experience:one:soon', 'clampGround'],
      ['ar-experience:one:nearer', 'clampGround'],
    ],
  );
  assert.deepEqual(state.credits, ['one']);

  layer.setParams({ past: true });
  assert.equal(layer.getStats().count, 4);
  layer.setParams({ past: false, upcoming: false });
  assert.equal(layer.getStats().count, 2);
  assert.equal(state.queries.length, 1, 'filters need no new search');
  assert.deepEqual(layer.getParams(), {
    past: false,
    upcoming: false,
    near: false,
    icons: 'content',
  });
});

test('the row offers a chip per provider, the filters and the nearest places', async () => {
  const { layer, state } = await shown({
    answers: [
      answer(
        [place('far', { distanceM: 2400 }), place('near')],
        [
          provider('one'),
          provider('two', { status: 'unconfigured' }),
          provider('three', { status: 'off' }),
        ],
      ),
      answer(),
    ],
  });
  const { chips, list } = layer.getRowControls();
  assert.deepEqual(
    chips.map(({ id, active, disabled }) => [id, active, Boolean(disabled)]),
    [
      ['provider:one', true, false],
      ['provider:two', false, true],
      ['provider:three', false, true],
      ['past', false, false],
      ['upcoming', true, false],
      ['near', false, false],
    ],
  );
  assert.equal(chips[0].count, 2);
  assert.match(chips[1].title, /Not set up/);
  assert.match(chips[2].title, /Switched off/);
  assert.deepEqual(
    list.items.map(({ text }) => text),
    ['near', 'far'],
  );

  layer.setParams(chips[0].params);
  assert.equal(layer.getStats().status, 'empty');
  assert.match(layer.getStats().statusMessage, /switched off/);
  const clear = layer
    .getRowControls()
    .chips.find(({ id }) => id === 'clear-filters');
  layer.setParams(clear.params);
  await settle();
  assert.equal(state.queries.length, 2, 'a provider turned on is asked');
});

test('markers show what each place holds, or one cube for all', async () => {
  const { layer, markers, state } = await shown({
    answers: [
      answer([
        place('fish', { subject: 'sealife', contents: { kind: 'model' } }),
        place('film', { contents: { kind: 'video' } }),
        place('odd', { subject: 'constructor', contents: { kind: 'new' } }),
        place('plain'),
      ]),
    ],
  });
  const looks = () => new Set(markers().map(({ image }) => image)).size;
  assert.equal(looks(), 3, 'an unknown one draws as the cube');
  const pick = (id) =>
    layer.getRowControls().segmented.options.find((option) => option.id === id);
  assert.equal(pick('ar-icons-content').active, true);
  layer.setParams(pick('ar-icons-generic').params);
  assert.equal(looks(), 1);
  assert.equal(pick('ar-icons-generic').active, true);
  assert.equal(layer.getParams().icons, 'generic');
  layer.setParams({ icons: 'anything' });
  assert.equal(layer.getParams().icons, 'generic');
  assert.equal(state.queries.length, 1, 'icons need no new search');
});

test('both cards say what is inside, and own up to a guess', async () => {
  const { layer, state, pickMarker } = await shown({
    answers: [
      answer([
        place('flux', {
          subject: 'plants',
          contents: { kind: 'model', count: 12, more: true, animated: true },
          keywords: ['forest', 'climate'],
          visibleM: 300,
        }),
        place('page', { contentType: 'X-NEW' }),
      ]),
    ],
  });
  pickMarker('one:flux');
  const { details } = state.cards.at(-1)[0];
  assert.ok(details.includes('Contents: 12+ 3D objects\u00a0· Animated'));
  assert.ok(details.includes('Likely subject: Plants and trees'));
  const manager = {
    isEnabled: () => true,
    layers: new Map([['ar-experiences', { enabled: true, module: layer }]]),
    getAll: () => [{ id: 'ar-experiences', name: 'AR Experiences' }],
  };
  const card = (id) =>
    describeEntity(manager, { layerId: 'ar-experiences', id });
  const flux = card('one:flux');
  const facts = Object.fromEntries(
    flux.facts.map(({ label, value }) => [label, value]),
  );
  assert.deepEqual(flux.headline, ['arContents', 'arSubject']);
  assert.equal(facts.Contents, '12+ 3D objects\u00a0· Animated');
  assert.equal(facts['Likely subject'], 'Plants and trees');
  assert.equal(facts.Keywords, 'forest, climate');
  assert.match(facts['Visible within'], /300/);
  assert.equal(flux.arMark, 'plants');
  assert.ok(!flux.facts.some(({ field }) => field === 'arMark'));
  // A type not known here is shown as the provider wrote it.
  const page = card('one:page');
  assert.ok(page.facts.some(({ value }) => value === 'X-NEW'));
  assert.equal(page.arMark, 'model');
});

test('a click selects a place; its card opens the link, and empty map clears it', async () => {
  const { layer, state, pickMarker, clickNothing } = await shown({
    answers: [answer([place('whale', { description: 'Swims.' })])],
  });
  pickMarker('one:whale');
  const [card] = state.cards.at(-1);
  assert.equal(card.title, 'whale');
  assert.ok(card.details.includes('Swims.'));
  assert.match(card.details.at(-1), /ar\.example/);
  card.activate();
  assert.deepEqual(state.opened, ['https://ar.example/e/whale']);
  assert.equal(layer.recordIdForPick('ar-experience:one:whale'), 'one:whale');

  clickNothing();
  assert.deepEqual(state.cards.at(-1), []);
});

test('an app link opens only where the app can be', async () => {
  const arpoise = provider('arpoise', { ownRange: true, label: 'ARpoise' });
  const flux = {
    ...place('91'),
    id: 'arpoise:91',
    providerId: 'arpoise',
    link: 'https://www.arpoise.com',
    appLink: 'arpoisedeeplink://DeeplinkLayer?Flux',
  };
  const desktop = await shown({ answers: [answer([flux], [arpoise])] });
  desktop.pickMarker('arpoise:91');
  desktop.state.cards.at(-1)[0].activate();
  assert.deepEqual(desktop.state.opened, ['https://www.arpoise.com']);

  const phone = await shown({
    answers: [answer([flux], [arpoise])],
    opensApps: true,
  });
  phone.pickMarker('arpoise:91');
  phone.state.cards.at(-1)[0].activate();
  assert.deepEqual(phone.state.apps, ['arpoisedeeplink://DeeplinkLayer?Flux']);
  assert.match(phone.layer.getRowControls().info, /inside its own range/);
});

test('a made-up place says so everywhere and opens nothing', async () => {
  const { layer, state, pickMarker } = await shown({
    answers: [answer([place('koi')], [provider('one', { sample: true })])],
  });
  pickMarker('one:koi');
  const [card] = state.cards.at(-1);
  assert.match(card.details[0], /not live/);
  assert.equal(card.interactive, false);
  assert.match(layer.getRowControls().info, /made up/);
  const entity = describeEntity(
    {
      isEnabled: () => true,
      layers: new Map([['ar-experiences', { enabled: true, module: layer }]]),
      getAll: () => [{ id: 'ar-experiences', name: 'AR Experiences' }],
    },
    { layerId: 'ar-experiences', id: 'one:koi' },
  );
  assert.equal(entity.title, 'koi');
  assert.match(entity.warnings[0], /not live/);
  assert.deepEqual(entity.links, []);
});

test('one provider failing keeps the others and names the one', async () => {
  const { layer } = await shown({
    answers: [
      answer(
        [place('a')],
        [provider('one'), provider('two', { status: 'error' })],
      ),
    ],
  });
  const stats = layer.getStats();
  assert.equal(stats.count, 1);
  assert.equal(stats.error, 'TWO didn’t answer');
  assert.notEqual(stats.status, 'unavailable');
});

test('a paused provider counts down, then is asked again', async () => {
  const { layer, state, advance } = await shown({
    answers: [
      answer([], [provider('one', { status: 'rate-limited', retryInSec: 3 })]),
      answer([place('back')]),
    ],
  });
  assert.equal(layer.getStats().retryInSec, 3);
  assert.match(layer.getStats().error, /asked for a pause/);
  const paints = state.paints;
  await advance(1000);
  assert.equal(layer.getStats().retryInSec, 2);
  assert.ok(state.paints > paints, 'the row repaints as it counts');
  await advance(2000);
  assert.equal(state.queries.length, 2);
  assert.equal(layer.getStats().error, null);
  assert.equal(layer.getStats().count, 1);
});

test('this server refusing searches holds back every search, and keeps the places', async () => {
  const { layer, state, advance } = await shown({
    answers: [
      answer([place('a')]),
      Object.assign(new Error('429'), { retryInSec: 10 }),
      answer([place('a')]),
    ],
  });
  await layer.update();
  await layer.update();
  assert.equal(state.queries.length, 2, 'nothing is sent during the pause');
  assert.equal(layer.getStats().count, 1);
  assert.equal(layer.getStats().stale, true);
  assert.equal(layer.getStats().retryInSec, 10);
  await advance(10_000);
  assert.equal(state.queries.length, 3);
  assert.equal(layer.getStats().error, null);
});

test('a failed search is unavailable with nothing shown, and drops old places in time', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { layer, state } = await shown({
    answers: [new Error('down'), answer([place('a')]), new Error('down')],
  });
  assert.equal(layer.getStats().status, 'unavailable');
  await layer.update();
  assert.equal(layer.getStats().error, null);
  state.now += 16 * 60_000;
  await layer.update();
  assert.equal(layer.getStats().count, 0);
  assert.equal(layer.getStats().status, 'unavailable');
});

test('says why the map is empty', async () => {
  const far = await shown({
    answers: [answer([], [provider('one', { maxRadiusM: 1500 })])],
  });
  assert.equal(far.layer.getStats().status, 'empty');
  assert.match(
    far.layer.getStats().statusMessage,
    /within.*1\.5.*km.*of the map centre/,
  );

  const none = await shown({
    answers: [answer([], [provider('one', { status: 'unconfigured' })])],
  });
  assert.match(none.layer.getStats().error, /No AR provider is set up/);

  const high = harness();
  high.state.query = { tooHigh: true };
  high.layer.enable();
  await high.layer.update();
  assert.equal(high.layer.getStats().status, 'zoom-in');
  assert.equal(high.state.queries.length, 0);
});

test('turning it off stops the search, the timers and the clicks', async () => {
  const { layer, state, markers } = await shown({
    answers: [
      answer(
        [place('a')],
        [provider('one', { status: 'stale', retryInSec: 60 })],
      ),
      new Promise(() => {}),
    ],
  });
  assert.equal(layer.getStats().stale, true);
  void layer.update();
  layer.disable();
  assert.equal(state.queries.at(-1).signal.aborted, true);
  assert.equal(state.timers.size, 0);
  assert.deepEqual(layer.getAnalystRecords(), []);
  layer.destroy();
  assert.ok(markers);
});

test('the card stands at the scene’s ground where no height was read', async () => {
  const { state, pickMarker } = await shown({
    answers: [answer([place('munich')])],
    sceneHeight: 561,
  });
  pickMarker('one:munich');
  const { height } = toLonLatH(state.cards.at(-1)[0].position());
  assert.equal(Math.round(height), 561);
});

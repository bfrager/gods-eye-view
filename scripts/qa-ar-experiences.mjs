#!/usr/bin/env node
/**
 * Browser proof and screenshots for the AR Experiences layer.
 *
 *   GEOVERSE_SAMPLE_DATA=1 npm run dev
 *   node scripts/qa-ar-experiences.mjs --url http://localhost:4173
 *
 * On a desktop and a phone viewport it turns the layer on from its row, clicks
 * a marker, reads the map card and the item card, uses the filters, and checks
 * what the row says when there is nothing, when the search fails and when it
 * is rate limited. Those last two answer the page's own request, so no
 * provider is contacted. The places are the server's made-up samples.
 *
 * `--live` adds one lookup of ARpoise's real directory in Munich.
 *
 * Screenshots go to qa-shots/ar-experiences/ (git-ignored) or `--out <dir>`.
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const APP_URL = option(
  '--url',
  process.env.QA_BASE_URL || 'http://localhost:4173',
);
const OUT = path.resolve(option('--out', 'qa-shots/ar-experiences'));
const LAYER_ID = 'ar-experiences';
const ROW = `[data-layer-id="${LAYER_ID}"]`;
const VIEWPORTS = {
  desktop: { width: 1440, height: 900, deviceScaleFactor: 2 },
  phone: {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
};
const SAN_FRANCISCO = { lon: -122.4, lat: 37.791, height: 3200 };
const MUNICH = { lon: 11.5755, lat: 48.1385, height: 1500 };
const OCEAN = { lon: -140, lat: 30, height: 6000 };

fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name, passed, detail) => {
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}`);
  if (passed) return;
  failures += 1;
  if (detail !== undefined) console.log(`       ${JSON.stringify(detail)}`);
};

const executablePath = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  await puppeteer.executablePath().catch(() => null),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((candidate) => candidate && fs.existsSync(candidate));
const browser = await puppeteer.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
  args:
    process.platform === 'darwin'
      ? ['--use-angle=metal', '--enable-gpu']
      : ['--use-gl=angle', '--use-angle=swiftshader'],
});

async function run(name, viewport) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewport(viewport);
  let mode = 'server';
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    if (mode === 'server' || !request.url().includes('/api/ar-experiences'))
      return request.continue();
    return request.respond(
      mode === 'limited'
        ? {
            status: 429,
            headers: { 'Retry-After': '20' },
            contentType: 'application/json',
            body: '{"error":"rate_limited"}',
          }
        : { status: 503, contentType: 'application/json', body: '{}' },
    );
  });

  const stats = () =>
    page.evaluate((id) => {
      const layer = window.__godsEyeView.dataManager.layers.get(id).module;
      return layer.getStats();
    }, LAYER_ID);
  const until = (test, value) =>
    page
      .waitForFunction(
        (id, key, want) => {
          const layer = window.__godsEyeView.dataManager.layers.get(id).module;
          const now = layer.getStats();
          return want === 'any' ? Boolean(now[key]) : now[key] === want;
        },
        { timeout: 20_000, polling: 100 },
        LAYER_ID,
        test,
        value,
      )
      .then(
        () => true,
        () => false,
      );
  const look = ({ lon, lat, height }) =>
    page.evaluate(
      (lon, lat, height) => {
        const { viewer } = window.__godsEyeView;
        viewer.camera.cancelFlight();
        viewer.camera.setView({
          destination: viewer.scene.globe.ellipsoid.cartographicToCartesian({
            longitude: (lon * Math.PI) / 180,
            latitude: (lat * Math.PI) / 180,
            height,
          }),
          orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
        });
        viewer.scene.requestRender();
      },
      lon,
      lat,
      height,
    );
  const tilesIn = () =>
    page
      .waitForFunction(
        () => window.__godsEyeView.viewer.scene.globe.tilesLoaded,
        { timeout: 20_000 },
      )
      .catch(() => {});
  const refresh = () =>
    page.evaluate(
      (id) => window.__godsEyeView.dataManager.refreshLayer(id),
      LAYER_ID,
    );
  /** Show the layer's row: the Data Layers panel, or its sheet on a phone. */
  const showRow = async (open = true) => {
    await page.evaluate(
      (selector, open) => {
        const tab = document.querySelector(
          '#mobile-tab-bar [data-mobile-sheet="layers"]',
        );
        if (document.body.classList.contains('mobile-shell') && tab) {
          if ((document.body.dataset.mobileSheet === 'layers') !== open)
            tab.click();
        } else {
          const panel = document.getElementById('data-panel');
          if (panel.classList.contains('collapsed') === open)
            panel.querySelector('[data-collapse-target="data-panel"]').click();
        }
        document.querySelector(selector)?.scrollIntoView({ block: 'center' });
      },
      ROW,
      open,
    );
    await sleep(900);
    await page.evaluate(
      (selector) =>
        document.querySelector(selector)?.scrollIntoView({ block: 'center' }),
      ROW,
    );
    await sleep(300);
  };
  const rowText = () =>
    page.$eval(ROW, (row) => row.textContent.replace(/\s+/g, ' ').trim());
  const shot = async (label) => {
    await tilesIn();
    await sleep(500);
    await page.screenshot({ path: path.join(OUT, `${name}-${label}.png`) });
  };
  const press = (selector) =>
    page.evaluate((s) => document.querySelector(s).click(), selector);
  /** Click the marker of the record whose title holds `title`. */
  const clickMarker = async (title) => {
    const at = await page.evaluate(
      (id, title) => {
        const { viewer, dataManager } = window.__godsEyeView;
        const record = dataManager.layers
          .get(id)
          .module.getAnalystRecords()
          .find((entry) => entry.title.includes(title));
        if (!record) return null;
        const carto = {
          longitude: (record.lon * Math.PI) / 180,
          latitude: (record.lat * Math.PI) / 180,
          height: 0,
        };
        carto.height = viewer.scene.globe.getHeight(carto) ?? 0;
        const point = viewer.scene.cartesianToCanvasCoordinates(
          viewer.scene.globe.ellipsoid.cartographicToCartesian(carto),
        );
        return point && { x: point.x, y: point.y };
      },
      LAYER_ID,
      title,
    );
    if (!at) return false;
    if (viewport.hasTouch) await page.touchscreen.tap(at.x, at.y);
    else await page.mouse.click(at.x, at.y);
    return page
      .waitForSelector('#entity-card[data-layer="ar-experiences"]', {
        timeout: 8000,
      })
      .then(
        () => true,
        () => false,
      );
  };
  const cardText = () =>
    page.$eval('#entity-card', (card) =>
      card.textContent.replace(/\s+/g, ' ').trim(),
    );
  const label = (text) => `${name}: ${text}`;

  try {
    const url = new URL(APP_URL);
    url.searchParams.set('welcome', '0');
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () =>
        window.__godsEyeView?.dataManager &&
        document.getElementById('loading-screen')?.classList.contains('hidden'),
      { timeout: 90_000 },
    );
    await sleep(3000);
    // The Stories invitation would cover the item card.
    await page.evaluate(() =>
      [...document.querySelectorAll('button')]
        .find((button) => button.textContent.trim() === 'Not now')
        ?.click(),
    );
    await look(SAN_FRANCISCO);
    await showRow();
    await press(`${ROW} .data-toggle-btn`);
    check(label('the row turns the layer on'), await until('count', 'any'));
    await tilesIn();
    const first = await stats();
    check(label('sample places are drawn'), first.count >= 4, first);
    const text = await rowText();
    check(label('the row says they are made up'), /made up/.test(text), text);
    await showRow();
    await shot('1-filters');

    const looks = () =>
      page.evaluate((id) => {
        const { dataManager } = window.__godsEyeView;
        const layer = dataManager.layers.get(id).module;
        return {
          icons: layer.getParams().icons,
          marks: new Set(layer.getAnalystRecords().map((r) => r.arMark)).size,
        };
      }, LAYER_ID);
    const icons = (style) => `${ROW} [data-chip-id="ar-icons-${style}"]`;
    const byContent = await looks();
    check(
      label('places are marked by what they hold'),
      byContent.icons === 'content' && byContent.marks >= 4,
      byContent,
    );
    await press(icons('generic'));
    await sleep(300);
    check(
      label('the Icons switch turns every marker generic'),
      (await looks()).icons === 'generic',
      await looks(),
    );
    await showRow();
    await shot('1b-generic-icons');
    await press(icons('content'));

    const past = `${ROW} [data-chip-id="past"]`;
    await press(past);
    await sleep(300);
    const withPast = await stats();
    check(
      label('Past shows the ended place too'),
      withPast.count === first.count + 1,
      { before: first.count, after: withPast.count },
    );
    await press(past);

    await showRow(false);
    await shot('2-map');
    check(
      label('a click on a marker opens the item card'),
      await clickMarker('Fog Choir').then(
        async (hit) => hit || clickMarker('Tide Line'),
      ),
    );
    const card = await cardText().catch(() => '');
    check(label('the card says it is not live'), /not live/.test(card), card);
    check(
      label('the card says what it seems to be about'),
      /Likely subject/i.test(card),
      card,
    );
    await shot('3-details');

    await showRow();
    mode = 'limited';
    await refresh();
    check(label('a rate limit counts down'), await until('retryInSec', 'any'));
    const limited = await stats();
    check(
      label('a rate limit keeps the places on the map'),
      limited.count > 0,
      limited,
    );
    await showRow();
    await shot('4-rate-limited');
    mode = 'server';
    check(
      label('it recovers by itself'),
      await page
        .waitForFunction(
          (id) =>
            window.__godsEyeView.dataManager.layers.get(id).module.getStats()
              .error === null,
          { timeout: 40_000, polling: 250 },
          LAYER_ID,
        )
        .then(
          () => true,
          () => false,
        ),
    );

    await look(OCEAN);
    check(
      label('moving the camera finds an empty place'),
      await until('status', 'empty'),
      await stats(),
    );
    await showRow();
    check(
      label('the row says how far it looked'),
      /No AR experiences within/.test(await rowText()),
      await rowText(),
    );
    await shot('5-empty');

    mode = 'down';
    await refresh();
    check(
      label('a failed search is reported'),
      await until('status', 'unavailable'),
      await stats(),
    );
    await showRow();
    await shot('6-error');
    mode = 'server';

    await look({ ...SAN_FRANCISCO, height: 2_000_000 });
    check(
      label('from far out it asks to zoom in'),
      await until('status', 'zoom-in'),
      await stats(),
    );
    await showRow();
    await shot('7-zoom-in');

    if (args.includes('--live')) {
      await look(MUNICH);
      check(
        label('LIVE: ARpoise lists a real place in Munich'),
        await until('count', 'any'),
        await stats(),
      );
      const [record] = await page.evaluate(
        (id) =>
          window.__godsEyeView.dataManager.layers
            .get(id)
            .module.getAnalystRecords(),
        LAYER_ID,
      );
      await showRow(false);
      check(
        label('LIVE: its marker opens the item card'),
        Boolean(record) && (await clickMarker(record.title)),
        record,
      );
      await shot('8-live-arpoise');
    }
    check(label('no uncaught page errors'), errors.length === 0, errors);
  } finally {
    await page.close();
  }
}

try {
  for (const [name, viewport] of Object.entries(VIEWPORTS))
    if (!args.includes('--only') || option('--only') === name)
      await run(name, viewport);
} catch (error) {
  check('the run finished', false, error.stack);
} finally {
  await browser.close();
}
console.log(failures ? `${failures} failed` : 'All passed');
console.log(`Screenshots: ${OUT}`);
process.exitCode = failures ? 1 : 0;

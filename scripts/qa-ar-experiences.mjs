#!/usr/bin/env node
/**
 * Browser proof and screenshots for the AR Experiences layer, on made-up data.
 *
 *   GEOVERSE_SAMPLE_DATA=1 npm run dev                 (one terminal)
 *   QA_BASE_URL=http://localhost:4173 node scripts/qa-ar-experiences.mjs
 *
 * Screenshots land in the gitignored qa-shots/ directory unless QA_SHOTS says
 * otherwise. Error and rate-limit states are produced by answering this page's
 * own /api/ar-content requests, so no provider is contacted.
 */
import { mkdir } from 'node:fs/promises';
import puppeteer from 'puppeteer';

const BASE = process.env.QA_BASE_URL || 'http://localhost:4173';
const SHOTS = process.env.QA_SHOTS || 'qa-shots/ar-experiences';
const VIEWS = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844, isMobile: true, hasTouch: true },
};
await mkdir(SHOTS, { recursive: true });

let failures = 0;
const check = (name, passed, detail = '') => {
  console.log(
    `[${passed ? 'PASS' : 'FAIL'}] ${name}${detail ? `: ${detail}` : ''}`,
  );
  if (!passed) failures += 1;
};
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browser = await puppeteer.launch({
  headless: true,
  args: [
    '--no-sandbox',
    ...(process.platform === 'darwin'
      ? ['--use-angle=metal', '--enable-gpu']
      : ['--use-gl=angle', '--use-angle=swiftshader']),
  ],
});

async function run(name, viewport) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewport(viewport);
  let mode = 'live';
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    if (!request.url().includes('/api/ar-content') || mode === 'live')
      return request.continue();
    const limited = mode === 'limited';
    return request.respond({
      status: limited ? 429 : 503,
      contentType: 'application/json',
      body: JSON.stringify(
        limited
          ? { error: 'Rate limit exceeded', retryInSec: 5 }
          : { error: 'AR search is down' },
      ),
    });
  });
  const shot = (label) =>
    page.screenshot({ path: `${SHOTS}/${name}-${label}.png` });
  const stats = () =>
    page.evaluate(() =>
      window.__godsEyeView.dataManager.layers
        .get('ar-experiences')
        .module.getStats(),
    );
  const look = async (lon, lat, height) => {
    await page.evaluate(
      ([x, y, height]) => {
        const { viewer } = window.__godsEyeView;
        viewer.camera.cancelFlight();
        viewer.camera.setView({
          destination: viewer.scene.globe.ellipsoid.cartographicToCartesian({
            longitude: (x * Math.PI) / 180,
            latitude: (y * Math.PI) / 180,
            height,
          }),
          orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
        });
      },
      [lon, lat, height],
    );
    await settle(1500);
  };
  const update = async () => {
    await page.evaluate(() => {
      const { dataManager, viewer } = window.__godsEyeView;
      return dataManager.layers.get('ar-experiences').module.update(viewer);
    });
    await settle(400);
  };

  try {
    await page.goto(`${BASE}/?welcome=0`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__godsEyeView?.dataManager, {
      timeout: 60_000,
    });
    await settle(12_000); // Boot flight and deferred setup.
    await look(-122.4, 37.792, 6_000);
    await page.evaluate(() =>
      window.__godsEyeView.dataManager.setEnabled('ar-experiences', true, {
        origin: 'user',
      }),
    );
    await settle(1500);
    const loaded = await stats();
    check(
      `${name}: sample places load`,
      loaded.count >= 4,
      `${loaded.count} shown`,
    );
    check(`${name}: the layer says they are not live`, loaded.mode === 'sim');
    await shot('1-results');

    // The host's action list is how a keyboard reaches a map card.
    await page.evaluate(() =>
      document.querySelector('#world-overlay-actions button')?.click(),
    );
    await settle(400);
    const card = await page.evaluate(() => {
      const node = document.getElementById('ar-experience-card');
      const box = node.getBoundingClientRect();
      const credits = document
        .getElementById('cesium-credits')
        ?.getBoundingClientRect();
      return {
        hidden: node.hidden,
        notice: node.querySelector('.ar-card-notice').textContent,
        openDisabled: node.querySelector('.ar-card-open').disabled,
        inside:
          box.left >= 0 &&
          box.top >= 0 &&
          box.right <= innerWidth &&
          box.bottom <= innerHeight,
        coversCredits: Boolean(
          credits &&
          box.left < credits.right &&
          box.right > credits.left &&
          box.top < credits.bottom &&
          box.bottom > credits.top,
        ),
      };
    });
    check(`${name}: a pick opens the detail card`, !card.hidden);
    check(
      `${name}: the card is labeled as sample data`,
      /not live/.test(card.notice),
    );
    check(`${name}: a sample cannot be opened`, card.openDisabled);
    check(`${name}: the card fits on the screen`, card.inside);
    check(`${name}: the map credits stay readable`, !card.coversCredits);
    await shot('2-details');
    await page.evaluate(() => document.querySelector('.ar-card-close').click());

    mode = 'limited';
    await update();
    const limited = await stats();
    check(
      `${name}: a rate limit counts down and keeps the places`,
      limited.retryInSec > 0 && limited.count > 0,
    );
    await shot('3-rate-limited');
    mode = 'live';
    await settle(6_500);
    check(`${name}: it recovers by itself`, (await stats()).error === null);

    await look(-140, 30, 6_000);
    await update();
    check(
      `${name}: an empty place explains itself`,
      (await stats()).status === 'empty',
    );
    await shot('4-empty');

    mode = 'down';
    await update();
    check(
      `${name}: a failed search is reported`,
      Boolean((await stats()).error),
    );
    await shot('5-error');
    check(`${name}: no page errors`, errors.length === 0, errors.join(' | '));
  } finally {
    await page.close();
  }
}

try {
  for (const [name, viewport] of Object.entries(VIEWS))
    await run(name, viewport);
} catch (error) {
  check('run completed', false, error.stack || error.message);
} finally {
  await browser.close();
}
console.log(
  `AR EXPERIENCES: ${failures ? 'FAIL' : 'PASS'} (${failures} failed)`,
);
process.exit(failures ? 1 : 0);

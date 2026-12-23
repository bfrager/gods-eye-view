import test from 'node:test';
import assert from 'node:assert/strict';
import { createArExperienceCard } from './arExperienceCard.js';
import { railFixture } from './railTestFixture.mjs';

const SELECTION = {
  key: 'geoverse:one',
  title: '<img src=x onerror=alert(1)>',
  providerLabel: 'Geoverse',
  accent: '#44d7b6',
  description: 'About it',
  timing: 'now',
  facts: [{ id: 'creator', label: 'By', text: 'Ada' }],
  launch: {
    available: true,
    label: 'Open in Geoverse',
    hint: 'Opens geoverse.example in a new tab.',
  },
  notice: null,
  noticeKind: null,
};

function fixture() {
  const { document, find, container } = railFixture();
  let listener = null;
  const calls = [];
  const layer = {
    getSelection: () => null,
    setSelectionListener: (next) => {
      listener = next;
    },
    clearSelection: () => {
      calls.push('clear');
      listener?.(null);
    },
    launchSelection: () => calls.push('launch'),
  };
  const card = createArExperienceCard({ layer, document, container });
  return {
    document,
    card,
    calls,
    container,
    pick: (selection) => listener(selection),
    subscribed: () => Boolean(listener),
    node: (className) =>
      find((node) => node.className === className, card.root),
  };
}

test('the card stays hidden until a selection, then shows it as plain text', () => {
  const f = fixture();
  assert.equal(f.card.root.hidden, true);
  f.pick(SELECTION);
  assert.equal(f.card.root.hidden, false);
  assert.equal(f.node('ar-card-title').textContent, SELECTION.title);
  assert.equal(f.node('ar-card-title').children.length, 0);
  assert.equal(f.node('ar-card-notice').hidden, true);
  assert.equal(f.node('ar-card-facts').children.length, 1);
  assert.deepEqual(f.calls, []);
});

test('open and close are explicit, and a sample cannot be opened', () => {
  const f = fixture();
  f.pick(SELECTION);
  f.node('ar-card-open').dispatchEvent(new Event('click'));
  assert.deepEqual(f.calls, ['launch']);
  f.pick({
    ...SELECTION,
    notice: 'Sample data.',
    noticeKind: 'sample',
    launch: { available: false, label: 'Nothing to open', hint: 'Sample' },
  });
  assert.equal(f.node('ar-card-notice').hidden, false);
  assert.equal(f.card.root.dataset.notice, 'sample');
  assert.equal(f.node('ar-card-open').disabled, true);
  f.node('ar-card-open').dispatchEvent(new Event('click'));
  assert.deepEqual(f.calls, ['launch']);
  f.node('ar-card-close').dispatchEvent(new Event('click'));
  assert.deepEqual(f.calls, ['launch', 'clear']);
  assert.equal(f.card.root.hidden, true);
});

test('Escape closes the card and teardown releases the layer', () => {
  const f = fixture();
  f.pick(SELECTION);
  f.card.root.dispatchEvent(
    Object.assign(new Event('keydown', { cancelable: true }), {
      key: 'Escape',
    }),
  );
  assert.deepEqual(f.calls, ['clear']);
  f.card.destroy();
  assert.equal(f.subscribed(), false);
  assert.equal(f.container.children.length, 0);
});

test('a keyboard selection from the map list brings focus to the card and returns it', () => {
  const f = fixture();
  const button = f.document.createElement('button');
  button.closest = (selector) =>
    selector === '#world-overlay-actions' ? {} : null;
  button.focus();
  f.pick(SELECTION);
  assert.equal(f.document.activeElement, f.node('ar-card-close'));
  f.card.root.contains = (node) => node === f.node('ar-card-close');
  f.pick(null);
  assert.equal(f.document.activeElement, button);
});

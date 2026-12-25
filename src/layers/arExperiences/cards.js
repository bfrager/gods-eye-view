import { distanceParts } from '../../data/distanceFormat.js';
import { formatDate, formatNumber, msg, t, tn } from '../../i18n/index.js';
import { formatQuantity } from '../../ui/unitLabels.js';
import { arTiming } from './records.js';

export function formatArDistance(metres) {
  const { value, unit, digits } = distanceParts(metres);
  return formatQuantity(value, unit, { maximumFractionDigits: digits });
}

const day = (atMs) =>
  formatDate(atMs, { day: 'numeric', month: 'short', year: 'numeric' });

/** When it can be seen, or null for a place that is always on. */
function whenLine(record, nowMs) {
  const { startsAtMs, endsAtMs } = record;
  switch (arTiming(record, nowMs)) {
    case 'ended':
      return t('Ended {date}', { date: day(endsAtMs) });
    case 'upcoming':
      return endsAtMs === null
        ? t('Opens {date}', { date: day(startsAtMs) })
        : t('Opens {start}, until {end}', {
            start: day(startsAtMs),
            end: day(endsAtMs),
          });
    case 'now':
      return endsAtMs === null
        ? t('On now, since {date}', { date: day(startsAtMs) })
        : t('On now, until {date}', { date: day(endsAtMs) });
    default:
      return null;
  }
}

export const arTitle = (record) => record.title || t('Untitled AR experience');

/** What must be said about a place before anything else, or null. */
export function arWarning(record) {
  if (record.provider.sample)
    return t('Sample data, not live. This place is made up.');
  return record.provider.status === 'stale'
    ? t('Saved copy: {provider} didn’t answer the last search', {
        provider: record.provider.label,
      })
    : null;
}

const KIND_WORDS = {
  model: msg('3D object'),
  points: msg('Point cloud'),
  splat: msg('Gaussian splat'),
  image: msg('Image'),
  video: msg('Video'),
  audio: msg('Sound'),
  text: msg('Text'),
  web: msg('Web page'),
  live: msg('Live data'),
};
const SUBJECT_WORDS = {
  plants: msg('Plants and trees'),
  sealife: msg('Sea life'),
  birds: msg('Birds'),
  animals: msg('Animals'),
  water: msg('Water'),
  weather: msg('Weather'),
  space: msg('Space'),
  music: msg('Music'),
  light: msg('Light'),
  art: msg('Art'),
  heritage: msg('Heritage'),
  buildings: msg('Buildings'),
  games: msg('Games'),
  food: msg('Food and drink'),
  transport: msg('Transport'),
};
const wordOf = (words, key) =>
  Object.hasOwn(words, key ?? '') ? t(words[key]) : null;

/** What the provider says is inside, or null where it doesn't say. */
export function arContents({ contents }) {
  if (!contents) return null;
  const { kind, count, more, format, animated } = contents;
  const what =
    kind === 'model' && count
      ? tn(count, '{count} 3D object', '{count} 3D objects', {
          count: `${formatNumber(count)}${more ? '+' : ''}`,
        })
      : wordOf(KIND_WORDS, kind);
  // The dot stays with the word before it when a narrow card wraps.
  return (
    what &&
    [what, format, animated && t('Animated')].filter(Boolean).join('\u00a0· ')
  );
}

/** What it seems to be about: guessed from its own words, so said as such. */
export const arSubject = ({ subject }) => wordOf(SUBJECT_WORDS, subject);

/** What it holds, for the top of either card. */
export function arInside(record) {
  return [
    { field: 'arContents', label: t('Contents'), value: arContents(record) },
    {
      field: 'arSubject',
      label: t('Likely subject'),
      value: arSubject(record),
    },
  ].filter(({ value }) => value);
}

/** Labelled facts, for the map card and the item card alike. */
export function arFacts(record, nowMs) {
  return [
    { label: t('When'), value: whenLine(record, nowMs) },
    { label: t('By'), value: record.creator },
    // The provider's own type, where it is none of the kinds known here.
    {
      label: t('Content type'),
      value: arContents(record) ? null : record.contentType,
    },
    {
      label: t('Distance'),
      value: t('{distance} from the map centre', {
        distance: formatArDistance(record.distanceM),
      }),
    },
  ].filter(({ value }) => value);
}

/** Facts with room only on the item card. */
export function arMoreFacts({ keywords, visibleM }) {
  return [
    { label: t('Keywords'), value: keywords.join(', ') },
    {
      label: t('Visible within'),
      value: visibleM && formatArDistance(visibleM),
    },
  ].filter(({ value }) => value);
}

function linkLine({ provider, link, appLink }, opensApps) {
  if (appLink && opensApps)
    return t('Click the card to open the {provider} app ↗', {
      provider: provider.label,
    });
  if (link)
    return t('Click the card to open {host} ↗', { host: new URL(link).host });
  return provider.sample ? null : t('No link given');
}

/**
 * The selected place's map card: title, lines and what a click opens. An
 * app's own link counts only where the app can be (`opensApps`).
 */
export function describeArExperience(
  record,
  nowMs,
  { opensApps = false } = {},
) {
  const title = arTitle(record);
  return {
    title,
    details: [
      arWarning(record),
      record.provider.label,
      record.description,
      ...[...arInside(record), ...arFacts(record, nowMs)].map(
        ({ label, value }) => `${label}: ${value}`,
      ),
      linkLine(record, opensApps),
    ].filter(Boolean),
    target: (opensApps && record.appLink) || record.link,
  };
}

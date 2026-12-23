import { distanceParts } from '../../data/distanceFormat.js';
import { formatDate, t } from '../../i18n/index.js';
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

/** Labelled facts, for the map card and the item card alike. */
export function arFacts(record, nowMs) {
  return [
    { label: t('When'), value: whenLine(record, nowMs) },
    { label: t('By'), value: record.creator },
    { label: t('Content type'), value: record.contentType },
    {
      label: t('Distance'),
      value: t('{distance} from the map centre', {
        distance: formatArDistance(record.distanceM),
      }),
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
      ...arFacts(record, nowMs).map(({ label, value }) => `${label}: ${value}`),
      linkLine(record, opensApps),
    ].filter(Boolean),
    target: (opensApps && record.appLink) || record.link,
  };
}

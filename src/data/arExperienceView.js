/**
 * Plain presentation rules for AR experiences: when a record is on, which
 * filters hide it, and the words the layer row and detail card use. This module
 * has no Cesium, DOM or network dependency.
 */

/** Records within this distance of the search center pass the Nearby filter. */
export const AR_NEARBY_RADIUS_M = 1_000;
/** Above this camera height the search radius says little about the view. */
export const AR_MAX_SEARCH_HEIGHT_M = 1_000_000;

export const AR_PROVENANCE_LIVE = 'live';
export const AR_PROVENANCE_SAMPLE = 'sample';

/** Unrecognised provenance is treated as sample, never promoted to live. */
export function normalizeArProvenance(value) {
  if (value === undefined || value === null || value === '')
    return AR_PROVENANCE_LIVE;
  return String(value).trim().toLowerCase() === AR_PROVENANCE_LIVE
    ? AR_PROVENANCE_LIVE
    : AR_PROVENANCE_SAMPLE;
}

export function isSampleArRecord(record) {
  return (
    normalizeArProvenance(record?.provenance) === AR_PROVENANCE_SAMPLE ||
    record?.sample === true
  );
}

/** @returns {'always'|'now'|'upcoming'|'ended'} */
export function arExperienceTiming(experience, nowMs) {
  const startsAt = Date.parse(experience?.startsAt ?? '');
  const endsAt = Date.parse(experience?.endsAt ?? '');
  if (Number.isFinite(endsAt) && endsAt < nowMs) return 'ended';
  if (Number.isFinite(startsAt) && startsAt > nowMs) return 'upcoming';
  if (Number.isFinite(startsAt) || Number.isFinite(endsAt)) return 'now';
  return 'always';
}

/** Name the first filter that hides a record, or null when it is shown. */
export function arHiddenReason(
  experience,
  { selectedIds, includePast, includeUpcoming, nearbyOnly, nowMs },
) {
  if (!selectedIds.has(experience.providerId)) return 'provider';
  const timing = arExperienceTiming(experience, nowMs);
  if (timing === 'ended' && !includePast) return 'past';
  if (timing === 'upcoming' && !includeUpcoming) return 'upcoming';
  if (
    nearbyOnly &&
    !(
      Number.isFinite(experience.distanceM) &&
      experience.distanceM <= AR_NEARBY_RADIUS_M
    )
  )
    return 'distance';
  return null;
}

export function formatArDistance(distanceM) {
  if (!Number.isFinite(distanceM) || distanceM < 0) return null;
  if (distanceM >= 1000) {
    const kilometers = distanceM / 1000;
    return `${kilometers >= 10 ? Math.round(kilometers) : Number(kilometers.toFixed(1))} km`;
  }
  return `${Math.max(1, Math.round(distanceM))} m`;
}

function formatDay(iso, locale) {
  const time = Date.parse(iso ?? '');
  if (!Number.isFinite(time)) return null;
  return new Date(time).toLocaleDateString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function timingLine(experience, nowMs, locale) {
  const starts = formatDay(experience.startsAt, locale);
  const ends = formatDay(experience.endsAt, locale);
  switch (arExperienceTiming(experience, nowMs)) {
    case 'ended':
      return `Ended ${ends}`;
    case 'upcoming':
      return ends ? `Opens ${starts}, until ${ends}` : `Opens ${starts}`;
    case 'now':
      return ends ? `On now, until ${ends}` : `On now, since ${starts}`;
    default:
      return null;
  }
}

function launchHost(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      ? parsed.host
      : null;
  } catch {
    return null;
  }
}

/** Everything the detail card shows, already worded. */
export function describeArExperience(
  experience,
  { provider = null, nowMs, stale = false, locale } = {},
) {
  if (!experience) return null;
  const sample = isSampleArRecord(experience) || isSampleArRecord(provider);
  const providerLabel = experience.providerLabel || provider?.label;
  const target = experience.launchUrl || experience.sourceUrl;
  const host = target ? launchHost(target) : null;
  const distance = formatArDistance(experience.distanceM);
  const updated = formatDay(experience.updatedAt, locale);
  const facts = [
    {
      id: 'timing',
      label: 'When',
      text: timingLine(experience, nowMs, locale),
    },
    { id: 'creator', label: 'By', text: experience.creator },
    { id: 'type', label: 'Type', text: experience.contentType },
    {
      id: 'distance',
      label: 'Distance',
      text: distance ? `${distance} from the center of your search` : null,
    },
    {
      id: 'height',
      label: 'Height',
      text:
        experience.altitudeM === null
          ? 'Not supplied. The dot is placed on the ground.'
          : null,
    },
    { id: 'updated', label: 'Updated', text: updated },
    {
      id: 'credit',
      label: 'Credit',
      text:
        experience.attribution && experience.attribution !== providerLabel
          ? experience.attribution
          : null,
    },
  ].filter(({ text }) => Boolean(text));
  let launch;
  if (sample)
    launch = {
      available: false,
      label: 'Nothing to open',
      hint: 'Sample places have no real experience behind them.',
    };
  else if (!target)
    launch = {
      available: false,
      label: 'No link',
      hint: `${providerLabel} didn’t give a link for this one.`,
    };
  else
    launch = {
      available: true,
      label: host
        ? `Open in ${providerLabel}`
        : `Open the ${providerLabel} app`,
      hint: host
        ? `Opens ${host} in a new tab.`
        : `You need the ${providerLabel} app on this device.`,
    };
  return {
    key: `${experience.providerId}:${experience.id}`,
    title: experience.title,
    providerLabel,
    accent: provider?.color || null,
    description: experience.description,
    timing: arExperienceTiming(experience, nowMs),
    facts,
    launch,
    notice: sample
      ? 'Sample data. This place is made up and is not live.'
      : stale
        ? 'Saved copy. The provider didn’t answer the last check.'
        : null,
    noticeKind: sample ? 'sample' : stale ? 'stale' : null,
  };
}

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Explain a result with nothing on the map. Returns null when something shows.
 * `hidden` counts loaded records by the filter that hides them.
 */
export function describeArEmptyResult({
  shown,
  hidden,
  selectedCount,
  radiusM,
}) {
  if (shown > 0) return null;
  if (selectedCount === 0)
    return 'Every provider is switched off. Pick one below.';
  const total = Object.values(hidden).reduce((sum, count) => sum + count, 0);
  if (total > 0)
    return `Your filters hide ${plural(total, 'experience')} here. Clear filters to see ${total === 1 ? 'it' : 'them'}.`;
  const reach = formatArDistance(radiusM);
  return `No AR experiences${reach ? ` within ${reach}` : ''} of the map center. Try another place.`;
}

/** The note under the filters: sample data first, then how far a search got. */
export function describeArResultNote({
  sampleCount,
  shown,
  hidden,
  providers,
  radiusM,
}) {
  const notes = [];
  if (sampleCount > 0)
    notes.push(
      sampleCount === shown
        ? 'Sample data, not live. These places are made up.'
        : `${sampleCount} of ${shown} are sample data, not live.`,
    );
  const hiddenCount = Object.values(hidden).reduce(
    (sum, count) => sum + count,
    0,
  );
  if (shown > 0 && hiddenCount > 0)
    notes.push(`${hiddenCount} hidden by filters.`);
  const limited = providers.filter(({ coverageLimited }) => coverageLimited);
  if (limited.length > 0 && Number.isFinite(radiusM)) {
    const reach = Math.min(...limited.map((p) => p.effectiveRadiusM));
    if (Number.isFinite(reach))
      notes.push(
        `${limited.map(({ label }) => label).join(', ')} searched ${formatArDistance(reach)} around the map center, not the whole view.`,
      );
  }
  return notes.join(' ') || null;
}

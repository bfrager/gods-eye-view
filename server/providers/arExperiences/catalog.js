/**
 * The AR providers this server may ask, from its environment. Addresses and
 * keys stay on `_` fields, which `publicArProvider` leaves out: the browser
 * learns only a provider's name, state and credit.
 */

const ARPOISE_DIRECTORY_URL =
  'https://www.arpoise.com/php/dir/web/porpoise.php';
const MAX_OSCP_INSTANCES = 24;
const OSCP_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const TOPIC = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
/** The two public Open AR Cloud discovery servers speak different protocols. */
const OSCP_APIS = ['scrs', 'nearby'];

const clean = (value, max) =>
  String(value ?? '')
    .trim()
    .slice(0, max);
const isOn = (value) => /^(1|true|yes|on)$/i.test(clean(value, 8));
const isOff = (value) => /^(0|false|no|off)$/i.test(clean(value, 8));

/** An HTTPS base address (HTTP only for this machine), or null. */
export function providerBaseUrl(value) {
  let url;
  try {
    url = new URL(clean(value, 2048));
  } catch {
    return null;
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    return null;
  if (url.username || url.password) return null;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

function oscpProviders(env) {
  if (!clean(env.OSCP_INSTANCES_JSON, 8)) return [];
  let entries;
  try {
    entries = JSON.parse(env.OSCP_INSTANCES_JSON);
  } catch {
    entries = null;
  }
  if (!Array.isArray(entries)) {
    console.warn('[ar-experiences] OSCP_INSTANCES_JSON is not a JSON array');
    return [];
  }
  const providers = new Map();
  for (const entry of entries) {
    if (providers.size >= MAX_OSCP_INSTANCES) break;
    const slug = clean(entry?.id, 64).toLowerCase();
    const baseUrl = providerBaseUrl(entry?.baseUrl);
    const id = `oscp:${slug}`;
    const api = entry?.api ?? 'scrs';
    if (
      !OSCP_ID.test(slug) ||
      !baseUrl ||
      providers.has(id) ||
      !OSCP_APIS.includes(api)
    ) {
      console.warn('[ar-experiences] ignored an invalid OSCP instance');
      continue;
    }
    const label = clean(entry.name, 80) || slug;
    providers.set(id, {
      id,
      label,
      protocol: `oscp-${api}`,
      state: entry.enabled === false ? 'off' : 'ready',
      color: HEX_COLOR.test(entry.color) ? entry.color : '#4aa8ff',
      attribution:
        clean(entry.attribution, 180) || `${label} via Open AR Cloud`,
      website: providerBaseUrl(entry.website),
      maxRadiusM: 100_000,
      _baseUrl: baseUrl,
      // Without topics the server is asked for its own list.
      _topics: Array.isArray(entry.topics)
        ? entry.topics.filter((topic) => TOPIC.test(topic))
        : [],
      _apiKey: clean(env[clean(entry.apiKeyEnv, 80)], 2048) || null,
      _launchUrlTemplate: clean(entry.launchUrlTemplate, 512) || null,
    });
  }
  return [...providers.values()];
}

/** @returns {object[]} Every known provider; only `state: 'ready'` ones are asked. */
export function buildArProviders(env = process.env) {
  const geoverseApi = providerBaseUrl(env.GEOVERSE_API_URL);
  const geoverseWeb = providerBaseUrl(env.GEOVERSE_WEB_URL);
  const meshmapApi = providerBaseUrl(env.MESHMAP_API_URL);
  const stateOf = (configured, flag) =>
    !configured ? 'unconfigured' : isOff(flag) ? 'off' : 'ready';
  return [
    {
      id: 'geoverse',
      label: 'Geoverse',
      protocol: 'geoverse',
      // Both addresses, so every place it lists can also be opened.
      state: stateOf(geoverseApi && geoverseWeb, env.GEOVERSE_AR_ENABLED),
      color: '#44d7b6',
      attribution: 'Geoverse',
      website: geoverseWeb,
      maxRadiusM: 5_000,
      _baseUrl: geoverseApi,
      _webUrl: geoverseWeb,
    },
    // Made-up places for demos and tests: a provider of its own, so a sample
    // can never pass for a real answer.
    ...(isOn(env.GEOVERSE_SAMPLE_DATA)
      ? [
          {
            id: 'geoverse-sample',
            label: 'Geoverse sample',
            protocol: 'sample',
            sample: true,
            state: 'ready',
            color: '#ff8fc7',
            attribution: 'Made-up sample data',
            website: null,
            maxRadiusM: 5_000,
          },
        ]
      : []),
    {
      id: 'meshmap',
      label: 'MeshMap',
      protocol: 'meshmap',
      state: stateOf(meshmapApi, env.MESHMAP_AR_ENABLED),
      color: '#8b7cff',
      attribution: 'MeshMap',
      website: 'https://www.meshmap.com',
      maxRadiusM: 100_000,
      _baseUrl: meshmapApi,
      _apiKey: clean(env.MESHMAP_API_KEY, 2048) || null,
    },
    {
      id: 'arpoise',
      label: 'ARpoise',
      protocol: 'arpoise',
      // Keyless, so on unless switched off: the one provider a fresh install has.
      state: isOff(env.ARPOISE_ENABLED) ? 'off' : 'ready',
      color: '#ffb347',
      attribution: 'ARpoise, by Tamiko Thiel and Peter Graf',
      website: 'https://www.arpoise.com',
      maxRadiusM: 1_500,
      // It answers with the places whose own range covers the point asked
      // about, whatever radius is sent.
      ownRange: true,
      _baseUrl: ARPOISE_DIRECTORY_URL,
    },
    ...oscpProviders(env),
  ];
}

/** What the browser may know about a provider. */
export function publicArProvider(provider) {
  return Object.fromEntries(
    Object.entries(provider).filter(([key]) => !key.startsWith('_')),
  );
}

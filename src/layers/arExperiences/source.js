import { readResponseJsonCapped } from '../../sources/httpBody.js';
import { normalizeArSnapshot } from './records.js';

const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/** Same-origin source of the AR places near a point, from every provider. */
export function createArExperiencesSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    /** @param {{lat: number, lon: number, radiusM: number, skip?: string[]}} query */
    async getSnapshot({ lat, lon, radiusM, skip = [] }, { signal } = {}) {
      const params = new URLSearchParams({ lat, lon, radiusM });
      if (skip.length) params.set('skip', skip.join(','));
      const response = await fetchImpl(`/api/ar-experiences?${params}`, {
        signal,
      });
      if (!response.ok) {
        const error = new Error(`AR search HTTP ${response.status}`);
        if (response.status === 429)
          error.retryInSec = Number(response.headers.get('retry-after')) || 60;
        throw error;
      }
      const snapshot = normalizeArSnapshot(
        await readResponseJsonCapped(response, MAX_RESPONSE_BYTES, signal),
      );
      if (!snapshot) throw new Error('Malformed AR search response');
      return snapshot;
    },
  };
}

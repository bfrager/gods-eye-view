import { createArExperiencesLayer } from '../../layers/arExperiences/index.js';
import {
  arProviderCredit,
  registerDynamicCredit,
} from '../../data/dataCredits.js';
import { isPointerFree } from '../../data/inputOwnership.js';
import * as picking from '../../data/pickRegistry.js';
import { openExternal, overlayHost } from './overlayHost.js';

/** Wire the AR experiences layer into the application catalog. */
export function createApplicationArExperiences(options) {
  return createArExperiencesLayer({
    overlayHost,
    openExternal,
    // An app's own link (arpoisedeeplink:) would leave an empty tab behind.
    openApp: (url) => window.location.assign(url),
    opensApps: () => window.matchMedia('(pointer: coarse)').matches,
    picking,
    pointer: { isPointerFree },
    credit: (viewer, provider) =>
      registerDynamicCredit(viewer, arProviderCredit(provider)),
    ...options,
  });
}

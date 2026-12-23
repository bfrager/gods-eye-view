# AR experiences layer: port handoff (Dec 23, 2026)

Temporary notes. **Delete this file before the pull request.**

This branch is the original project's `main` at `cd0d3810c` plus this file. **No port code is written yet.**
The finished layer, on the old base, is on `codex/ar-content-providers` in this fork.

## Goal and limits

- Test every AR platform the layer connects to, port the layer here, and prepare a pull request to `bilawalsidhu/gods-eye-view` `main`.
- Do not open that pull request until the fork's owner has reviewed it and said yes. No deploys, new keys or paid data.
- This fork is public: keep private Geoverse details out of code, docs and commits.

## Platforms

| Platform | Checked | Result | Not tested |
| --- | --- | --- | --- |
| Geoverse | Stub server and the labelled sample feed, over HTTP | Pass, including a 429 pause | No live service |
| ARpoise | Request and parser read against its open source PHP (`php/dir`, commit `0942e2a`); one live lookup in Munich | Parameters, field names, `errorCode` and microdegree coordinates match. The live lookup answered with error 21, "no POIs", which the layer reads as empty | No live answer with places in it. Off by default: no stated terms for its data, so ask its maintainers first |
| Open AR Cloud (OSCP) | Read against its reference server (`oscp-spatial-content-discovery`, commit `97a237a`) | **Fail: the connector calls an endpoint that server does not have** | No live operator; the two hosts named in its repos were not reachable |
| MeshMap | Stub only | Its documentation could not be opened, so the contract is unconfirmed | Live: needs an API address and key from MeshMap |
| Niantic Spatial | Not integrated | Staff said in May 2026 that the public map is no longer available, and gave no firm date for public places | No public feed found to connect |

Gaussian splats and remote viewing: neither the layer nor the app has them today.

### The OSCP fix

- Now: `GET /search/nearby?lat&lon&radius`, expecting `{ data: [{ object: Feature }] }`.
- Reference server: `GET /topics`, then `GET /scrs/{topic}?h3Index={cell}` (optional `keywords`, `placekey`). Public GET, no key.
- It answers with a bare JSON array, type `application/vnd.oscp+json`:
  `{ id, type: "scr", content: { id, type, title, description?, keywords?, refs?: [{ contentType, url }], geopose: { position: { lat, lon, h }, quaternion }, size?, bbox?, definitions? }, tenant, timestamp }`
- `timestamp` is in seconds, `refs[].url` may be root-relative, and a bad `h3Index` or topic answers with error text.
- The server searches the cell's bounding box scaled by two. `h3-js` is already a dependency here. Topics need a config field.

## The port

The old base is 8,952+ commits behind, so port onto this branch instead of merging. A trial merge conflicted in the catalog, `tools.js`, `layerState`, the token ledger, `worldOverlay.js`, `layerPanel.js`, voice schemas and several tests.

- **Token:** the layer's old share token `0` now belongs to `street-level`. Run `npm run layer-token:next -- ar-experiences`, then `npm run layer-token:check -- --base-ref <original main>`.
- **Layer:** factory in `src/layers/arExperiences/`, using the ports in `src/render/rendererOf.js`. The Cesium and viewer-access allow lists may not grow.
- **Panel:** describe the row with `getRowControls()` and call `panel.invalidate()`. Never import panel UI.
- **Detail card:** a Vue component with a Pinia store, using `src/ui/kit/`.
- **Text:** all through `t()`, `tn()` or `msg()`.
- **Server:** the proxy and sample feed move to `server/providers/`.
- **Docs:** `DATA_SOURCES.md`, `src/data/dataCredits.js`, `docs/CURRENT-STATE.md`, and a `changelog.d/` fragment in place of `CHANGELOG.md`.
- `CONTRIBUTING.md` says regional or niche sources belong in the Data Library, so the description should say why this is a layer.

## Checks still to run

Nothing has passed on this base yet: a baseline unit run was stopped partway. The layer has never been seen in a browser, on either base.

- `npm run build`, `npm test`, `npm run test:track`, `npm run format:check`, `npm run check:boundaries`, `npm run i18n`
- Screenshots of the globe and card on desktop and phone, and a 15 to 30 second recording, taken from the ported branch
- `scripts/qa-ar-experiences.mjs` on the old branch has never been run

## Packages

The lock file here lists a different set from the 203 on the old branch: 293 in total, 191 new or updated, counted at `1822186ca`.

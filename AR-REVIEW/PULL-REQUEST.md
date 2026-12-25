<!-- Title: feat(ar): add an AR Experiences layer -->
<!-- Base: bilawalsidhu/gods-eye-view main. Head: bfrager/gods-eye-view feat/ar-experiences. NOT OPENED YET. -->

## What this changes

Adds **AR Experiences** to the Events group: places near the map centre where an AR app has something to show, each with a map card, the item card and a link to open it.

It isn't tied to one AR platform. A server sets up the providers it wants, and each gets its own chip, colour, state and credit:

- **ARpoise**, its public directory (no key)
- **Open AR Cloud** discovery servers, any number, in both protocols the project publishes
- **Geoverse** servers
- **MeshMap** (see "Known limits")

**Markers and cards say what is inside.** Each place's marker carries a symbol for its likely subject (plants, sea life, music and so on), or else its kind of content (3D object, sound, video, point cloud). The item card leads with the same two facts. An **Icons** switch on the row turns every marker back into one generic cube, and share links keep the choice.

| Provider | What it tells the card |
| --- | --- |
| ARpoise | Number of 3D objects or images, whether they move, how far it is visible |
| Open AR Cloud | Record type or media type, file format, keywords and animation where given |
| MeshMap | Content type (unconfirmed) |
| Geoverse | Only its title and description, so only a likely subject |

The kind comes from the provider. The subject is guessed from its words by a small word list, and the card labels it "Likely subject". No pictures are fetched.

**This follows #129**, which was closed as outside the project's scope. What is different now: it is rebuilt on the current layer interface, uses the shared item card in place of its own panel, and works on a fresh install with a live public source that needs no key. If an AR layer is still out of scope, please say so and I'll keep it in my fork.

**ARpoise is the only provider on by default**, so a fresh install can find real places with no key, though its listings are sparse. It is asked only while the layer is on, answers are cached for 60 seconds, and `ARPOISE_ENABLED=0` turns it off. To say what is inside, it also reads the layers of the nearest six places listed: at most three small requests each, only to ARpoise's own server, kept for an hour. ARpoise publishes no terms for its directory data, so I'm asking its makers about this use. The layer itself is off by default.

**Why a layer and not Data Library entries:** the library points one manifest at one source. This merges several live searches that follow the camera, each with its own protocol, pause and link rules, into one filterable set.

## How I verified it

- [x] `npm run build`
- [x] `npm test`: 24,860 passed, 0 failed
- [ ] `npm run test:track`: 99 passed, 13 failed. An untouched checkout of `main` at `80e203496` fails the same 13 here (aircraft ground heights, plus console errors from terrain-service 502s), so this change adds none
- [x] Feature gate: `node scripts/qa-ar-experiences.mjs --live` (new, 38 checks on desktop and phone, all pass)
- [x] `format:check`, `check:boundaries`, `i18n`, `layer-token:check`

macOS, Node 24.23.0, Chrome 159, keyless.

| Provider | Tested how | Result |
| --- | --- | --- |
| ARpoise | Live, through the app | Pass. Lists a real work in Munich with its 12 animated 3D objects, and answers cleanly where there is none |
| Open AR Cloud, reference server | A local server built from its published routes, with a record of every kind | Pass. No public operator was reachable |
| Open AR Cloud, Tile38 server | Its README's documented answer | Pass. Not live |
| Geoverse | Stubbed answers and the sample feed, through the app | Pass. Not live |
| MeshMap | Stub only | Unconfirmed: it publishes no API reference |

## New layer checklist

**Screenshots**

| Map and filters | Place opened | Live ARpoise result, Munich |
| --- | --- | --- |
| ![Filters](https://raw.githubusercontent.com/bfrager/gods-eye-view/feat/ar-experiences-review/AR-REVIEW/screenshots/desktop-1-filters.jpg) | ![Details](https://raw.githubusercontent.com/bfrager/gods-eye-view/feat/ar-experiences-review/AR-REVIEW/screenshots/desktop-3-details.jpg) | ![Munich](https://raw.githubusercontent.com/bfrager/gods-eye-view/feat/ar-experiences-review/AR-REVIEW/screenshots/desktop-8-live-arpoise.jpg) |

| Phone: filters | Phone: place | Phone: rate limited | Phone: nothing here | Phone: search failed |
| --- | --- | --- | --- | --- |
| ![](https://raw.githubusercontent.com/bfrager/gods-eye-view/feat/ar-experiences-review/AR-REVIEW/screenshots/phone-1-filters.jpg) | ![](https://raw.githubusercontent.com/bfrager/gods-eye-view/feat/ar-experiences-review/AR-REVIEW/screenshots/phone-3-details.jpg) | ![](https://raw.githubusercontent.com/bfrager/gods-eye-view/feat/ar-experiences-review/AR-REVIEW/screenshots/phone-4-rate-limited.jpg) | ![](https://raw.githubusercontent.com/bfrager/gods-eye-view/feat/ar-experiences-review/AR-REVIEW/screenshots/phone-5-empty.jpg) | ![](https://raw.githubusercontent.com/bfrager/gods-eye-view/feat/ar-experiences-review/AR-REVIEW/screenshots/phone-6-error.jpg) |

| Every kind of content (stand-in Open AR Cloud server, London) | Generic icons, phone |
| --- | --- |
| ![Kinds](https://raw.githubusercontent.com/bfrager/gods-eye-view/feat/ar-experiences-review/AR-REVIEW/screenshots/desktop-9-kinds-of-content.jpg) | ![Generic](https://raw.githubusercontent.com/bfrager/gods-eye-view/feat/ar-experiences-review/AR-REVIEW/screenshots/phone-1b-generic-icons.jpg) |

The San Francisco places are made-up samples (`GEOVERSE_SAMPLE_DATA=1`). The Munich one is real.

**Recording**

<!-- Drag AR-REVIEW/ar-experiences.webm here (24 s, 2.1 MB). -->

**Proposed category**

Category: **Events**. Most entries are temporary: exhibitions and installations with a start and an end.

**Data source and licence**

- Source (provider and endpoint): `www.arpoise.com/php/dir/web/porpoise.php`; each operator's Open AR Cloud, Geoverse or MeshMap address
- Licence or terms (link): ARpoise publishes none for its directory data, and I'm asking its makers ([software: GPL-3.0](https://github.com/ARPOISE/ARpoise)); the others are set by each operator; [MeshMap terms](https://www.meshmap.com/terms)
- Attribution shown in the app: "AR experiences: {provider}", added when a provider is first asked
- Needs a key? Optional: none for ARpoise; Open AR Cloud and MeshMap depend on the operator
- Fetched at runtime, or bundled in the repo: runtime; nothing bundled but eight made-up sample places

- [x] Added a row to `DATA_SOURCES.md` (four)
- [x] Credit is registered in `src/data/dataCredits.js`
- [x] Share-link token assigned with `npm run layer-token:next`: `03`

## Known limits

- MeshMap's connector is unconfirmed: it publishes no API reference, so it has only been tested against a stand-in. It does nothing until an operator adds an address.
- ARpoise lists a place only while the map centre is inside that place's own range (300 m for the Munich one), whatever radius is sent. The row says so.
- The likely subject is a guess from single words, in five languages, and can be wrong or missing. A place with neither subject nor kind keeps the cube.
- ARpoise's count covers the objects a layer places itself; "12+" means some bring further layers that aren't opened.
- Markers stand on the ground. The heights providers give don't share a datum, so they aren't used.
- Voice doesn't toggle the layer (prompt budget, as for Shipwrecks).
- Translations in 12 languages were written with AI help and haven't been read by native speakers.

## Docs

- [x] A `changelog.d/<pr-number>-<slug>.md` fragment added (named `0000-…` until this has a number) and `docs/CURRENT-STATE.md` updated

🤖 Generated with [Claude Code](https://claude.com/claude-code)

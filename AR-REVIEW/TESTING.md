# AR Experiences: testing notes (24 December 2026)

For review before the pull request. This folder is only on `feat/ar-experiences-review`; the pull request branch, `feat/ar-experiences`, doesn't have it.

## New: what each experience holds

| Platform | What it gives | Shown as | Tested |
| --- | --- | --- | --- |
| **ARpoise** | Its directory names a layer; that layer lists its objects | "12+ 3D objects · Animated", visible within 300 m | Live, Munich |
| **Open AR Cloud** | Type, media types, keywords, animation | Kind, format, keywords | Stand-in server, 12 records |
| **MeshMap** | A content type on each pin | Kind, format | Not confirmed |
| **Geoverse** | Title and description only, on the route used here | Likely subject only | Sample feed |

The likely subject is guessed from words, never stated by a platform, and the card says so. No platform reached so far sent a picture, so markers use symbols. The row's Icons switch picks "By content" (the default) or "Generic".

## Each platform

| Platform | Passed | Didn't pass | Couldn't test |
| --- | --- | --- | --- |
| **ARpoise** | Live, 10+ lookups. Munich returns "Waldwandel / Forest Flux", which draws, opens its card and links out. San Francisco, New York, Los Angeles and Venice return nothing, shown as nothing | **The old layer failed here**: it read ARpoise's normal "no places" answer (code 21) as an error. Fixed | Its app link, which needs a phone with the ARpoise app |
| **Open AR Cloud** | Both published server types, over HTTP, against local stand-ins built from their source code | The old layer supported only the Tile38 server. The reference server is now supported too | Any live operator: none of the five addresses tried answered |
| **Geoverse** | Its request, cleaning, links, 429 pause and saved copy, against stand-in answers. The sample feed runs through the whole app | – | A live server: no address is set up |
| **MeshMap** | Reads only public pins and keeps the key on the server, against a stand-in | – | Whether the real service works this way at all. Its documentation site doesn't resolve |

Two of the cloud session's findings changed on checking:

- ARpoise in Munich does return a place, and its empty answer was *not* handled.
- The Open AR Cloud connector wasn't wrong. It matched the project's second server, so it was kept and the reference server added beside it.

## Problems found by running it

1. The row's filters and list were missing (an import lost while editing).
2. The map card floated about 520 m below the street in Munich, covering its own marker, whenever the free terrain service was rate limited.
3. Share links would have failed the project's check for the three new filters.

All three are fixed, and each has a test.

## Automated checks

Run on 24 December on `38695cabd`, which includes the original project's `main` at `77cdafc85`. Node 24.23.0, macOS, no keys.

| Check | Result |
| --- | --- |
| Build, formatting, package boundaries, translations, layer token | Pass |
| Full unit suite | 24,860 passed, 0 failed |
| New AR browser gate, desktop and phone, with live ARpoise and no setting for it | 38 of 38 |
| Flight-tracking harness (`test:track`) | **99 passed, 13 failed.** The original project without the AR layer (`80e203496`, 23 December) fails the same 13 on this Mac. They cover aircraft ground heights and errors from a terrain service that was refusing requests |

The project asks for `test:track` to be green. It isn't on this machine with or without the layer, so the pull request text says so instead of ticking it.

## Try it

```bash
GEOVERSE_SAMPLE_DATA=1 npm run dev
```

Open http://localhost:4173, then Data Layers → Events → AR Experiences. Samples are in downtown San Francisco. For the real ARpoise place, search for "Kunsthalle München" and stay within 300 m.

## Before opening the pull request

**The maintainer already declined this idea.** An earlier version, [bilawalsidhu/gods-eye-view#129](https://github.com/bilawalsidhu/gods-eye-view/pull/129), was closed on 24 September 2026: "An AR experience catalog is outside the project's scope." Asking whether that has changed, before opening a new one, is the safer first step.

1. MeshMap stays, described as unconfirmed (decided 24 December).
2. ARpoise is on by default, assuming its makers are fine with it (decided 24 December). Ask them, Tamiko Thiel and Peter Graf. The pull request text says "I'm asking its makers", so send that before opening it. If they say no, change its default back to off.
3. Rebase if `main` has moved, and rerun `npm run layer-token:check -- --base-ref <original main>`. If another layer took `03`, this one takes the next.
4. After opening it, rename `changelog.d/0000-ar-experiences.md` to the pull request's number, and change `#0000` inside it.
5. Drag `ar-experiences.webm` into the description. The project requires a recording.
6. Keep `feat/ar-experiences-review` until it is merged: the description's screenshots load from it.

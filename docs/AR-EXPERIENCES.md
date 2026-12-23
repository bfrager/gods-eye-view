# AR Experiences: reading Geoverse, and a demo script

## How the layer reads a list of nearby experiences

The browser asks this app's own server, and the server asks each provider. No
provider address or key reaches the browser.

1. The layer takes the center of the map and a radius from the camera height,
   1.5 to 100 km. It never uses the device's location.
2. `/api/ar-content` asks Geoverse for
   `GET {GEOVERSE_API_URL}/v1/experiences/nearby?lat=&lng=&radiusM=`, with the
   radius capped at 5 km.
3. Each record is cleaned into one shared shape, cached for 60 seconds, and
   kept for up to 15 minutes if Geoverse stops answering.
4. The layer draws the places, applies the filters, and builds the link as
   `{GEOVERSE_WEB_URL}/e/{id}`.

The layer reads these fields from each entry of `experiences`:

| Field                | Needed | Used for                                                  |
| -------------------- | ------ | --------------------------------------------------------- |
| `id`, `lat`, `lng`   | Yes    | Identity and position. A record without them is dropped   |
| `name`               | Yes    | Title, up to 120 characters                               |
| `distanceM`          | No     | Worked out here when missing                              |
| `creatorName`        | No     | "By" line. An account id is never shown in its place      |
| `description`        | No     | Detail card, up to 500 characters                         |
| `altitude`           | No     | Height. Without it the dot sits on the ground and says so |
| `startsAt`, `endsAt` | No     | On now, Upcoming and Past                                 |
| `updatedAt`          | No     | "Updated" line                                            |

What a Geoverse server has to do for this to work well:

- Return only public, approved experiences. This layer shows whatever it gets.
- Answer a busy moment with `429` and `Retry-After`. The layer waits that long,
  up to 15 minutes, and shows a countdown.
- Keep `/e/{id}` working for every id in the list.
- Say when a list was cut short. There is no field for that yet, so a crowded
  area looks complete when it isn't.

## Sample data

`GEOVERSE_SAMPLE_DATA=1` adds a provider called Geoverse sample with ten made-up
places in San Francisco. It is off by default, uses no network or key, and runs
through the same code as a real Geoverse answer. The places draw as hollow
rings, read "Sample data" on the map, the row and the card, and have nothing to
open. One is always ended and two are always upcoming, so the filters have
something to do.

The switch is separate from the real provider. With both on, each has its own
chip and color.

## Demo script

About two minutes, with no keys.

1. Run `GEOVERSE_SAMPLE_DATA=1 npm run dev` and open `http://localhost:4173`.
2. Under Data Layers, Utilities, turn on **AR Experiences** from far out. The
   row asks you to zoom in instead of searching the whole planet.
3. Under Locations choose **San Francisco**, then **Transamerica Pyramid**.
   Rings appear, and the row says the data is made up.
4. Click **Pyramid Signal**. The detail card opens. Nothing leaves the app until
   you press its button, and a sample's button is off.
5. Turn on **Past**. Lantern Market appears, marked as ended.
6. Zoom out until more rings appear. Turn on **Within 1 km**, then press
   **Clear filters**.
7. Pan out over the ocean. The row says nothing is there and how far it looked.

To check it and take screenshots, leave the app running and run
`node scripts/qa-ar-experiences.mjs`. Pictures for desktop and phone land in
`qa-shots/ar-experiences/`.

To show real places, set `GEOVERSE_API_URL` and `GEOVERSE_WEB_URL` instead.

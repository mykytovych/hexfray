# City boundaries

Each file describes one playable city: a GeoJSON `Feature` with a `Polygon` or
`MultiPolygon` and these properties.

| Property           | Meaning                                           |
| ------------------ | ------------------------------------------------- |
| `slug`             | Unique id, the same as the file name              |
| `name`             | Name shown to players                             |
| `h3Resolution`     | H3 resolution of the cells that players capture   |
| `regionResolution` | H3 resolution of the regions clients subscribe to |

`source`, `attribution` and `license` are for people and are not imported.

To add a city, save its file here and run `pnpm city:import <slug>`.
[Nominatim](https://nominatim.org/release-docs/latest/api/Lookup/) returns
boundaries as GeoJSON.

## License

`kyiv.geojson` is relation [421866](https://www.openstreetmap.org/relation/421866)
from OpenStreetMap, retrieved on 2026-12-31. It is © OpenStreetMap contributors
and available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
The MIT license of this repository does not apply to it.

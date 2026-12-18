# @canopy-peer/check

Zero-dependency ESM verifier for compact `canopy-peer` binary forest-evidence tiles (`aoi.bin` + `index.json`), running identically inside browsers, Web Workers, cross-origin action bridges, and Node.js.

## Binary Pixel Format (`aoi.bin`)

Each pixel is one `Uint8` byte mapped onto a regular WGS84 grid `{ lon0, lat0, step, w, h }`:
- Bit 7 (`0x80`): `1` when JRC GFC2020 V4 indicates forest cover on 31 December 2020, else `0`.
- Bits 0-4 (`0x1F`): Hansen Global Forest Change `lossyear` (`0` = no loss recorded, `1..25` = year `2001..2025`).

This separation preserves the EUDR convergence-of-evidence distinction between forest clearing after 2020 (`deforestation_risk`) and tree-cover change on non-forest 2020 agricultural land (`loss_not_forest_2020`).

## API

### `loadIndex(indexUrl, fetchImpl = fetch)`
Fetches `index.json` and its sibling `aoi.bin`, checks expected byte length (`w * h`), and verifies the Web Crypto `SHA-256` digest when present. Throws immediately on tamper or length mismatch.

### `checkPlots(index, input, options)`
Accepts either a GeoJSON `FeatureCollection` (`Point` or `Polygon` features) or an array of plot objects (`{ ref, area_ha, kind, lat, lon, ring_json }`):
- **Smallholder points (`<= 4 ha`):** samples pixels inside an equal-area metric buffer of radius `sqrt((area_ha * 10000) / pi)`.
- **Polygons (`> 4 ha`):** runs even-odd ray-casting across outer and interior hole rings.
- **Options:** `{ cutoffYear = 2020, minPixels = 2 }`.
- **Verdict codes:** `clear`, `loss_not_forest_2020`, `deforestation_risk`, `no_coverage`.

### `summarizeResults(results)`
Returns `{ total, clear, deforestation_risk, loss_not_forest_2020, no_coverage }`.

## Running Tests

```sh
node --test test/check.test.mjs
```

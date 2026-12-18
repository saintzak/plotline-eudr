# @canopy-peer/build

CLI tools for building static, CDN-hostable EUDR satellite evidence tiles (`aoi.bin` + `index.json`) and pixel-aligned Sentinel-2 WebP basemaps from public Cloud Optimized GeoTIFFs (COGs).

## Tools

### 1. `scout.mjs` (Region Explorer)
Inspects Hansen GFC `lossyear` and JRC GFC2020 COGs over a target province or corridor to find bounding boxes containing overlapping 2020 forest, post-2020 deforestation overlap, and post-2020 non-forest tree loss.

```sh
node scout.mjs --bbox 108.00,12.50,108.45,12.80
```

### 2. `build.mjs` (`canopy-build`)
Reads only the HTTP range-request byte window covering `--bbox` from public Hansen GFC v1.13 (30m, CC BY 4.0) and JRC GFC2020 V4 (10m, EC Open Data) COGs, aligns both onto a common WGS84 30m grid, packs bit-7 forest + bits-0..4 lossyear into `aoi.bin`, and writes `index.json` with exact `SHA-256` digest and attributions.

```sh
node build.mjs \
  --bbox 108.28,12.60,108.37025,12.69 \
  --out ../../sites/evidence/evidence \
  --aoi-id vn-dak-lak-east-01 \
  --region "Dak Lak Province, Vietnam (Buon Ma Thuot East Edge)"
```

### 3. `basemap.mjs` (`canopy-basemap`)
Fetches the cloud-free Sentinel-2 L2A True Color COG window matching `index.json` (either via explicit `--scene` URL or automatic Element84 Earth Search STAC query via `--auto-stac`), bilinearly reprojects UTM pixels onto the exact WGS84 grid of `aoi.bin`, encodes a compact WebP basemap + lossless WebP forest/loss overlay via `ffmpeg`, and writes `basemap-meta.json` with Copernicus attribution.

```sh
node basemap.mjs \
  --index ../../sites/evidence/evidence/index.json \
  --out ../../sites/workbench/assets
```

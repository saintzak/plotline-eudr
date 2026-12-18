#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fromUrl } from "geotiff";

const DEFAULT_HANSEN = "https://storage.googleapis.com/earthenginepartners-hansen/GFC-2025-v1.13/Hansen_GFC-2025-v1.13_lossyear_20N_100E.tif";
const DEFAULT_JRC = "https://data.source.coop/epoch/jrc-global-forest-cover-2020/v4/JRC_GFC2020_V4_COG.tif";

const HANSEN_STEP = 0.00025;
const JRC_STEP = 1 / 12000;

function parseArgs(argv) {
  const opts = {
    bbox: null,
    out: null,
    aoiId: "vn-dak-lak-aoi",
    region: "Dak Lak Province, Vietnam",
    hansenUrl: DEFAULT_HANSEN,
    jrcUrl: DEFAULT_JRC,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--bbox") opts.bbox = argv[++i];
    else if (a === "--out") opts.out = argv[++i];
    else if (a === "--aoi-id") opts.aoiId = argv[++i];
    else if (a === "--region") opts.region = argv[++i];
    else if (a === "--loss") opts.hansenUrl = argv[++i];
    else if (a === "--forest2020") opts.jrcUrl = argv[++i];
  }
  if (!opts.bbox || !opts.out) {
    throw new Error("Usage: node build.mjs --bbox minLon,minLat,maxLon,maxLat --out <dir> [--aoi-id <id>] [--region <name>]");
  }
  const parts = opts.bbox.split(",").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid --bbox: ${opts.bbox}`);
  }
  const [minLon, minLat, maxLon, maxLat] = parts;
  if (minLon >= maxLon || minLat >= maxLat) {
    throw new Error(`Invalid --bbox bounds: ${opts.bbox}`);
  }
  return { ...opts, coords: [minLon, minLat, maxLon, maxLat] };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const [rawMinLon, rawMinLat, rawMaxLon, rawMaxLat] = opts.coords;

  const [hansenTiff, jrcTiff] = await Promise.all([fromUrl(opts.hansenUrl), fromUrl(opts.jrcUrl)]);
  const [hansenImg, jrcImg] = await Promise.all([hansenTiff.getImage(), jrcTiff.getImage()]);

  const [hOriginLon, hOriginLat] = hansenImg.getOrigin();
  const [jOriginLon, jOriginLat] = jrcImg.getOrigin();

  const c0 = Math.floor((rawMinLon - hOriginLon) / HANSEN_STEP);
  const c1 = Math.ceil((rawMaxLon - hOriginLon) / HANSEN_STEP);
  const r0 = Math.floor((hOriginLat - rawMaxLat) / HANSEN_STEP);
  const r1 = Math.ceil((hOriginLat - rawMinLat) / HANSEN_STEP);

  const w = c1 - c0;
  const h = r1 - r0;
  if (w <= 0 || h <= 0 || w * h > 4000000) {
    throw new Error(`Unexpected grid dimensions ${w}x${h}`);
  }

  const lon0 = Number((hOriginLon + c0 * HANSEN_STEP).toFixed(8));
  const lat0 = Number((hOriginLat - r0 * HANSEN_STEP).toFixed(8));
  const minLat = Number((lat0 - h * HANSEN_STEP).toFixed(8));
  const maxLon = Number((lon0 + w * HANSEN_STEP).toFixed(8));

  const jc0 = Math.round((lon0 - jOriginLon) / JRC_STEP);
  const jc1 = jc0 + w * 3;
  const jr0 = Math.round((jOriginLat - lat0) / JRC_STEP);
  const jr1 = jr0 + h * 3;

  const [hRas, jRas] = await Promise.all([
    hansenImg.readRasters({ window: [c0, r0, c1, r1], samples: [0] }),
    jrcImg.readRasters({ window: [jc0, jr0, jc1, jr1], samples: [0] }),
  ]);

  const hData = hRas[0];
  const jData = jRas[0];
  const jW = w * 3;
  const packed = new Uint8Array(w * h);

  let forest2020Pixels = 0;
  let post2020LossPixels = 0;
  let deforestationRiskPixels = 0;

  for (let r = 0; r < h; r += 1) {
    for (let c = 0; c < w; c += 1) {
      let anyForest = false;
      for (let sr = 0; sr < 3; sr += 1) {
        const jRowOffset = (r * 3 + sr) * jW + (c * 3);
        for (let sc = 0; sc < 3; sc += 1) {
          if (jData[jRowOffset + sc] === 1) {
            anyForest = true;
          }
        }
      }
      const lossCode = hData[r * w + c] & 0x1F;
      packed[r * w + c] = (anyForest ? 0x80 : 0) | lossCode;
      if (anyForest) forest2020Pixels += 1;
      if (lossCode >= 21) {
        post2020LossPixels += 1;
        if (anyForest) deforestationRiskPixels += 1;
      }
    }
  }

  const sha256 = createHash("sha256").update(packed).digest("hex");
  const index = {
    aoi_id: opts.aoiId,
    region: opts.region,
    bin: "./aoi.bin",
    bbox: [lon0, minLat, maxLon, lat0],
    grid: { lon0, lat0, step: HANSEN_STEP, w, h },
    encoding: "uint8: bit7=forest2020_jrc_any, bits0-4=hansen_lossyear_since_2000",
    stats: {
      total_pixels: w * h,
      forest2020_pixels: forest2020Pixels,
      post2020_loss_pixels: post2020LossPixels,
      deforestation_risk_pixels: deforestationRiskPixels,
      non_forest_post2020_loss_pixels: post2020LossPixels - deforestationRiskPixels,
    },
    sources: [
      {
        id: "Hansen_GFC-2025-v1.13",
        layer: "lossyear_20N_100E",
        resolution_m: 30,
        license: "CC BY 4.0",
        attribution: "Hansen/UMD/Google/USGS/NASA (Global Forest Change 2000-2025 v1.13)",
      },
      {
        id: "JRC_GFC2020_V4",
        layer: "JRC_GFC2020_V4_COG",
        resolution_m: 10,
        license: "European Commission JRC Open Data",
        attribution: "Bourgoin et al., European Commission Joint Research Centre (JRC GFC2020 V4)",
      },
    ],
    sha256,
  };

  await mkdir(opts.out, { recursive: true });
  await writeFile(path.join(opts.out, "aoi.bin"), packed);
  await writeFile(path.join(opts.out, "index.json"), `${JSON.stringify(index, null, 2)}\n`);
  console.log(`Built ${path.join(opts.out, "aoi.bin")} (${packed.length} bytes, ${w}x${h}) sha256=${sha256}`);
  console.log(`Stats: ${JSON.stringify(index.stats)}`);
}

await main();

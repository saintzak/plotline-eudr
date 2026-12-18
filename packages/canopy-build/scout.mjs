import { fromUrl } from "geotiff";

export const HANSEN_URL = "https://storage.googleapis.com/earthenginepartners-hansen/GFC-2025-v1.13/Hansen_GFC-2025-v1.13_lossyear_20N_100E.tif";
export const JRC_URL = "https://data.source.coop/epoch/jrc-global-forest-cover-2020/v4/JRC_GFC2020_V4_COG.tif";

const HANSEN_STEP = 0.00025;
const JRC_STEP = 1 / 12000;

async function readWindow(hansenImg, jrcImg, minLon, minLat, maxLon, maxLat) {
  const c0 = Math.round((minLon - 100) / HANSEN_STEP);
  const c1 = Math.round((maxLon - 100) / HANSEN_STEP);
  const r0 = Math.round((20 - maxLat) / HANSEN_STEP);
  const r1 = Math.round((20 - minLat) / HANSEN_STEP);
  const w = c1 - c0;
  const h = r1 - r0;

  const jc0 = Math.round((minLon - (-180)) / JRC_STEP);
  const jc1 = jc0 + w * 3;
  const jr0 = Math.round((80 - maxLat) / JRC_STEP);
  const jr1 = jr0 + h * 3;

  const [hRas, jRas] = await Promise.all([
    hansenImg.readRasters({ window: [c0, r0, c1, r1], samples: [0] }),
    jrcImg.readRasters({ window: [jc0, jr0, jc1, jr1], samples: [0] }),
  ]);
  const hData = hRas[0];
  const jData = jRas[0];
  const jW = w * 3;

  const packed = new Uint8Array(w * h);
  const jrcValues = new Set();
  let deforestPx = 0;
  let nonForestLossPx = 0;
  let clearPx = 0;
  let forestPx = 0;

  for (let r = 0; r < h; r += 1) {
    for (let c = 0; c < w; c += 1) {
      let anyForest = false;
      for (let sr = 0; sr < 3; sr += 1) {
        const jRowOffset = (r * 3 + sr) * jW + (c * 3);
        for (let sc = 0; sc < 3; sc += 1) {
          const jv = jData[jRowOffset + sc];
          if (jrcValues.size < 10) jrcValues.add(jv);
          if (jv === 1) anyForest = true;
        }
      }
      const loss = hData[r * w + c] & 0x1F;
      const byte = (anyForest ? 0x80 : 0) | loss;
      packed[r * w + c] = byte;
      if (anyForest) forestPx += 1;
      if (loss >= 21 && anyForest) deforestPx += 1;
      else if (loss >= 21 && !anyForest) nonForestLossPx += 1;
      else if (!anyForest && loss === 0) clearPx += 1;
    }
  }

  return {
    bbox: [100 + c0 * HANSEN_STEP, 20 - r1 * HANSEN_STEP, 100 + c1 * HANSEN_STEP, 20 - r0 * HANSEN_STEP],
    w,
    h,
    packed,
    jrcValues: Array.from(jrcValues).sort((a, b) => a - b),
    stats: { deforestPx, nonForestLossPx, clearPx, forestPx },
  };
}

function findClusters(packed, w, h, lon0, lat0, predicate, minCount = 3, stepGrid = 4, limit = 10) {
  const hits = [];
  for (let r = 4; r < h - 4; r += stepGrid) {
    for (let c = 4; c < w - 4; c += stepGrid) {
      let matchCount = 0;
      const years = new Set();
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const b = packed[(r + dr) * w + (c + dc)];
          if (predicate(b)) {
            matchCount += 1;
            const y = b & 0x1F;
            if (y > 0) years.add(2000 + y);
          }
        }
      }
      if (matchCount >= minCount) {
        const lat = Number((lat0 - (r + 0.5) * HANSEN_STEP).toFixed(6));
        const lon = Number((lon0 + (c + 0.5) * HANSEN_STEP).toFixed(6));
        const farEnough = hits.every((hItem) => Math.abs(hItem.lat - lat) > 0.004 || Math.abs(hItem.lon - lon) > 0.004);
        if (farEnough) {
          hits.push({ lat, lon, matchCount, years: Array.from(years).sort((a, b) => a - b) });
          if (hits.length >= limit) return hits;
        }
      }
    }
  }
  return hits;
}

async function main() {
  console.log("Opening Hansen GFC v1.13 and JRC GFC2020 V4 COGs...");
  const [hansenTiff, jrcTiff] = await Promise.all([fromUrl(HANSEN_URL), fromUrl(JRC_URL)]);
  const [hansenImg, jrcImg] = await Promise.all([hansenTiff.getImage(), jrcTiff.getImage()]);

  const candidates = [
    [108.15, 12.75, 108.24, 12.84],
    [108.24, 12.75, 108.33, 12.84],
    [108.05, 12.50, 108.14, 12.59],
    [107.90, 12.55, 107.99, 12.64],
    [108.28, 12.60, 108.37, 12.69],
    [108.35, 12.80, 108.44, 12.89],
    [107.82, 12.72, 107.91, 12.81],
    [108.12, 12.92, 108.21, 13.01],
  ];

  let best = null;
  for (const [minLon, minLat, maxLon, maxLat] of candidates) {
    const win = await readWindow(hansenImg, jrcImg, minLon, minLat, maxLon, maxLat);
    const lon0 = win.bbox[0];
    const lat0 = win.bbox[3];
    const deforestClusters = findClusters(win.packed, win.w, win.h, lon0, lat0, (b) => ((b & 0x80) !== 0) && ((b & 0x1F) >= 21), 4, 3, 8);
    const nonForestClusters = findClusters(win.packed, win.w, win.h, lon0, lat0, (b) => ((b & 0x80) === 0) && ((b & 0x1F) >= 21), 4, 3, 8);
    const clearClusters = findClusters(win.packed, win.w, win.h, lon0, lat0, (b) => ((b & 0x80) === 0) && ((b & 0x1F) === 0), 25, 12, 60);

    console.log(`BBOX=${win.bbox.join(",")} jrcVals=${win.jrcValues.join(",")} stats=${JSON.stringify(win.stats)} clusters={def:${deforestClusters.length}, nf:${nonForestClusters.length}, clr:${clearClusters.length}}`);
    if (deforestClusters.length >= 2 && nonForestClusters.length >= 4 && clearClusters.length >= 46) {
      if (!best || (deforestClusters.length + nonForestClusters.length) > best.score) {
        best = { win, deforestClusters, nonForestClusters, clearClusters, score: deforestClusters.length + nonForestClusters.length };
      }
    }
  }

  if (!best) {
    console.error("NO_SUITABLE_AOI_FOUND");
    process.exitCode = 1;
    return;
  }

  console.log("\n=== SELECTED BEST DAK LAK AOI ===");
  console.log("BBOX:", best.win.bbox.join(","));
  console.log("DEFORESTATION_RISK_SPOTS:", JSON.stringify(best.deforestClusters.slice(0, 4)));
  console.log("LOSS_NOT_FOREST_2020_SPOTS:", JSON.stringify(best.nonForestClusters.slice(0, 6)));
  console.log("CLEAR_SPOTS_COUNT:", best.clearClusters.length);
  console.log("SAMPLE_CLEAR_SPOTS:", JSON.stringify(best.clearClusters.slice(0, 5)));
}

await main();

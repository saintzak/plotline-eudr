import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkPlots } from "../packages/canopy-check/index.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const indexPath = path.join(root, "sites", "evidence", "evidence", "index.json");
const binPath = path.join(root, "sites", "evidence", "evidence", "aoi.bin");

const meta = JSON.parse(await readFile(indexPath, "utf8"));
const data = new Uint8Array(await readFile(binPath));
const idx = { ...meta, data };

const { lon0, lat0, step, w, h } = idx.grid;
const farEnough = (list, lat, lon, minDeg = 0.005) =>
  list.every((p) => Math.hypot(p.lat - lat, p.lon - lon) >= minDeg);

const riskCandidates = [];
const nfLossCandidates = [];
const clearCandidates = [];

for (let r = 8; r < h - 8; r += 4) {
  for (let c = 8; c < w - 8; c += 4) {
    const lat = Number((lat0 - (r + 0.5) * step).toFixed(6));
    const lon = Number((lon0 + (c + 0.5) * step).toFixed(6));
    const res = checkPlots(idx, [{ ref: "probe", kind: "point", area_ha: 2.2, lat, lon }], { cutoffYear: 2020, minPixels: 2 })[0];
    if (res.verdict === "deforestation_risk" && res.pixels.both >= 3 && farEnough(riskCandidates, lat, lon, 0.006)) {
      riskCandidates.push({ lat, lon, res });
    } else if (res.verdict === "loss_not_forest_2020" && res.pixels.both === 0 && res.pixels.lossAfterCutoff >= 3 && farEnough(nfLossCandidates, lat, lon, 0.006)) {
      nfLossCandidates.push({ lat, lon, res });
    } else if (res.verdict === "clear" && res.pixels.forest2020 === 0 && res.pixels.lossAfterCutoff === 0 && farEnough(clearCandidates, lat, lon, 0.0065)) {
      clearCandidates.push({ lat, lon, res });
    }
  }
}

let polySpot = null;
for (let r = 14; r < h - 14 && !polySpot; r += 6) {
  for (let c = 14; c < w - 14 && !polySpot; c += 6) {
    const cLat = Number((lat0 - (r + 0.5) * step).toFixed(6));
    const cLon = Number((lon0 + (c + 0.5) * step).toFixed(6));
    // ~4.8 ha square (~220m x 220m -> half side ~0.0010 deg)
    const d = 0.00102;
    const ring = [
      [Number((cLon - d).toFixed(6)), Number((cLat - d).toFixed(6))],
      [Number((cLon + d).toFixed(6)), Number((cLat - d).toFixed(6))],
      [Number((cLon + d).toFixed(6)), Number((cLat + d).toFixed(6))],
      [Number((cLon - d).toFixed(6)), Number((cLat + d).toFixed(6))],
      [Number((cLon - d).toFixed(6)), Number((cLat - d).toFixed(6))],
    ];
    const res = checkPlots(idx, [{ ref: "P-047", kind: "polygon", area_ha: 4.8, ring_json: JSON.stringify(ring) }], { cutoffYear: 2020, minPixels: 2 })[0];
    if (res.verdict === "clear" && res.pixels.total >= 40 && res.pixels.forest2020 === 0 && res.pixels.lossAfterCutoff === 0 && farEnough(riskCandidates, cLat, cLon, 0.006)) {
      polySpot = { lat: cLat, lon: cLon, ring, res };
    }
  }
}

if (!riskCandidates.length || nfLossCandidates.length < 2 || clearCandidates.length < 43 || !polySpot) {
  throw new Error(`Insufficient spots: risk=${riskCandidates.length}, nf=${nfLossCandidates.length}, clear=${clearCandidates.length}, poly=${Boolean(polySpot)}`);
}

const kgWeights = [420, 440, 390, 410, 460, 400, 430, 380, 450, 430, 400, 450, 410, 420, 430, 370, 480, 410, 440, 400, 390, 450, 420, 400, 430, 410, 420, 440, 390, 410, 460, 400, 430, 400, 410, 420, 440, 400, 380, 430, 410, 390, 420, 400, 440, 410, 340];
const plots = [];
let clearCursor = 0;

for (let i = 1; i <= 47; i += 1) {
  const ref = `P-${String(i).padStart(3, "0")}`;
  const kg = kgWeights[i - 1];
  if (i === 17) {
    const spot = riskCandidates[0];
    plots.push({
      ref,
      area_ha: 2.2,
      geometry_type: "point",
      lat: spot.lat,
      lon: spot.lon,
      kg,
      verdict: spot.res.verdict,
      loss_years: spot.res.lossYears,
      note: "2020 forest baseline with post-2020 clearing signal (real Hansen/JRC raster)",
    });
  } else if (i === 9 || i === 31) {
    const spot = nfLossCandidates[i === 9 ? 0 : 1];
    plots.push({
      ref,
      area_ha: 2.2,
      geometry_type: "point",
      lat: spot.lat,
      lon: spot.lon,
      kg,
      verdict: spot.res.verdict,
      loss_years: spot.res.lossYears,
      note: "Post-2020 tree-cover loss on 2020 non-forest land (shade-tree pruning / replanting)",
    });
  } else if (i === 47) {
    plots.push({
      ref,
      area_ha: 4.8,
      geometry_type: "polygon",
      lat: polySpot.lat,
      lon: polySpot.lon,
      ring_json: JSON.stringify(polySpot.ring),
      kg,
      verdict: polySpot.res.verdict,
      loss_years: [],
      note: "Cooperative block > 4 ha represented as EUDR Article 9 polygon",
    });
  } else {
    const spot = clearCandidates[clearCursor++];
    const areaHa = Number((1.2 + ((i % 7) * 0.15)).toFixed(2));
    plots.push({
      ref,
      area_ha: areaHa,
      geometry_type: "point",
      lat: spot.lat,
      lon: spot.lon,
      kg,
      verdict: "clear",
      loss_years: [],
      note: "Established robusta smallholder plot",
    });
  }
}

const verified = checkPlots(idx, plots.map((p) => ({
  ref: p.ref,
  area_ha: p.area_ha,
  kind: p.geometry_type,
  lat: p.lat,
  lon: p.lon,
  ring_json: p.ring_json,
})), { cutoffYear: 2020, minPixels: 2 });

for (let i = 0; i < plots.length; i += 1) {
  if (verified[i].verdict !== plots[i].verdict) {
    throw new Error(`Plot ${plots[i].ref} mismatch: expected ${plots[i].verdict}, got ${verified[i].verdict}`);
  }
  plots[i].verdict = verified[i].verdict;
  plots[i].loss_years = verified[i].lossYears;
}

const lotPath = path.join(root, "sites", "workbench", "data", "lot-VN-DL-0412.json");
const lot = JSON.parse(await readFile(lotPath, "utf8"));
lot.commune = "East Buon Ma Thuot / Krong Pac Border (Dak Lak Two-Tier Model)";
lot.cached_evidence = {
  aoi_id: idx.aoi_id,
  peer_origin: "https://plotline-eudr-evidence.pages.dev",
  retrieved_at: new Date().toISOString(),
  sha256: idx.sha256,
};
lot.plots = plots;

await writeFile(lotPath, `${JSON.stringify(lot, null, 2)}\n`);
console.log(`Updated lot-VN-DL-0412.json with 47 verified Dak Lak AOI plots (risk=${riskCandidates[0].lat},${riskCandidates[0].lon}, sha256=${idx.sha256})`);

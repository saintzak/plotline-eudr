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
const farEnough = (list, lat, lon, minDeg = 0.008) =>
  list.every((p) => Math.hypot(p.lat - lat, p.lon - lon) >= minDeg);

// Keep special focal plots comfortably inside the AOI interior so map labels never clip.
const marginR = 32;
const marginC = 32;

const riskCandidates = [];
const nfLossCandidates = [];
const clearCandidates = [];

for (let r = marginR; r < h - marginR; r += 4) {
  for (let c = marginC; c < w - marginC; c += 4) {
    const lat = Number((lat0 - (r + 0.5) * step).toFixed(6));
    const lon = Number((lon0 + (c + 0.5) * step).toFixed(6));
    const res = checkPlots(idx, [{ ref: "probe", kind: "point", area_ha: 2.2, lat, lon }], {
      cutoffYear: 2020,
      minPixels: 2,
    })[0];
    if (res.verdict === "deforestation_risk" && res.pixels.both >= 4 && farEnough(riskCandidates, lat, lon, 0.015)) {
      riskCandidates.push({ lat, lon, res });
    } else if (
      res.verdict === "loss_not_forest_2020"
      && res.pixels.both === 0
      && res.pixels.forest2020 === 0
      && res.pixels.lossAfterCutoff >= 3
      && farEnough(nfLossCandidates, lat, lon, 0.025)
    ) {
      nfLossCandidates.push({ lat, lon, res });
    }
  }
}

if (!riskCandidates.length) {
  throw new Error("No suitable interior deforestation_risk candidate found.");
}
const chosenRisk = riskCandidates[0];

const distinctNf = nfLossCandidates.filter((c) => Math.hypot(c.lat - chosenRisk.lat, c.lon - chosenRisk.lon) >= 0.02);
if (distinctNf.length < 2) {
  throw new Error(`Insufficient well-separated non-forest loss candidates: ${distinctNf.length}`);
}
const chosenNf = [distinctNf[0], distinctNf[distinctNf.length - 1]];
const focalList = [chosenRisk, ...chosenNf];

let polySpot = null;
for (let r = marginR + 12; r < h - marginR - 12 && !polySpot; r += 6) {
  for (let c = marginC + 12; c < w - marginC - 12 && !polySpot; c += 6) {
    const cLat = Number((lat0 - (r + 0.5) * step).toFixed(6));
    const cLon = Number((lon0 + (c + 0.5) * step).toFixed(6));
    if (!farEnough(focalList, cLat, cLon, 0.018)) continue;
    const d = 0.00102;
    const ring = [
      [Number((cLon - d).toFixed(6)), Number((cLat - d).toFixed(6))],
      [Number((cLon + d).toFixed(6)), Number((cLat - d).toFixed(6))],
      [Number((cLon + d).toFixed(6)), Number((cLat + d).toFixed(6))],
      [Number((cLon - d).toFixed(6)), Number((cLat + d).toFixed(6))],
      [Number((cLon - d).toFixed(6)), Number((cLat - d).toFixed(6))],
    ];
    const res = checkPlots(idx, [{ ref: "P-047", kind: "polygon", area_ha: 4.8, ring_json: JSON.stringify(ring) }], {
      cutoffYear: 2020,
      minPixels: 2,
    })[0];
    if (res.verdict === "clear" && res.pixels.total >= 40 && res.pixels.forest2020 === 0 && res.pixels.lossAfterCutoff === 0) {
      polySpot = { lat: cLat, lon: cLon, ring, res };
    }
  }
}
if (!polySpot) {
  throw new Error("No clear >4 ha polygon site found in interior.");
}

// Collect spatially stratified clear plots across the full 10x10 km AOI using 7x7 cells.
const occupied = [...focalList, { lat: polySpot.lat, lon: polySpot.lon }];
const gridCells = 7;
const cellCandidates = [];
for (let gy = 0; gy < gridCells; gy += 1) {
  for (let gx = 0; gx < gridCells; gx += 1) {
    const rCenter = Math.round(24 + ((gy + 0.5) / gridCells) * (h - 48));
    const cCenter = Math.round(24 + ((gx + 0.5) / gridCells) * (w - 48));
    let picked = null;
    for (let dr = -14; dr <= 14 && !picked; dr += 4) {
      for (let dc = -14; dc <= 14 && !picked; dc += 4) {
        const rr = rCenter + dr;
        const cc = cCenter + dc;
        if (rr < 16 || rr >= h - 16 || cc < 16 || cc >= w - 16) continue;
        const lat = Number((lat0 - (rr + 0.5) * step).toFixed(6));
        const lon = Number((lon0 + (cc + 0.5) * step).toFixed(6));
        if (!farEnough(occupied, lat, lon, 0.0085)) continue;
        if (!farEnough(clearCandidates, lat, lon, 0.0085)) continue;
        const res = checkPlots(idx, [{ ref: "probe", kind: "point", area_ha: 1.6, lat, lon }], {
          cutoffYear: 2020,
          minPixels: 2,
        })[0];
        if (res.verdict === "clear" && res.pixels.forest2020 === 0 && res.pixels.lossAfterCutoff === 0) {
          picked = { lat, lon, res };
          cellCandidates.push(picked);
          clearCandidates.push(picked);
        }
      }
    }
  }
}

// Fill remaining slots evenly across full AOI if fewer than 43 cells yielded spots.
for (let r = 20; r < h - 20 && clearCandidates.length < 43; r += 9) {
  for (let c = 20; c < w - 20 && clearCandidates.length < 43; c += 9) {
    const lat = Number((lat0 - (r + 0.5) * step).toFixed(6));
    const lon = Number((lon0 + (c + 0.5) * step).toFixed(6));
    if (!farEnough(occupied, lat, lon, 0.008)) continue;
    if (!farEnough(clearCandidates, lat, lon, 0.0075)) continue;
    const res = checkPlots(idx, [{ ref: "probe", kind: "point", area_ha: 1.6, lat, lon }], {
      cutoffYear: 2020,
      minPixels: 2,
    })[0];
    if (res.verdict === "clear" && res.pixels.forest2020 === 0 && res.pixels.lossAfterCutoff === 0) {
      clearCandidates.push({ lat, lon, res });
    }
  }
}

if (clearCandidates.length < 43) {
  throw new Error(`Insufficient stratified clear plots: ${clearCandidates.length}/43`);
}

const kgWeights = [
  420, 440, 390, 410, 460, 400, 430, 380, 450, 430,
  400, 450, 410, 420, 430, 370, 480, 410, 440, 400,
  390, 450, 420, 400, 430, 410, 420, 440, 390, 410,
  460, 400, 430, 400, 410, 420, 440, 400, 380, 430,
  410, 390, 420, 400, 440, 410, 340,
];

const plots = [];
let clearCursor = 0;

for (let i = 1; i <= 47; i += 1) {
  const ref = `P-${String(i).padStart(3, "0")}`;
  const kg = kgWeights[i - 1];
  if (i === 17) {
    plots.push({
      ref,
      area_ha: 2.2,
      geometry_type: "point",
      lat: chosenRisk.lat,
      lon: chosenRisk.lon,
      kg,
      verdict: chosenRisk.res.verdict,
      pixels: chosenRisk.res.pixels,
      loss_years: chosenRisk.res.lossYears,
      note: "Post-2020 tree-cover loss inside 2020 JRC forest baseline (requires exclusion or Art. 10-11 review)",
    });
  } else if (i === 9 || i === 31) {
    const spot = i === 9 ? chosenNf[0] : chosenNf[1];
    plots.push({
      ref,
      area_ha: 2.2,
      geometry_type: "point",
      lat: spot.lat,
      lon: spot.lon,
      kg,
      verdict: spot.res.verdict,
      pixels: spot.res.pixels,
      loss_years: spot.res.lossYears,
      note: "Post-2020 tree-cover loss on 2020 non-forest land (shade-tree pruning or coffee rejuvenation)",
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
      pixels: polySpot.res.pixels,
      loss_years: [],
      note: "Consolidated cooperative block > 4 ha represented as EUDR Article 9 polygon",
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
      pixels: spot.res.pixels,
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
  plots[i].pixels = verified[i].pixels;
  plots[i].loss_years = verified[i].lossYears;
}

const farmerRoster = [
  { farmer_code: "F-01", full_name: "Nguyen Van Minh (Synthetic)", phone: "+84-90-000-0101", farmgate_vnd_per_kg: 114500, plot_refs: ["P-001", "P-002", "P-003", "P-004"] },
  { farmer_code: "F-02", full_name: "H'Hen Nie (Synthetic)", phone: "+84-90-000-0102", farmgate_vnd_per_kg: 114500, plot_refs: ["P-009", "P-017", "P-031"] },
  { farmer_code: "F-03", full_name: "Y Blun Eban (Synthetic)", phone: "+84-90-000-0103", farmgate_vnd_per_kg: 113800, plot_refs: ["P-005", "P-006", "P-007", "P-008"] },
  { farmer_code: "F-04", full_name: "Tran Thi Thu Ha (Synthetic)", phone: "+84-90-000-0104", farmgate_vnd_per_kg: 114500, plot_refs: ["P-010", "P-011", "P-012", "P-013"] },
  { farmer_code: "F-05", full_name: "Le Hoang Nam (Synthetic)", phone: "+84-90-000-0105", farmgate_vnd_per_kg: 112000, plot_refs: ["P-014", "P-015", "P-016", "P-018"] },
  { farmer_code: "F-06", full_name: "H'Mlo Kbuor (Synthetic)", phone: "+84-90-000-0106", farmgate_vnd_per_kg: 114500, plot_refs: ["P-019", "P-020", "P-021", "P-022"] },
  { farmer_code: "F-07", full_name: "Pham Quoc Hung (Synthetic)", phone: "+84-90-000-0107", farmgate_vnd_per_kg: 109000, plot_refs: ["P-023", "P-024", "P-025", "P-026"] },
  { farmer_code: "F-08", full_name: "Y Wun Nie (Synthetic)", phone: "+84-90-000-0108", farmgate_vnd_per_kg: 114000, plot_refs: ["P-027", "P-028", "P-029", "P-030"] },
  { farmer_code: "F-09", full_name: "Vo Thi Kim Anh (Synthetic)", phone: "+84-90-000-0109", farmgate_vnd_per_kg: 113500, plot_refs: ["P-032", "P-033", "P-034", "P-035"] },
  { farmer_code: "F-10", full_name: "Bui Thanh Tuan (Synthetic)", phone: "+84-90-000-0110", farmgate_vnd_per_kg: 111500, plot_refs: ["P-036", "P-037", "P-038", "P-039"] },
  { farmer_code: "F-11", full_name: "H'Bia Eban (Synthetic)", phone: "+84-90-000-0111", farmgate_vnd_per_kg: 114500, plot_refs: ["P-040", "P-041", "P-042", "P-043"] },
  { farmer_code: "F-12", full_name: "Do Minh Duc (Synthetic)", phone: "+84-90-000-0112", farmgate_vnd_per_kg: 114500, plot_refs: ["P-044", "P-045", "P-046", "P-047"] },
];

const lotPath = path.join(root, "sites", "workbench", "data", "lot-VN-DL-0412.json");
const lot = JSON.parse(await readFile(lotPath, "utf8"));
lot.commune = "East Buon Ma Thuot / Krong Pac Border (Dak Lak Two-Tier Model)";
lot.synthetic_notice = "Sample Dak Lak cooperative lot (synthetic farm records on real public satellite pixels). Risk screening only, not a legal determination.";
lot.cached_evidence = {
  aoi_id: idx.aoi_id,
  peer_origin: "https://plotline-eudr-evidence.pages.dev",
  retrieved_at: new Date().toISOString(),
  sha256: idx.sha256,
};
lot.private_local_only = {
  farmer_roster: farmerRoster,
  farmgate_prices_vnd_per_kg: {
    grade_1: 114500,
    grade_2: 109000,
  },
  internal_notes: "Farmer names, phones, and VND farmgate prices stay inside browser memory and are withheld on buyer disclosure.",
};
lot.plots = plots;

await writeFile(lotPath, `${JSON.stringify(lot, null, 2)}\n`);
const totalKg = plots.reduce((s, p) => s + p.kg, 0);
const postRebalanceKg = plots.filter((p) => p.verdict !== "deforestation_risk").reduce((s, p) => s + p.kg, 0);
console.log(JSON.stringify({
  updated: "lot-VN-DL-0412.json",
  plots: plots.length,
  totalKg,
  postRebalanceKg,
  p017: [chosenRisk.lat, chosenRisk.lon, chosenRisk.res.pixels],
  p009: [chosenNf[0].lat, chosenNf[0].lon, chosenNf[0].res.pixels],
  p031: [chosenNf[1].lat, chosenNf[1].lon, chosenNf[1].res.pixels],
  p047: [polySpot.lat, polySpot.lon, polySpot.res.pixels],
  farmers: farmerRoster.length,
}));

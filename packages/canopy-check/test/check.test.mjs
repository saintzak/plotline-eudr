import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkPlots } from "../index.mjs";

function makeSyntheticIndex() {
  const w = 12;
  const h = 12;
  const step = 0.001;
  const lon0 = 108.0;
  const lat0 = 12.612;
  const data = new Uint8Array(w * h);

  // Forest 2020 + loss 2022 cluster at rows 2..4, cols 2..4
  for (let r = 2; r <= 4; r += 1) {
    for (let c = 2; c <= 4; c += 1) {
      data[r * w + c] = 0x80 | 22;
    }
  }

  // Non-forest 2020 + loss 2023 cluster at rows 7..9, cols 7..9
  for (let r = 7; r <= 9; r += 1) {
    for (let c = 7; c <= 9; c += 1) {
      data[r * w + c] = 23;
    }
  }

  // Single isolated pixel at row 1, col 10 (tests minPixels=2 threshold)
  data[1 * w + 10] = 0x80 | 21;

  const sha256 = createHash("sha256").update(data).digest("hex");
  return {
    aoi_id: "synthetic-test-tile",
    bbox: [lon0, lat0 - h * step, lon0 + w * step, lat0],
    grid: { lon0, lat0, step, w, h },
    sha256,
    data,
  };
}

test("golden pixel bit decoding and EUDR verdict classification", () => {
  const idx = makeSyntheticIndex();
  const res = checkPlots(idx, [
    { ref: "DEF", kind: "point", area_ha: 12.0, lat: 12.6085, lon: 108.0035 },
    { ref: "NF_LOSS", kind: "point", area_ha: 12.0, lat: 12.6035, lon: 108.0085 },
    { ref: "CLEAR", kind: "point", area_ha: 1.5, lat: 12.6055, lon: 108.0015 },
    { ref: "OUT", kind: "point", area_ha: 1.5, lat: 13.5, lon: 108.5 },
  ], { cutoffYear: 2020, minPixels: 2 });

  assert.equal(res[0].verdict, "deforestation_risk");
  assert(res[0].pixels.both >= 2);
  assert.deepEqual(res[0].lossYears, [2022]);
  assert.equal(res[0].evidenceSha256, idx.sha256);

  assert.equal(res[1].verdict, "loss_not_forest_2020");
  assert.equal(res[1].pixels.both, 0);
  assert(res[1].pixels.lossAfterCutoff >= 2);
  assert.deepEqual(res[1].lossYears, [2023]);

  assert.equal(res[2].verdict, "clear");
  assert.equal(res[2].pixels.lossAfterCutoff, 0);

  assert.equal(res[3].verdict, "no_coverage");
  assert.equal(res[3].pixels.total, 0);
});

test("polygon (> 4 ha) ray casting and GeoJSON FeatureCollection support", () => {
  const idx = makeSyntheticIndex();
  const fc = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { ref: "POLY-RISK", area_ha: 6.2 },
        geometry: {
          type: "Polygon",
          coordinates: [[[108.0018, 12.6072], [108.0049, 12.6072], [108.0049, 12.6102], [108.0018, 12.6102], [108.0018, 12.6072]]],
        },
      },
      {
        type: "Feature",
        properties: { ref: "POLY-CLEAR", area_ha: 5.1 },
        geometry: {
          type: "Polygon",
          coordinates: [[[108.0002, 12.6002], [108.0032, 12.6002], [108.0032, 12.6032], [108.0002, 12.6032], [108.0002, 12.6002]]],
        },
      },
    ],
  };

  const res = checkPlots(idx, fc, { cutoffYear: 2020, minPixels: 2 });
  assert.equal(res[0].ref, "POLY-RISK");
  assert.equal(res[0].verdict, "deforestation_risk");
  assert.equal(res[1].ref, "POLY-CLEAR");
  assert.equal(res[1].verdict, "clear");
});

test("minPixels threshold and tiny-point fallback inside AOI", () => {
  const idx = makeSyntheticIndex();
  const singlePixel = checkPlots(idx, [
    { ref: "SINGLE", kind: "point", area_ha: 0.05, lat: 12.6105, lon: 108.0105 },
  ], { cutoffYear: 2020, minPixels: 2 });
  assert.equal(singlePixel[0].pixels.total, 1);
  assert.equal(singlePixel[0].pixels.both, 1);
  assert.equal(singlePixel[0].verdict, "clear");

  const strictOne = checkPlots(idx, [
    { ref: "SINGLE", kind: "point", area_ha: 0.05, lat: 12.6105, lon: 108.0105 },
  ], { cutoffYear: 2020, minPixels: 1 });
  assert.equal(strictOne[0].verdict, "deforestation_risk");
});

test("real Dak Lak raster smoke test against 47 lot plots and out-of-bounds check", async () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const indexMeta = JSON.parse(
    await readFile(path.join(repoRoot, "sites/evidence/evidence/index.json"), "utf8"),
  );
  const binBytes = new Uint8Array(
    await readFile(path.join(repoRoot, "sites/evidence/evidence/aoi.bin")),
  );
  const actualSha = createHash("sha256").update(binBytes).digest("hex");
  assert.equal(actualSha, indexMeta.sha256);

  const lot = JSON.parse(
    await readFile(path.join(repoRoot, "sites/workbench/data/lot-VN-DL-0412.json"), "utf8"),
  );
  assert.equal(lot.plots.length, 47);

  const index = { ...indexMeta, data: binBytes };
  const results = checkPlots(index, lot.plots, { cutoffYear: 2020, minPixels: 2 });
  assert.equal(results.length, 47);

  const byRef = new Map(results.map((r) => [r.ref, r]));
  assert.equal(byRef.get("P-017")?.verdict, "deforestation_risk");
  assert.equal(byRef.get("P-009")?.verdict, "loss_not_forest_2020");
  assert.equal(byRef.get("P-031")?.verdict, "loss_not_forest_2020");
  assert.equal(byRef.get("P-047")?.verdict, "clear");
  assert.ok((byRef.get("P-047")?.pixels.total || 0) > 10);

  for (const plot of lot.plots) {
    assert.equal(byRef.get(plot.ref)?.verdict, plot.verdict, `Mismatch on ${plot.ref}`);
  }

  const oob = checkPlots(index, [
    { ref: "OUTSIDE-AOI", kind: "point", area_ha: 1.5, lat: 12.1, lon: 107.5 },
  ], { cutoffYear: 2020, minPixels: 2 });
  assert.equal(oob[0].verdict, "no_coverage");
});

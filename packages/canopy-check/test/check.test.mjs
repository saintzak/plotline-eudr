import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkPlots, loadIndex, summarizeResults } from "../index.mjs";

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

  // Forest 2020 + loss 2020 (on or before 31 Dec 2020 cutoff) at rows 0..1, cols 0..1
  for (let r = 0; r <= 1; r += 1) {
    for (let c = 0; c <= 1; c += 1) {
      data[r * w + c] = 0x80 | 20;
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

test("golden pixel bit decoding, 2020 cutoff boundary, and EUDR verdicts", () => {
  const idx = makeSyntheticIndex();
  const res = checkPlots(idx, [
    { ref: "DEF", kind: "point", area_ha: 12.0, lat: 12.6085, lon: 108.0035 },
    { ref: "NF_LOSS", kind: "point", area_ha: 12.0, lat: 12.6035, lon: 108.0085 },
    { ref: "CUTOFF_2020", kind: "point", area_ha: 3.5, lat: 12.611, lon: 108.001 },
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

  // 2020 loss is excluded from post-2020 (> 2020) triggering deforestation_risk
  assert.equal(res[2].verdict, "clear");
  assert(res[2].pixels.forest2020 >= 2);
  assert.equal(res[2].pixels.lossAfterCutoff, 0);

  assert.equal(res[3].verdict, "clear");
  assert.equal(res[3].pixels.lossAfterCutoff, 0);

  assert.equal(res[4].verdict, "no_coverage");
  assert.equal(res[4].pixels.total, 0);

  const summary = summarizeResults(res);
  assert.deepEqual(summary, {
    total: 5,
    clear: 2,
    deforestation_risk: 1,
    loss_not_forest_2020: 1,
    no_coverage: 1,
  });
});

test("polygon (> 4 ha) ray casting with concave shape, interior hole ring, and GeoJSON", () => {
  const idx = makeSyntheticIndex();
  // Outer ring spans cols 1..5, rows 1..5 (covering risk cluster at rows 2..4, cols 2..4)
  // Interior hole excludes rows 2..4, cols 2..4 so risk cluster pixels are omitted!
  const donutPolygon = [
    [[108.001, 12.606], [108.006, 12.606], [108.006, 12.611], [108.001, 12.611], [108.001, 12.606]],
    [[108.002, 12.607], [108.005, 12.607], [108.005, 12.610], [108.002, 12.610], [108.002, 12.607]],
  ];

  // L-shaped concave polygon curving around the north-east side without intersecting rows 2..4, cols 2..4
  const concaveClear = [
    [
      [108.0002, 12.6002],
      [108.0032, 12.6002],
      [108.0032, 12.6018],
      [108.0018, 12.6018],
      [108.0018, 12.6042],
      [108.0002, 12.6042],
      [108.0002, 12.6002],
    ],
  ];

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
        properties: { ref: "POLY-DONUT", area_ha: 9.0 },
        geometry: {
          type: "Polygon",
          coordinates: donutPolygon,
        },
      },
      {
        type: "Feature",
        properties: { ref: "POLY-CONCAVE-CLEAR", area_ha: 5.1 },
        geometry: {
          type: "Polygon",
          coordinates: concaveClear,
        },
      },
    ],
  };

  const res = checkPlots(idx, fc, { cutoffYear: 2020, minPixels: 2 });
  assert.equal(res[0].ref, "POLY-RISK");
  assert.equal(res[0].verdict, "deforestation_risk");
  assert.equal(res[1].ref, "POLY-DONUT");
  assert.equal(res[1].verdict, "clear");
  assert.equal(res[1].pixels.both, 0);
  assert.equal(res[2].ref, "POLY-CONCAVE-CLEAR");
  assert.equal(res[2].verdict, "clear");
});

test("minPixels threshold, equal-area buffer, and tiny-point single-pixel fallback", () => {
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

test("no_coverage handles out-of-bounds, NaN coordinates, and malformed rings", () => {
  const idx = makeSyntheticIndex();
  const res = checkPlots(idx, [
    { ref: "NAN-PT", kind: "point", area_ha: 1.5, lat: Number.NaN, lon: 108.005 },
    { ref: "EMPTY-POLY", kind: "polygon", area_ha: 5.0, ring_json: "[]" },
    { ref: "NAN-POLY", kind: "polygon", area_ha: 5.0, ring: [[[Number.NaN, 12.6], [108.002, 12.6], [108.002, 12.602]]] },
    { ref: "OUT-POLY", kind: "polygon", area_ha: 6.0, ring_json: "[[[109.1,12.1],[109.2,12.1],[109.2,12.2],[109.1,12.1]]]" },
  ]);
  for (const item of res) {
    assert.equal(item.verdict, "no_coverage", `Expected no_coverage for ${item.ref}`);
    assert.equal(item.pixels.total, 0);
  }
});

test("loadIndex() verifies matching SHA-256 and rejects tampered binary tiles", async () => {
  const idx = makeSyntheticIndex();
  const metaJson = JSON.stringify({
    aoi_id: idx.aoi_id,
    bin: "./aoi.bin",
    bbox: idx.bbox,
    grid: idx.grid,
    sha256: idx.sha256,
  });

  const validFetch = async (url) => {
    if (url.endsWith("index.json")) {
      return new Response(metaJson, { status: 200 });
    }
    return new Response(idx.data, { status: 200 });
  };
  const loaded = await loadIndex("https://example.test/evidence/index.json", validFetch);
  assert.equal(loaded.sha256, idx.sha256);
  assert.equal(loaded.data.length, idx.data.length);

  const tampered = new Uint8Array(idx.data);
  tampered[0] ^= 0xff;
  const tamperedFetch = async (url) => {
    if (url.endsWith("index.json")) {
      return new Response(metaJson, { status: 200 });
    }
    return new Response(tampered, { status: 200 });
  };
  await assert.rejects(
    loadIndex("https://example.test/evidence/index.json", tamperedFetch),
    /Evidence SHA-256 mismatch/,
  );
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

test("private withheld field lists align across workbench, buyer, and write-window guard", async () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const canonical = [
    "farmer_roster",
    "national_ids_and_phones",
    "farmgate_prices_vnd",
    "internal_notes",
  ];
  const reqJson = JSON.parse(await readFile(path.join(repoRoot, "sites/buyer/requirements.json"), "utf8"));
  assert.deepEqual(reqJson.withheld_private_fields, canonical);

  const buyerMod = await import("../../../sites/buyer/script.js");
  assert.deepEqual(buyerMod.DEFAULT_REQUIREMENTS.withheld_private_fields, canonical);

  const wbSrc = await readFile(path.join(repoRoot, "sites/workbench/script.js"), "utf8");
  for (const key of canonical) {
    assert(wbSrc.includes(`"${key}"`), `Missing canonical key ${key} in workbench/script.js`);
  }

  const wwSrc = await readFile(path.join(repoRoot, "sites/buyer/bridge/write-window.js"), "utf8");
  const m = wwSrc.match(/const FORBIDDEN_KEYS = new Set\(\[([\s\S]*?)\]\);/);
  assert(m, "FORBIDDEN_KEYS set missing in write-window.js");
  const forbidden = new Set(Array.from(m[1].matchAll(/"([^"]+)"/g), (x) => x[1]));
  for (const key of canonical) {
    assert(forbidden.has(key), `FORBIDDEN_KEYS must be a superset containing ${key}`);
  }
});

test("second independent coffee region (Lam Dong) verifies GEO-04 outside Dak Lak AOI", async () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const dlMeta = JSON.parse(await readFile(path.join(repoRoot, "sites/evidence/evidence/index.json"), "utf8"));
  const dlBin = new Uint8Array(await readFile(path.join(repoRoot, "sites/evidence/evidence/aoi.bin")));
  const ldMeta = JSON.parse(await readFile(path.join(repoRoot, "sites/evidence-lamdong/evidence/index.json"), "utf8"));
  const ldBin = new Uint8Array(await readFile(path.join(repoRoot, "sites/evidence-lamdong/evidence/aoi.bin")));

  const actualLdSha = createHash("sha256").update(ldBin).digest("hex");
  assert.equal(actualLdSha, ldMeta.sha256);
  assert.notEqual(ldMeta.sha256, dlMeta.sha256);

  const geo04 = [{ ref: "GEO-04", kind: "point", area_ha: 1.8, lat: 11.614825, lon: 107.805412 }];
  const onDakLak = checkPlots({ ...dlMeta, data: dlBin }, geo04, { cutoffYear: 2020, minPixels: 2 });
  assert.equal(onDakLak[0].verdict, "no_coverage");

  const onLamDong = checkPlots({ ...ldMeta, data: ldBin }, geo04, { cutoffYear: 2020, minPixels: 2 });
  assert.notEqual(onLamDong[0].verdict, "no_coverage");
  assert(onLamDong[0].pixels.total > 0, "Expected GEO-04 to sample real pixels inside Lam Dong AOI");
});

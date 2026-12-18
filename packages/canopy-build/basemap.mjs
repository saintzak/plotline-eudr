#!/usr/bin/env node
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fromUrl } from "geotiff";

const execFileAsync = promisify(execFile);

const DEFAULT_SCENE = {
  id: "S2B_48PZV_20260406_0_L2A",
  acquiredAt: "2026-04-06T03:24:25.820Z",
  cloudCoverPct: 0.043006,
  zone: 48,
  tciUrl: "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/48/P/ZV/2026/4/S2B_48PZV_20260406_0_L2A/TCI.tif",
};

const STAC_SEARCH_URL = "https://earth-search.aws.element84.com/v1/search";

function parseArgs(argv) {
  const opts = {
    index: null,
    out: null,
    scene: null,
    zone: null,
    scale: 3,
    autoStac: false,
    basemapFile: "dak-lak-s2-20260406.webp",
    overlayFile: "dak-lak-forest-overlay.webp",
    metaFile: "basemap-meta.json",
    noOverlay: false,
    quality: 80,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--index") opts.index = argv[++i];
    else if (a === "--out") opts.out = argv[++i];
    else if (a === "--scene") opts.scene = argv[++i];
    else if (a === "--zone") opts.zone = Number(argv[++i]);
    else if (a === "--scale") opts.scale = Number(argv[++i]);
    else if (a === "--auto-stac") opts.autoStac = true;
    else if (a === "--basemap-file") opts.basemapFile = argv[++i];
    else if (a === "--overlay-file") opts.overlayFile = argv[++i];
    else if (a === "--meta-file") opts.metaFile = argv[++i];
    else if (a === "--no-overlay") opts.noOverlay = true;
    else if (a === "--quality") opts.quality = Number(argv[++i]);
  }
  if (!opts.index || !opts.out) {
    throw new Error(
      "Usage: node basemap.mjs --index <index.json> --out <dir> [--scene <tci.tif>] [--zone <1-60>] [--scale <1-4>] [--auto-stac]"
    );
  }
  if (!Number.isInteger(opts.scale) || opts.scale < 1 || opts.scale > 4) {
    throw new Error(`Invalid --scale (${opts.scale}): must be integer 1..4`);
  }
  return opts;
}

function wgs84ToUtm(lonDeg, latDeg, zone) {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const lon0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const tanLat = Math.tan(lat);
  const N = a / Math.sqrt(1 - e2 * sinLat * sinLat);
  const T = tanLat * tanLat;
  const C = ep2 * cosLat * cosLat;
  const A = cosLat * (lon - lon0);
  const M = a * (
    (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 ** 3) / 256) * lat
    - ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * lat)
    + ((15 * e2 * e2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * lat)
    - ((35 * e2 ** 3) / 3072) * Math.sin(6 * lat)
  );
  const easting = 500000 + k0 * N * (
    A
    + ((1 - T + C) * A ** 3) / 6
    + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120
  );
  let northing = k0 * (
    M + N * tanLat * (
      (A * A) / 2
      + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24
      + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720
    )
  );
  if (latDeg < 0) northing += 10000000;
  return [easting, northing];
}

function zoneFromEpsg(code, fallbackLon) {
  if (Number.isFinite(code)) {
    if (code >= 32601 && code <= 32660) return code - 32600;
    if (code >= 32701 && code <= 32760) return code - 32700;
  }
  return Math.floor((fallbackLon + 180) / 6) + 1;
}

async function resolveScene(opts, indexMeta) {
  if (opts.scene) {
    const centerLon = (indexMeta.bbox[0] + indexMeta.bbox[2]) / 2;
    return {
      id: path.basename(path.dirname(opts.scene)) || "custom-sentinel-2",
      acquiredAt: new Date().toISOString().slice(0, 10),
      cloudCoverPct: null,
      zone: Number.isInteger(opts.zone) ? opts.zone : Math.floor((centerLon + 180) / 6) + 1,
      tciUrl: opts.scene,
    };
  }
  if (!opts.autoStac) {
    return {
      ...DEFAULT_SCENE,
      zone: Number.isInteger(opts.zone) ? opts.zone : DEFAULT_SCENE.zone,
    };
  }

  const res = await fetch(STAC_SEARCH_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      collections: ["sentinel-2-l2a"],
      bbox: indexMeta.bbox,
      query: { "eo:cloud_cover": { lt: 10 } },
      limit: 15,
    }),
  });
  if (!res.ok) {
    throw new Error(`STAC search failed (${res.status})`);
  }
  const fc = await res.json();
  const centerLon = (indexMeta.bbox[0] + indexMeta.bbox[2]) / 2;
  const centerLat = (indexMeta.bbox[1] + indexMeta.bbox[3]) / 2;
  const corners = [
    [indexMeta.bbox[0], indexMeta.bbox[1]],
    [indexMeta.bbox[2], indexMeta.bbox[1]],
    [indexMeta.bbox[0], indexMeta.bbox[3]],
    [indexMeta.bbox[2], indexMeta.bbox[3]],
  ];
  const sorted = (fc.features || [])
    .filter((f) => f.assets?.visual?.href)
    .sort((a, b) => (a.properties?.["eo:cloud_cover"] ?? 100) - (b.properties?.["eo:cloud_cover"] ?? 100));

  for (const feat of sorted) {
    const epsgRaw = feat.properties?.["proj:epsg"] || feat.properties?.["proj:code"];
    const epsgNum = typeof epsgRaw === "string" && epsgRaw.includes(":")
      ? Number(epsgRaw.split(":")[1])
      : Number(epsgRaw);
    const zone = Number.isInteger(opts.zone) ? opts.zone : zoneFromEpsg(epsgNum, centerLon);
    const tciUrl = feat.assets.visual.href;
    const tiff = await fromUrl(tciUrl);
    const img = await tiff.getImage();
    const imgBox = img.getBoundingBox();
    const utmCorners = corners.map(([lo, la]) => wgs84ToUtm(lo, la, zone));
    const coversAll = utmCorners.every(
      ([e, n]) => e >= imgBox[0] && e <= imgBox[2] && n >= imgBox[1] && n <= imgBox[3]
    );
    if (coversAll) {
      return {
        id: feat.id,
        acquiredAt: feat.properties?.datetime || new Date().toISOString(),
        cloudCoverPct: Number(feat.properties?.["eo:cloud_cover"] ?? 0),
        zone,
        tciUrl,
      };
    }
  }
  throw new Error(`No low-cloud Sentinel-2 scene covered AOI around (${centerLat.toFixed(4)}, ${centerLon.toFixed(4)})`);
}

async function encodeWebpWithFfmpeg(tempDir, rawPath, width, height, pixFmt, outPath, extraArgs) {
  await execFileAsync("ffmpeg", [
    "-y",
    "-loglevel", "error",
    "-f", "rawvideo",
    "-pixel_format", pixFmt,
    "-video_size", `${width}x${height}`,
    "-i", rawPath,
    "-c:v", "libwebp",
    ...extraArgs,
    outPath,
  ]);
}

function buildOverlayRgba(binBytes, w, h, overlayScale = 2) {
  const outW = w * overlayScale;
  const outH = h * overlayScale;
  const rgba = new Uint8Array(outW * outH * 4);

  for (let r = 0; r < h; r += 1) {
    for (let c = 0; c < w; c += 1) {
      const byte = binBytes[r * w + c];
      const isForest = (byte & 0x80) !== 0;
      const lossCode = byte & 0x1F;
      let cr = 0;
      let cg = 0;
      let cb = 0;
      let ca = 0;

      if (isForest && lossCode >= 21) {
        cr = 217;
        cg = 45;
        cb = 32;
        ca = 230;
      } else if (!isForest && lossCode >= 21) {
        cr = 217;
        cg = 119;
        cb = 6;
        ca = 205;
      } else if (isForest) {
        cr = 26;
        cg = 122;
        cb = 82;
        ca = 95;
      }
      if (ca === 0) continue;

      for (let sr = 0; sr < overlayScale; sr += 1) {
        const rr = r * overlayScale + sr;
        for (let sc = 0; sc < overlayScale; sc += 1) {
          const cc = c * overlayScale + sc;
          const idx = (rr * outW + cc) * 4;
          rgba[idx] = cr;
          rgba[idx + 1] = cg;
          rgba[idx + 2] = cb;
          rgba[idx + 3] = ca;
        }
      }
    }
  }
  return { rgba, outW, outH };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const indexPath = path.resolve(opts.index);
  const indexDir = path.dirname(indexPath);
  const indexMeta = JSON.parse(await readFile(indexPath, "utf8"));
  const { lon0, lat0, step, w, h } = indexMeta.grid;

  const scene = await resolveScene(opts, indexMeta);
  const tiff = await fromUrl(scene.tciUrl);
  const img = await tiff.getImage();
  const [ox, oy] = img.getOrigin();
  const [rx, ry] = img.getResolution();
  const imgW = img.getWidth();
  const imgH = img.getHeight();

  const corners = [
    [indexMeta.bbox[0], indexMeta.bbox[1]],
    [indexMeta.bbox[2], indexMeta.bbox[1]],
    [indexMeta.bbox[0], indexMeta.bbox[3]],
    [indexMeta.bbox[2], indexMeta.bbox[3]],
  ];
  const utmCorners = corners.map(([lo, la]) => wgs84ToUtm(lo, la, scene.zone));
  const xs = utmCorners.map(([e]) => (e - ox) / rx);
  const ys = utmCorners.map(([, n]) => (n - oy) / ry);

  const pad = 4;
  const wc0 = Math.max(0, Math.floor(Math.min(...xs)) - pad);
  const wc1 = Math.min(imgW, Math.ceil(Math.max(...xs)) + pad);
  const wr0 = Math.max(0, Math.floor(Math.min(...ys)) - pad);
  const wr1 = Math.min(imgH, Math.ceil(Math.max(...ys)) + pad);
  const winW = wc1 - wc0;
  const winH = wr1 - wr0;
  if (winW <= 0 || winH <= 0) {
    throw new Error(`Scene ${scene.id} window does not overlap AOI bounds.`);
  }

  const rasters = await img.readRasters({ window: [wc0, wr0, wc1, wr1], samples: [0, 1, 2] });
  const [rBand, gBand, bBand] = rasters;

  const outW = w * opts.scale;
  const outH = h * opts.scale;
  const outStep = step / opts.scale;
  const rgb = new Uint8Array(outW * outH * 3);

  const sampleBilinear = (band, fx, fy) => {
    const x0 = Math.max(0, Math.min(winW - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(winH - 1, Math.floor(fy)));
    const x1 = Math.min(winW - 1, x0 + 1);
    const y1 = Math.min(winH - 1, y0 + 1);
    const dx = Math.max(0, Math.min(1, fx - x0));
    const dy = Math.max(0, Math.min(1, fy - y0));
    const v00 = band[y0 * winW + x0];
    const v10 = band[y0 * winW + x1];
    const v01 = band[y1 * winW + x0];
    const v11 = band[y1 * winW + x1];
    return Math.round(
      v00 * (1 - dx) * (1 - dy)
      + v10 * dx * (1 - dy)
      + v01 * (1 - dx) * dy
      + v11 * dx * dy
    );
  };

  for (let row = 0; row < outH; row += 1) {
    const lat = lat0 - (row + 0.5) * outStep;
    for (let col = 0; col < outW; col += 1) {
      const lon = lon0 + (col + 0.5) * outStep;
      const [e, n] = wgs84ToUtm(lon, lat, scene.zone);
      const fx = (e - ox) / rx - 0.5 - wc0;
      const fy = (n - oy) / ry - 0.5 - wr0;
      const p = (row * outW + col) * 3;
      rgb[p] = sampleBilinear(rBand, fx, fy);
      rgb[p + 1] = sampleBilinear(gBand, fx, fy);
      rgb[p + 2] = sampleBilinear(bBand, fx, fy);
    }
  }

  const outDir = path.resolve(opts.out);
  const { mkdir, stat } = await import("node:fs/promises");
  await mkdir(outDir, { recursive: true });
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "canopy-basemap-"));

  try {
    const rawRgbPath = path.join(tempDir, "basemap.rgb24");
    const basemapOutPath = path.join(outDir, opts.basemapFile);
    await writeFile(rawRgbPath, rgb);
    await encodeWebpWithFfmpeg(tempDir, rawRgbPath, outW, outH, "rgb24", basemapOutPath, [
      "-quality", String(opts.quality),
    ]);
    const basemapStat = await stat(basemapOutPath);
    if (basemapStat.size > 600 * 1024) {
      throw new Error(`Basemap ${basemapOutPath} exceeded 600 KB limit (${basemapStat.size} bytes)`);
    }

    let overlayInfo = null;
    if (!opts.noOverlay) {
      const binPath = path.resolve(indexDir, indexMeta.bin || "./aoi.bin");
      const binBytes = new Uint8Array(await readFile(binPath));
      const { rgba, outW: ovW, outH: ovH } = buildOverlayRgba(binBytes, w, h, 2);
      const rawRgbaPath = path.join(tempDir, "overlay.rgba");
      const overlayOutPath = path.join(outDir, opts.overlayFile);
      await writeFile(rawRgbaPath, rgba);
      await encodeWebpWithFfmpeg(tempDir, rawRgbaPath, ovW, ovH, "rgba", overlayOutPath, [
        "-lossless", "1",
      ]);
      const overlayStat = await stat(overlayOutPath);
      if (overlayStat.size > 120 * 1024) {
        throw new Error(`Overlay ${overlayOutPath} exceeded 120 KB limit (${overlayStat.size} bytes)`);
      }
      overlayInfo = {
        file: opts.overlayFile,
        width: ovW,
        height: ovH,
        bytes: overlayStat.size,
      };
    }

    const yearMatch = String(scene.acquiredAt).match(/^(20\d\d)/);
    const year = yearMatch ? yearMatch[1] : "2026";
    const meta = {
      aoi_id: indexMeta.aoi_id,
      scene_id: scene.id,
      acquired_at: scene.acquiredAt,
      cloud_cover_pct: scene.cloudCoverPct !== null ? Number(scene.cloudCoverPct.toFixed(4)) : null,
      utm_zone: scene.zone,
      bbox: indexMeta.bbox,
      width: outW,
      height: outH,
      basemap_file: opts.basemapFile,
      basemap_bytes: basemapStat.size,
      overlay: overlayInfo,
      attribution: `Contains modified Copernicus Sentinel data ${year} (Sentinel-2 L2A, ${scene.id}, ${scene.cloudCoverPct !== null ? `${scene.cloudCoverPct.toFixed(2)}%` : "low"} cloud)`,
    };
    await writeFile(path.join(outDir, opts.metaFile), `${JSON.stringify(meta, null, 2)}\n`);
    console.log(JSON.stringify(meta, null, 2));
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

await main();

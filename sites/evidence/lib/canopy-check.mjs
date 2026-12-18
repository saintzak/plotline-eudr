const EARTH_RADIUS_M = 6371000;
const DEG_TO_RAD = Math.PI / 180;

function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = Number(ring[i][0]);
    const yi = Number(ring[i][1]);
    const xj = Number(ring[j][0]);
    const yj = Number(ring[j][1]);
    const intersects = ((yi > lat) !== (yj > lat))
      && (lon < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInPolygon(lon, lat, rings) {
  if (!Array.isArray(rings) || !rings.length || !pointInRing(lon, lat, rings[0])) {
    return false;
  }
  for (let i = 1; i < rings.length; i += 1) {
    if (pointInRing(lon, lat, rings[i])) return false;
  }
  return true;
}

function normalizeRings(raw) {
  if (!Array.isArray(raw) || !raw.length) return [];
  if (typeof raw[0]?.[0] === "number") return [raw];
  return raw;
}

function parsePlot(entry, idx) {
  if (entry?.type === "Feature" && entry.geometry) {
    const props = entry.properties || {};
    const ref = String(props.ref || entry.id || `plot-${idx + 1}`);
    const areaHa = Number(props.area_ha ?? props.areaHa ?? 1);
    if (entry.geometry.type === "Point") {
      const [lon, lat] = entry.geometry.coordinates || [];
      return { ref, kind: "point", lon: Number(lon), lat: Number(lat), areaHa };
    }
    if (entry.geometry.type === "Polygon") {
      return { ref, kind: "polygon", rings: normalizeRings(entry.geometry.coordinates), areaHa };
    }
  }
  const ref = String(entry?.ref || `plot-${idx + 1}`);
  const areaHa = Number(entry?.area_ha ?? entry?.areaHa ?? 1);
  let rings = [];
  if (Array.isArray(entry?.ring)) {
    rings = normalizeRings(entry.ring);
  } else if (typeof entry?.ring_json === "string" && entry.ring_json.trim()) {
    try {
      rings = normalizeRings(JSON.parse(entry.ring_json));
    } catch {
      rings = [];
    }
  }
  if (rings.length && (entry?.kind === "polygon" || entry?.geometry_type === "polygon" || !Number.isFinite(Number(entry?.lat)))) {
    return { ref, kind: "polygon", rings, areaHa };
  }
  return {
    ref,
    kind: "point",
    lon: Number(entry?.lon),
    lat: Number(entry?.lat),
    areaHa: Number.isFinite(areaHa) && areaHa > 0 ? areaHa : 1,
  };
}

function toPlotList(input) {
  if (Array.isArray(input)) return input;
  if (input?.type === "FeatureCollection" && Array.isArray(input.features)) return input.features;
  if (Array.isArray(input?.plots)) return input.plots;
  if (Array.isArray(input?.features)) return input.features;
  return [];
}

async function sha256Hex(bytes) {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Load an evidence index JSON and its sibling binary Uint8 tile.
 *
 * :param indexUrl: URL (or string) pointing to evidence/index.json.
 * :param fetchImpl: Optional fetch implementation for tests.
 * :return: Loaded index object containing `grid`, `bbox`, `sha256`, and `data` (Uint8Array).
 */
export async function loadIndex(indexUrl, fetchImpl = fetch) {
  const resolvedIndexUrl = new URL(indexUrl, typeof location !== "undefined" ? location.href : undefined);
  const indexResp = await fetchImpl(resolvedIndexUrl.href, { cache: "no-store" });
  if (!indexResp.ok) {
    throw new Error(`Failed to fetch evidence index (${indexResp.status}): ${resolvedIndexUrl.href}`);
  }
  const meta = await indexResp.json();
  const binPath = meta.bin || "./aoi.bin";
  const binUrl = new URL(binPath, resolvedIndexUrl);
  const binResp = await fetchImpl(binUrl.href, { cache: "no-store" });
  if (!binResp.ok) {
    throw new Error(`Failed to fetch evidence raster (${binResp.status}): ${binUrl.href}`);
  }
  const bytes = new Uint8Array(await binResp.arrayBuffer());
  const expectedLen = Number(meta.grid?.w) * Number(meta.grid?.h);
  if (Number.isFinite(expectedLen) && bytes.length !== expectedLen) {
    throw new Error(`Evidence binary length mismatch: expected ${expectedLen}, got ${bytes.length}`);
  }
  if (meta.sha256) {
    const actualSha = await sha256Hex(bytes);
    if (actualSha && actualSha !== meta.sha256) {
      throw new Error(`Evidence SHA-256 mismatch: expected ${meta.sha256}, got ${actualSha}`);
    }
  }
  return { ...meta, data: bytes };
}

/**
 * Evaluate plots (GeoJSON FeatureCollection or plot descriptors) deterministically against an evidence tile.
 *
 * :param index: Loaded evidence index with `{ bbox, grid: { lon0, lat0, step, w, h }, sha256, data }`.
 * :param input: GeoJSON FeatureCollection or array of `{ ref, area_ha, kind, lat, lon, ring_json }`.
 * :param options: Optional `{ cutoffYear = 2020, minPixels = 2 }`.
 * :return: Array of per-plot verdicts, pixel counts, loss years, and evidenceSha256.
 */
export function checkPlots(index, input, { cutoffYear = 2020, minPixels = 2 } = {}) {
  const { grid, data } = index;
  const { lon0, lat0, step, w, h } = grid;
  const evidenceSha256 = index.sha256 || "unverified";
  const rawPlots = toPlotList(input);

  return rawPlots.map((raw, idx) => {
    const plot = parsePlot(raw, idx);
    let total = 0;
    let forest2020 = 0;
    let lossAfterCutoff = 0;
    let both = 0;
    const years = new Set();

    const recordPixel = (row, col) => {
      if (row < 0 || row >= h || col < 0 || col >= w) return;
      const byte = data[row * w + col];
      const isForest = (byte & 0x80) !== 0;
      const lossCode = byte & 0x1F;
      const lossYear = lossCode > 0 ? 2000 + lossCode : 0;
      total += 1;
      if (isForest) forest2020 += 1;
      if (lossYear > cutoffYear) {
        lossAfterCutoff += 1;
        years.add(lossYear);
        if (isForest) both += 1;
      }
    };

    if (plot.kind === "point") {
      if (Number.isFinite(plot.lat) && Number.isFinite(plot.lon)) {
        const minLon = lon0;
        const maxLon = lon0 + w * step;
        const maxLat = lat0;
        const minLat = lat0 - h * step;
        const inAoi = plot.lon >= minLon && plot.lon < maxLon && plot.lat <= maxLat && plot.lat > minLat;
        const radiusM = Math.sqrt((plot.areaHa * 10000) / Math.PI);
        const cosLat = Math.max(0.05, Math.cos(plot.lat * DEG_TO_RAD));
        const dLatMax = (radiusM / EARTH_RADIUS_M) / DEG_TO_RAD;
        const dLonMax = (radiusM / (EARTH_RADIUS_M * cosLat)) / DEG_TO_RAD;

        const cMin = Math.max(0, Math.floor((plot.lon - dLonMax - lon0) / step));
        const cMax = Math.min(w - 1, Math.floor((plot.lon + dLonMax - lon0) / step));
        const rMin = Math.max(0, Math.floor((lat0 - (plot.lat + dLatMax)) / step));
        const rMax = Math.min(h - 1, Math.floor((lat0 - (plot.lat - dLatMax)) / step));

        for (let r = rMin; r <= rMax; r += 1) {
          const pxLat = lat0 - (r + 0.5) * step;
          const dy = (pxLat - plot.lat) * DEG_TO_RAD * EARTH_RADIUS_M;
          for (let c = cMin; c <= cMax; c += 1) {
            const pxLon = lon0 + (c + 0.5) * step;
            const dx = (pxLon - plot.lon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
            if (dx * dx + dy * dy <= radiusM * radiusM) {
              recordPixel(r, c);
            }
          }
        }

        if (total === 0 && inAoi) {
          const col = Math.floor((plot.lon - lon0) / step);
          const row = Math.floor((lat0 - plot.lat) / step);
          recordPixel(row, col);
        }
      }
    } else if (
      plot.rings.length
      && plot.rings[0].length >= 3
      && plot.rings[0].every((pt) => Array.isArray(pt) && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
    ) {
      let pMinLon = Infinity;
      let pMaxLon = -Infinity;
      let pMinLat = Infinity;
      let pMaxLat = -Infinity;
      for (const pt of plot.rings[0]) {
        const pLon = Number(pt[0]);
        const pLat = Number(pt[1]);
        if (pLon < pMinLon) pMinLon = pLon;
        if (pLon > pMaxLon) pMaxLon = pLon;
        if (pLat < pMinLat) pMinLat = pLat;
        if (pLat > pMaxLat) pMaxLat = pLat;
      }
      if (pMaxLon > pMinLon && pMaxLat > pMinLat) {
        const cMin = Math.max(0, Math.floor((pMinLon - lon0) / step));
        const cMax = Math.min(w - 1, Math.floor((pMaxLon - lon0) / step));
        const rMin = Math.max(0, Math.floor((lat0 - pMaxLat) / step));
        const rMax = Math.min(h - 1, Math.floor((lat0 - pMinLat) / step));

        for (let r = rMin; r <= rMax; r += 1) {
          const pxLat = lat0 - (r + 0.5) * step;
          for (let c = cMin; c <= cMax; c += 1) {
            const pxLon = lon0 + (c + 0.5) * step;
            if (pointInPolygon(pxLon, pxLat, plot.rings)) {
              recordPixel(r, c);
            }
          }
        }
      }
    }

    let verdict = "clear";
    if (total === 0) {
      verdict = "no_coverage";
    } else if (both >= minPixels) {
      verdict = "deforestation_risk";
    } else if (lossAfterCutoff >= minPixels) {
      verdict = "loss_not_forest_2020";
    }

    return {
      ref: plot.ref,
      verdict,
      pixels: { total, forest2020, lossAfterCutoff, both },
      lossYears: Array.from(years).sort((a, b) => a - b),
      evidenceSha256,
    };
  });
}

/**
 * Count per-verdict totals across an array returned by checkPlots().
 *
 * :param results: Array returned by checkPlots().
 * :return: Object with total and counts per verdict code.
 */
export function summarizeResults(results) {
  const counts = {
    total: 0,
    clear: 0,
    deforestation_risk: 0,
    loss_not_forest_2020: 0,
    no_coverage: 0,
  };
  for (const item of results || []) {
    counts.total += 1;
    if (Object.hasOwn(counts, item.verdict)) {
      counts[item.verdict] += 1;
    }
  }
  return counts;
}

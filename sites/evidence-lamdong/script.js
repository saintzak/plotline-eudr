import { checkPlots, loadIndex } from "./lib/canopy-check.mjs";
import { SUPPORTED_LANGS, localeFor, t } from "./i18n.js";

function getInitialLang() {
  try {
    if (typeof location !== "undefined") {
      const q = new URLSearchParams(location.search).get("lang");
      if (q && SUPPORTED_LANGS.includes(q)) {
        if (typeof sessionStorage !== "undefined") sessionStorage.setItem("plotline_lang_v1", q);
        return q;
      }
    }
    const saved = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("plotline_lang_v1") : null;
    if (saved && SUPPORTED_LANGS.includes(saved)) return saved;
  } catch {
    // Ignore URL or storage read restrictions.
  }
  return "en";
}

function withLangUrl(base, lang) {
  const url = new URL(base);
  if (lang && lang !== "en") url.searchParams.set("lang", lang);
  return url.href;
}

export const VERDICT_CATALOG = {
  clear: {
    code: "clear",
    label: "No post-2020 deforestation signal in baseline layers",
    summary: "Plot pixels inside the AOI show no tree-cover loss after 2020 overlapping JRC 2020 forest cover. Risk screening only, not a legal determination.",
    implies_art13_break: false,
  },
  loss_not_forest_2020: {
    code: "loss_not_forest_2020",
    label: "Tree-cover loss on non-forest 2020 land (agroforestry or replanting)",
    summary: "Hansen GFC detected tree-cover loss after 2020, but JRC GFC2020 indicates the plot was not forest on 31 December 2020. Distinguishes shade-tree pruning from forest conversion.",
    implies_art13_break: false,
  },
  deforestation_risk: {
    code: "deforestation_risk",
    label: "Post-2020 loss overlapping 2020 forest cover",
    summary: "Hansen GFC detected post-2020 tree-cover loss intersecting pixels classified as forest in JRC GFC2020. For EU buyers, this signal can end Article 13 simplified due diligence and require full Article 10-11 review or exclusion.",
    implies_art13_break: true,
  },
  no_coverage: {
    code: "no_coverage",
    label: "Outside published AOI raster bounds",
    summary: "Submitted geometry falls outside the bounding box of this evidence tile and cannot be screened here.",
    implies_art13_break: false,
  },
};

export const COVERAGE_FALLBACK = {
  aoi_id: "vn-lam-dong-01",
  region: "Lam Dong Province, Viet Nam (Bao Loc Highlands)",
  status: "loading",
  cutoff_date: "2020-12-31",
  rule_basis: "Regulation (EU) 2023/1115 as amended by Regulation (EU) 2025/2650",
  bbox: [0, 0, 0, 0],
  sha256: "pending-index",
  sources: [
    { id: "JRC_GFC2020_V4", resolution_m: 10, license: "European Commission open data" },
    { id: "Hansen_GFC_2025_v1.13", resolution_m: 30, license: "CC BY 4.0" },
  ],
  disclaimer: "Deterministic screening against public global forest layers. Not a legal determination.",
};

class EvidenceEngine {
  constructor() {
    this.coverage = COVERAGE_FALLBACK;
    this.index = null;
    this.basemapImage = null;
    this.basemapMeta = null;
    this.pin = null;
    this.lang = getInitialLang();
    this.assistantStateKey = null;
    this.sampleCoords = { risk: null, amber: null, oob: null };
  }

  setAssistantState(key) {
    this.assistantStateKey = key;
    if (typeof document !== "undefined") {
      const el = document.querySelector("#assistant-status");
      if (el && key) el.textContent = t(this.lang, key);
    }
  }

  setLang(code) {
    if (!SUPPORTED_LANGS.includes(code)) return;
    this.lang = code;
    try {
      sessionStorage.setItem("plotline_lang_v1", code);
    } catch {
      // Ignore storage write restrictions.
    }
    this.renderPage();
  }

  async init() {
    await Promise.all([this.loadCoverage(), this.loadBasemapAssets()]);
    this.computeSampleCoords();
    this.prefillDefaultSample();
    this.renderPage();
    this.bindEvents();
  }

  async loadCoverage() {
    try {
      const indexUrl = new URL("./evidence/index.json", import.meta.url).href;
      this.index = await loadIndex(indexUrl);
      this.coverage = {
        ...COVERAGE_FALLBACK,
        ...this.index,
        status: "live_raster",
      };
    } catch (error) {
      console.error("Failed to load evidence raster", error);
    }
    return this.coverage;
  }

  async loadBasemapAssets() {
    try {
      const metaUrl = new URL("./evidence/basemap-meta.json", import.meta.url).href;
      const metaResp = await fetch(metaUrl, { cache: "no-store" });
      if (metaResp.ok) {
        this.basemapMeta = await metaResp.json();
      }
      const imgUrl = new URL("./evidence/basemap.webp", import.meta.url).href;
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = imgUrl;
      });
      this.basemapImage = img;
    } catch {
      this.basemapImage = null;
    }
  }

  computeSampleCoords() {
    if (!this.index?.data || !this.index?.grid) return;
    const { lon0, lat0, step, w, h } = this.index.grid;
    const bytes = this.index.data;
    const padR = Math.min(20, Math.floor(h / 10));
    const padC = Math.min(20, Math.floor(w / 10));

    let risk = null;
    let amber = null;
    for (let r = padR; r < h - padR && (!risk || !amber); r += 2) {
      for (let c = padC; c < w - padC && (!risk || !amber); c += 2) {
        const b = bytes[r * w + c];
        const isForest = (b & 0x80) !== 0;
        const lossCode = b & 0x1F;
        if (!risk && isForest && lossCode >= 21) {
          const lat = Number((lat0 - (r + 0.5) * step).toFixed(6));
          const lon = Number((lon0 + (c + 0.5) * step).toFixed(6));
          const check = checkPlots(this.index, [{ ref: "S-RISK", kind: "point", area_ha: 2.2, lat, lon }])[0];
          if (check.verdict === "deforestation_risk") {
            risk = { lat, lon, area_ha: 2.2 };
          }
        }
        if (!amber && !isForest && lossCode >= 21) {
          const lat = Number((lat0 - (r + 0.5) * step).toFixed(6));
          const lon = Number((lon0 + (c + 0.5) * step).toFixed(6));
          const check = checkPlots(this.index, [{ ref: "S-AGRO", kind: "point", area_ha: 2.2, lat, lon }])[0];
          if (check.verdict === "loss_not_forest_2020") {
            amber = { lat, lon, area_ha: 2.2 };
          }
        }
      }
    }
    this.sampleCoords = {
      risk,
      amber,
      oob: {
        lat: Number((this.index.bbox[1] - 0.5).toFixed(6)),
        lon: Number((this.index.bbox[0] - 0.5).toFixed(6)),
        area_ha: 1.5,
      },
    };
  }

  prefillDefaultSample() {
    if (typeof document === "undefined") return;
    const sample = this.sampleCoords.risk || this.sampleCoords.amber || {
      lat: Number((((this.coverage.bbox[1] || 0) + (this.coverage.bbox[3] || 0)) / 2).toFixed(6)),
      lon: Number((((this.coverage.bbox[0] || 0) + (this.coverage.bbox[2] || 0)) / 2).toFixed(6)),
      area_ha: 2.2,
    };
    const latInput = document.querySelector("#probe-lat");
    const lonInput = document.querySelector("#probe-lon");
    const haInput = document.querySelector("#probe-ha");
    if (latInput) latInput.value = String(sample.lat);
    if (lonInput) lonInput.value = String(sample.lon);
    if (haInput) haInput.value = String(sample.area_ha);
  }

  getCoverage() {
    return {
      aoi_id: this.coverage.aoi_id,
      region: this.coverage.region,
      status: this.coverage.status,
      cutoff_date: this.coverage.cutoff_date,
      rule_basis: this.coverage.rule_basis,
      bbox: this.coverage.bbox,
      grid: this.coverage.grid,
      stats: this.coverage.stats,
      sources: this.coverage.sources,
      sha256: this.coverage.sha256,
      disclaimer: this.coverage.disclaimer,
    };
  }

  explainVerdict(args = {}) {
    const code = typeof args.code === "string" ? args.code.trim() : "";
    if (code && Object.hasOwn(VERDICT_CATALOG, code)) {
      return {
        ok: true,
        verdict: VERDICT_CATALOG[code],
        aoi_id: this.coverage.aoi_id,
        evidence_sha256: this.coverage.sha256,
      };
    }
    return {
      ok: true,
      verdicts: Object.values(VERDICT_CATALOG),
      aoi_id: this.coverage.aoi_id,
      evidence_sha256: this.coverage.sha256,
    };
  }

  runProbe(lat, lon, areaHa) {
    if (!this.index) return null;
    const result = checkPlots(this.index, [
      { ref: "PROBE", kind: "point", area_ha: areaHa, lat, lon },
    ], { cutoffYear: 2020, minPixels: 2 })[0];
    this.pin = { lat, lon, verdict: result.verdict };
    this.renderCanvas();

    const box = document.querySelector("#probe-result");
    const badge = document.querySelector("#probe-verdict-badge");
    const pixels = document.querySelector("#probe-pixels");
    const pre = document.querySelector("#probe-json");
    if (box && badge && pixels && pre) {
      box.hidden = false;
      const cls = result.verdict === "deforestation_risk"
        ? "risk"
        : (result.verdict === "loss_not_forest_2020" ? "amber" : (result.verdict === "clear" ? "clear" : "oob"));
      badge.className = `verdict-pill ${cls}`;
      badge.textContent = result.verdict;
      pixels.textContent = `pixels: total=${result.pixels.total}, forest2020=${result.pixels.forest2020}, lossAfter2020=${result.pixels.lossAfterCutoff}, overlap=${result.pixels.both}`;
      pre.textContent = JSON.stringify(result, null, 2);
    }
    return result;
  }

  renderCanvas() {
    if (typeof document === "undefined" || !this.index?.grid || !this.index?.data) return;
    const canvas = document.querySelector("#evidence-canvas");
    if (!canvas) return;
    const { w, h, lon0, lat0, step } = this.index.grid;
    const scale = 2;
    const cw = w * scale;
    const ch = h * scale;
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const ctx = canvas.getContext("2d");
    const showBasemap = document.querySelector("#layer-basemap")?.checked ?? true;
    const showForest = document.querySelector("#layer-forest")?.checked ?? true;
    const showAmber = document.querySelector("#layer-amber")?.checked ?? true;
    const showRisk = document.querySelector("#layer-risk")?.checked ?? true;

    ctx.clearRect(0, 0, cw, ch);
    if (showBasemap && this.basemapImage) {
      ctx.drawImage(this.basemapImage, 0, 0, cw, ch);
    } else {
      ctx.fillStyle = "#202721";
      ctx.fillRect(0, 0, cw, ch);
    }

    const overlayCanvas = document.createElement("canvas");
    overlayCanvas.width = w;
    overlayCanvas.height = h;
    const octx = overlayCanvas.getContext("2d");
    const imgData = octx.createImageData(w, h);
    const buf = imgData.data;
    const bytes = this.index.data;

    for (let i = 0; i < w * h; i += 1) {
      const b = bytes[i];
      const isForest = (b & 0x80) !== 0;
      const lossCode = b & 0x1F;
      const p = i * 4;
      if (isForest && lossCode >= 21 && showRisk) {
        buf[p] = 217;
        buf[p + 1] = 45;
        buf[p + 2] = 32;
        buf[p + 3] = 235;
      } else if (!isForest && lossCode >= 21 && showAmber) {
        buf[p] = 217;
        buf[p + 1] = 119;
        buf[p + 2] = 6;
        buf[p + 3] = 205;
      } else if (isForest && lossCode < 21 && showForest) {
        buf[p] = 26;
        buf[p + 1] = 122;
        buf[p + 2] = 82;
        buf[p + 3] = 105;
      }
    }
    octx.putImageData(imgData, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(overlayCanvas, 0, 0, cw, ch);

    if (this.pin) {
      const px = ((this.pin.lon - lon0) / (w * step)) * cw;
      const py = ((lat0 - this.pin.lat) / (h * step)) * ch;
      if (px >= -20 && px <= cw + 20 && py >= -20 && py <= ch + 20) {
        ctx.save();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(px, py, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = this.pin.verdict === "deforestation_risk" ? "#d92d20" : "#184a37";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(px, py, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  applyLanguageChrome() {
    const L = this.lang;
    document.documentElement.lang = L;
    document.querySelectorAll("#lang-switcher .lang-btn").forEach((btn) => {
      const on = btn.dataset.lang === L;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    const setNav = (selector, base) => {
      const el = document.querySelector(selector);
      if (el) el.href = withLangUrl(base, L);
    };
    setNav("#nav-workbench", "https://plotline-eudr.pages.dev/");
    setNav("#nav-evidence", `${window.location.origin}/`);
    setNav("#nav-buyer", "https://plotline-eudr-buyer.pages.dev/");

    const setText = (selector, key, vars) => {
      const el = document.querySelector(selector);
      if (el) el.textContent = t(L, key, vars);
    };
    setText("#nav-workbench", "nav_workbench");
    setText("#nav-evidence", "nav_evidence");
    setText("#nav-buyer", "nav_buyer");
    setText("#assistant-heading", "assistant_heading");
    setText("#assistant-desc", "assistant_desc");
    if (this.assistantStateKey) setText("#assistant-status", this.assistantStateKey);
    setText("#hero-sub", "hero_sub", { region: this.coverage.region });
    setText("#lbl-m-total", "m_total");
    setText("#lbl-m-forest", "m_forest");
    setText("#lbl-m-risk", "m_risk");
    setText("#lbl-m-amber", "m_amber");
    setText("#viewer-heading", "viewer_heading");
    setText("#hover-readout", "hover_hint");
    setText("#legend-heading", "legend_title");
    setText("#pixel-box-title", "pixel_box_title");
    setText("#scale-note", "scale_note");
    setText("#leg-ev-forest", "layer_forest");
    setText("#leg-ev-amber", "layer_amber");
    setText("#leg-ev-risk", "layer_risk");
    setText("#lbl-layer-basemap", "layer_basemap");
    setText("#lbl-layer-forest", "layer_forest");
    setText("#lbl-layer-amber", "layer_amber");
    setText("#lbl-layer-risk", "layer_risk");
    setText("#probe-heading", "probe_heading");
    setText("#probe-tag", "probe_tag");
    setText("#probe-sub", "probe_sub");
    setText("#preset-risk .btn-label", "preset_risk");
    setText("#preset-amber .btn-label", "preset_amber");
    setText("#preset-oob .btn-label", "preset_oob");
    setText("#lbl-lat", "lbl_lat");
    setText("#lbl-lon", "lbl_lon");
    setText("#lbl-ha", "lbl_ha");
    setText("#probe-submit .btn-label", "btn_probe");
    setText("#coverage-heading", "cov_heading");
    setText("#lbl-aoi-id", "lbl_aoi_id");
    setText("#lbl-region", "lbl_region");
    setText("#lbl-bbox", "lbl_bbox");
    setText("#lbl-cutoff", "lbl_cutoff");
    setText("#lbl-sources", "lbl_sources");
    setText("#lbl-sha", "lbl_sha");
    setText("#deploy-heading", "deploy_heading");
    setText("#deploy-sub", "deploy_sub");
  }

  renderPage() {
    if (typeof document === "undefined") return;
    const L = this.lang;
    this.applyLanguageChrome();
    const cov = this.coverage;
    const badge = document.querySelector("#cov-badge");
    if (badge) {
      badge.textContent = cov.status === "live_raster"
        ? t(L, "badge_live", { w: cov.grid?.w, h: cov.grid?.h })
        : t(L, "badge_loading");
    }

    const stats = cov.stats || {};
    const fmtInt = new Intl.NumberFormat(localeFor(L));
    const fmtHa = new Intl.NumberFormat(localeFor(L), { maximumFractionDigits: 0 });
    const fmtStat = (n) => {
      const num = Number(n);
      if (!Number.isFinite(num)) return "-";
      const ha = num * 0.077;
      return t(L, "px_ha_stat", { px: fmtInt.format(num), ha: fmtHa.format(ha) });
    };
    document.querySelector("#m-total").textContent = Number.isFinite(Number(stats.total_pixels)) ? fmtInt.format(Number(stats.total_pixels)) : "-";
    document.querySelector("#m-forest").textContent = fmtStat(stats.forest2020_pixels);
    document.querySelector("#m-risk").textContent = fmtStat(stats.deforestation_risk_pixels);
    document.querySelector("#m-amber").textContent = fmtStat(stats.non_forest_post2020_loss_pixels);

    document.querySelector("#cov-id").textContent = cov.aoi_id;
    document.querySelector("#cov-region").textContent = cov.region;
    document.querySelector("#cov-bbox").textContent = Array.isArray(cov.bbox) ? cov.bbox.join(", ") : "-";
    document.querySelector("#cov-hash").textContent = cov.sha256;
    document.querySelector("#cov-sources").textContent = (cov.sources || [])
      .map((s) => `${s.id} (${s.resolution_m}m, ${s.license})`)
      .join(" | ");

    const attrEl = document.querySelector("#basemap-attribution");
    if (attrEl && this.basemapMeta?.attribution) {
      attrEl.textContent = `${this.basemapMeta.attribution} | ${t(L, "basemap_attr_suffix")}`;
    }

    const listEl = document.querySelector("#verdict-list");
    if (listEl) {
      listEl.replaceChildren(...Object.values(VERDICT_CATALOG).map((item) => {
        const li = document.createElement("li");
        const strong = document.createElement("strong");
        strong.textContent = `${item.code}: `;
        const lbl = t(L, `v_${item.code}_label`);
        const sum = t(L, `v_${item.code}_sum`);
        li.append(strong, `${lbl} ${sum}`);
        return li;
      }));
    }

    const basemapCheckbox = document.querySelector("#layer-basemap");
    if (basemapCheckbox && !this.basemapImage) {
      basemapCheckbox.checked = false;
      basemapCheckbox.disabled = true;
    }

    this.renderCanvas();
  }

  bindEvents() {
    if (typeof document === "undefined") return;
    document.querySelectorAll("#lang-switcher .lang-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.lang) this.setLang(btn.dataset.lang);
      });
    });
    for (const id of ["#layer-basemap", "#layer-forest", "#layer-amber", "#layer-risk"]) {
      document.querySelector(id)?.addEventListener("change", () => this.renderCanvas());
    }

    const canvas = document.querySelector("#evidence-canvas");
    const readout = document.querySelector("#hover-readout");
    if (canvas && readout) {
      canvas.addEventListener("mousemove", (ev) => {
        if (!this.index?.grid || !this.index?.data) return;
        const rect = canvas.getBoundingClientRect();
        const fx = (ev.clientX - rect.left) / rect.width;
        const fy = (ev.clientY - rect.top) / rect.height;
        const { w, h, lon0, lat0, step } = this.index.grid;
        const col = Math.max(0, Math.min(w - 1, Math.floor(fx * w)));
        const row = Math.max(0, Math.min(h - 1, Math.floor(fy * h)));
        const lat = (lat0 - (row + 0.5) * step).toFixed(5);
        const lon = (lon0 + (col + 0.5) * step).toFixed(5);
        const b = this.index.data[row * w + col];
        const isForest = (b & 0x80) !== 0;
        const lossCode = b & 0x1F;
        const L = this.lang || "en";
        const lossStr = lossCode > 0 ? t(L, "loss_year_fmt", { year: 2000 + lossCode }) : t(L, "loss_none");
        const verdictKey = isForest && lossCode >= 21
          ? "verdict_risk_short"
          : (!isForest && lossCode >= 21 ? "verdict_amber_short" : "verdict_clear_short");
        readout.textContent = t(L, "hover_readout_fmt", {
          lat,
          lon,
          forest: t(L, isForest ? "forest_yes" : "forest_no"),
          loss: lossStr,
          verdict: t(L, verdictKey),
        });
      });
      canvas.addEventListener("click", (ev) => {
        if (!this.index?.grid) return;
        const rect = canvas.getBoundingClientRect();
        const fx = (ev.clientX - rect.left) / rect.width;
        const fy = (ev.clientY - rect.top) / rect.height;
        const { w, h, lon0, lat0, step } = this.index.grid;
        const lat = Number((lat0 - fy * h * step).toFixed(6));
        const lon = Number((lon0 + fx * w * step).toFixed(6));
        document.querySelector("#probe-lat").value = String(lat);
        document.querySelector("#probe-lon").value = String(lon);
        const ha = Number(document.querySelector("#probe-ha")?.value || 2.2);
        this.runProbe(lat, lon, ha);
      });
    }

    const applyPreset = (key) => {
      const sample = this.sampleCoords[key];
      if (!sample) return;
      document.querySelector("#probe-lat").value = String(sample.lat);
      document.querySelector("#probe-lon").value = String(sample.lon);
      document.querySelector("#probe-ha").value = String(sample.area_ha);
      this.runProbe(sample.lat, sample.lon, sample.area_ha);
    };
    document.querySelector("#preset-risk")?.addEventListener("click", () => applyPreset("risk"));
    document.querySelector("#preset-amber")?.addEventListener("click", () => applyPreset("amber"));
    document.querySelector("#preset-oob")?.addEventListener("click", () => applyPreset("oob"));

    document.querySelector("#probe-form")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const lat = Number(document.querySelector("#probe-lat").value);
      const lon = Number(document.querySelector("#probe-lon").value);
      const ha = Number(document.querySelector("#probe-ha").value);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(ha)) {
        this.runProbe(lat, lon, ha);
      }
    });
  }
}

export const App = {
  page: new EvidenceEngine(),
};

if (typeof window !== "undefined") {
  void App.page.init();
}

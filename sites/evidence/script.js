export const VERDICT_CATALOG = {
  clear: {
    code: "clear",
    label: "No post-2020 deforestation signal in baseline layers",
    summary: "Plot pixels inside the AOI show no tree-cover loss after 2020 overlapping JRC 2020 forest cover. Risk screening only, not a legal determination.",
    implies_art13_break: false,
  },
  loss_not_forest_2020: {
    code: "loss_not_forest_2020",
    label: "Tree-cover loss on non-forest 2020 land (likely agroforestry or replanting)",
    summary: "Hansen GFC detected tree-cover loss after 2020, but JRC GFC2020 indicates the plot was not forest on 31 December 2020. Common false positive from coffee shade-tree pruning or replanting.",
    implies_art13_break: false,
  },
  deforestation_risk: {
    code: "deforestation_risk",
    label: "Post-2020 loss overlapping 2020 forest cover",
    summary: "Hansen GFC detected post-2020 tree-cover loss intersecting pixels classified as forest in JRC GFC2020. For EU buyers, this risk signal can remove Article 13 simplified due diligence eligibility and require full Article 10-11 checks or exclusion from the lot.",
    implies_art13_break: true,
  },
  no_coverage: {
    code: "no_coverage",
    label: "Outside published AOI raster bounds",
    summary: "The submitted geometry falls outside the bounding box of the hosted satellite evidence raster and cannot be screened by this peer.",
    implies_art13_break: false,
  },
};

export const COVERAGE_FALLBACK = {
  aoi_id: "vn-dak-lak-buon-ma-thuot-01",
  region: "Dak Lak Province, Vietnam (Buon Ma Thuot area)",
  status: "skeleton_ready",
  cutoff_date: "2020-12-31",
  rule_basis: "Regulation (EU) 2023/1115 as amended by Regulation (EU) 2025/2650",
  bbox: [108.00, 12.60, 108.09, 12.69],
  sha256: "pending-raster-build",
  sources: [
    { id: "JRC_GFC2020_V4", resolution_m: 10, license: "European Commission open data" },
    { id: "Hansen_GFC_2025_v1.13", resolution_m: 30, license: "CC BY 4.0" },
  ],
  disclaimer: "Deterministic screening against public global forest layers. Not a legal determination.",
};

class EvidenceEngine {
  constructor() {
    this.coverage = COVERAGE_FALLBACK;
  }

  async loadCoverage() {
    try {
      const resp = await fetch(new URL("./evidence/index.json", import.meta.url).href, { cache: "no-store" });
      if (resp.ok) {
        const data = await resp.json();
        this.coverage = {
          ...COVERAGE_FALLBACK,
          ...data,
          status: "live_raster",
        };
      }
    } catch {
      // Keep fallback metadata before G3 raster assets exist.
    }
    return this.coverage;
  }

  getCoverage() {
    return structuredClone(this.coverage);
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

  renderPage() {
    if (typeof document === "undefined") return;
    const statusEl = document.querySelector("#cov-status");
    const hashEl = document.querySelector("#cov-hash");
    const listEl = document.querySelector("#verdict-list");
    if (statusEl) {
      statusEl.textContent = this.coverage.status === "live_raster"
        ? `Live AOI raster active (${this.coverage.bbox.join(", ")})`
        : "Walking skeleton ready (awaiting Dak Lak raster build)";
    }
    if (hashEl) {
      hashEl.textContent = this.coverage.sha256;
    }
    if (listEl) {
      listEl.replaceChildren(...Object.values(VERDICT_CATALOG).map((item) => {
        const li = document.createElement("li");
        const strong = document.createElement("strong");
        strong.textContent = `${item.code}: `;
        li.append(strong, `${item.label}. ${item.summary}`);
        return li;
      }));
    }
  }
}

export const App = {
  page: new EvidenceEngine(),
};

if (typeof window !== "undefined") {
  await App.page.loadCoverage();
  App.page.renderPage();
}

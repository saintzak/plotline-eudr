export const STORAGE_KEY = "plotline_buyer_dossiers_v1";

export const DEFAULT_REQUIREMENTS = {
  operator_name: "Hanseatic Roasters GmbH (Sample EU Operator)",
  city: "Hamburg, Germany",
  operator_tier: "Medium / Large EU Operator",
  application_date: "2026-12-30",
  commodity: "Coffee (Robusta green beans)",
  hs_code: "0901",
  regulation: "Regulation (EU) 2023/1115 as amended by Regulation (EU) 2025/2650",
  deforestation_cutoff_date: "2020-12-31",
  origin_country_note: "Viet Nam benchmarked low-risk under Commission Implementing Regulation (EU) 2025/1093 (22 May 2025). Under Regulation (EU) 2023/1115 Article 13, simplified due diligence still requires full Article 9 geolocation data and ceases to apply if any information points to non-compliance risk.",
  geolocation_rules: {
    point_max_area_ha: 4,
    min_decimal_places: 6,
    polygon_above_ha: 4,
  },
  disclosed_fields: [
    "lot_id",
    "commodity",
    "hs_code",
    "harvest_window",
    "total_net_kg",
    "plots_article9_geolocation",
    "evidence_sha256",
  ],
  withheld_private_fields: [
    "farmer_roster",
    "farmer_names",
    "national_ids_and_phones",
    "farmgate_prices_vnd",
    "cooperative_margin_notes",
  ],
};

export class BuyerStore {
  constructor() {
    this.requirements = DEFAULT_REQUIREMENTS;
  }

  async init() {
    if (typeof document !== "undefined") {
      document.querySelector("#clear-dossiers")?.addEventListener("click", () => this.clearDossiers());
      window.addEventListener("storage", (ev) => {
        if (ev.key === STORAGE_KEY) this.renderPage();
      });
    }
    await this.loadRequirements();
    this.renderPage();
  }

  async loadRequirements() {
    try {
      const resp = await fetch(new URL("./requirements.json", import.meta.url).href, { cache: "no-store" });
      if (resp.ok) {
        this.requirements = await resp.json();
      }
    } catch {
      // Retain static defaults if fetch is unavailable.
    }
    return this.requirements;
  }

  getRequirements() {
    return structuredClone(this.requirements);
  }

  listDossiers() {
    if (typeof localStorage === "undefined") return [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  saveDossier(record) {
    if (typeof localStorage === "undefined") return;
    const current = this.listDossiers();
    current.unshift(record);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current.slice(0, 25)));
  }

  clearDossiers() {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(STORAGE_KEY);
    }
    this.renderPage();
  }

  renderPage() {
    if (typeof document === "undefined") return;
    const req = this.requirements;
    const regEl = document.querySelector("#req-reg");
    const originEl = document.querySelector("#req-origin");
    const discList = document.querySelector("#contract-disclosed");
    const withList = document.querySelector("#contract-withheld");

    if (regEl) regEl.textContent = req.regulation;
    if (originEl) originEl.textContent = req.origin_country_note;
    if (discList) {
      discList.replaceChildren(...req.disclosed_fields.map((field) => {
        const li = document.createElement("li");
        li.textContent = field;
        return li;
      }));
    }
    if (withList) {
      withList.replaceChildren(...req.withheld_private_fields.map((field) => {
        const li = document.createElement("li");
        li.textContent = field;
        return li;
      }));
    }

    const listEl = document.querySelector("#dossier-list");
    if (!listEl) return;
    const items = this.listDossiers();
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "muted-note";
      empty.textContent = "No dossiers recorded yet in this browser. Confirm a lot transfer from the Plotline workbench to verify minimal Article 9 intake here.";
      listEl.replaceChildren(empty);
      return;
    }

    listEl.replaceChildren(...items.map((item) => {
      const card = document.createElement("article");
      card.className = "dossier-card";

      const head = document.createElement("div");
      head.className = "dossier-card-head";
      const h3 = document.createElement("h3");
      h3.className = "mono";
      h3.textContent = `Receipt ${item.receipt_id} | Lot ${item.lot_id}`;
      const stamp = document.createElement("span");
      stamp.className = "scope-tag mono";
      stamp.textContent = item.received_at;
      head.append(h3, stamp);

      const meta = document.createElement("p");
      meta.textContent = `From: ${item.caller_origin} | Weight: ${item.total_net_kg} kg | Plots: ${item.plot_count}`;
      const sha = document.createElement("p");
      sha.className = "mono";
      sha.textContent = `Evidence SHA-256: ${item.evidence_sha256}`;
      const disc = document.createElement("p");
      disc.textContent = `Disclosed Article 9 fields: ${item.disclosed_fields.join(", ")}`;
      const withh = document.createElement("p");
      withh.textContent = `Withheld by sender (never received): ${item.withheld_fields.join(", ")}`;

      const proofs = document.createElement("div");
      proofs.className = "proof-row";
      for (const label of ["0 farmer PII keys", "0 VND pricing keys", "0 deforestation_risk plots"]) {
        const chip = document.createElement("span");
        chip.className = "proof-chip";
        chip.textContent = label;
        proofs.append(chip);
      }

      card.append(head, meta, sha, disc, withh, proofs);
      return card;
    }));
  }
}

export const App = {
  page: new BuyerStore(),
};

if (typeof window !== "undefined") {
  void App.page.init();
}

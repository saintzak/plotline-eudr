export const STORAGE_KEY = "plotline_buyer_dossiers_v1";

export const DEFAULT_REQUIREMENTS = {
  operator_name: "Hanseatic Roasters GmbH (Synthetic EU Operator)",
  city: "Hamburg, Germany",
  operator_tier: "Medium / Large EU Operator",
  application_date: "2026-12-30",
  commodity: "Coffee (Robusta green beans)",
  hs_code: "0901",
  regulation: "Regulation (EU) 2023/1115 as amended by Regulation (EU) 2025/2650",
  deforestation_cutoff_date: "2020-12-31",
  origin_country_note: "Vietnam benchmarked low-risk under Implementing Regulation (EU) 2025/1093 (verify EUR-Lex annex); Article 13 simplified due diligence applies only when no risk signal points to non-compliance.",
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

  async loadRequirements() {
    try {
      const resp = await fetch(new URL("./requirements.json", import.meta.url).href, { cache: "no-store" });
      if (resp.ok) {
        this.requirements = await resp.json();
      }
    } catch {
      // Keep embedded defaults if fetch is unavailable.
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
    const discEl = document.querySelector("#req-disclosed");
    const withEl = document.querySelector("#req-withheld");
    if (regEl) regEl.textContent = req.regulation;
    if (discEl) discEl.textContent = req.disclosed_fields.join(", ");
    if (withEl) withEl.textContent = req.withheld_private_fields.join(", ");

    const listEl = document.querySelector("#dossier-list");
    if (!listEl) return;
    const items = this.listDossiers();
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "muted-note";
      empty.textContent = "No dossiers recorded yet in this browser. Confirm a lot transfer from the cooperative workbench to inspect minimal disclosure here.";
      listEl.replaceChildren(empty);
      return;
    }

    listEl.replaceChildren(...items.map((item) => {
      const card = document.createElement("article");
      card.className = "dossier-card";
      const h3 = document.createElement("h3");
      h3.textContent = `Receipt ${item.receipt_id} - Lot ${item.lot_id}`;
      const meta = document.createElement("p");
      meta.textContent = `Received: ${item.received_at} | From: ${item.caller_origin} | Weight: ${item.total_net_kg} kg | Plots: ${item.plot_count}`;
      const sha = document.createElement("p");
      sha.textContent = `Evidence SHA-256: ${item.evidence_sha256}`;
      const disc = document.createElement("p");
      disc.textContent = `Disclosed Article 9 fields: ${item.disclosed_fields.join(", ")}`;
      const withh = document.createElement("p");
      withh.textContent = `Withheld by sender (never received): ${item.withheld_fields.join(", ")}`;
      card.append(h3, meta, sha, disc, withh);
      return card;
    }));
  }
}

export const App = {
  page: new BuyerStore(),
};

if (typeof window !== "undefined") {
  await App.page.loadRequirements();
  App.page.renderPage();
  document.querySelector("#clear-dossiers")?.addEventListener("click", () => App.page.clearDossiers());
  window.addEventListener("storage", (ev) => {
    if (ev.key === STORAGE_KEY) App.page.renderPage();
  });
}

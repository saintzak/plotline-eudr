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

export const STORAGE_KEY = "plotline_buyer_dossiers_v1";

export const DEFAULT_REQUIREMENTS = {
  operator_name: "Hanseatic Roasters GmbH (Sample EU Operator)",
  city: "Hamburg, Germany",
  operator_tier: "EU Coffee Importer / Operator",
  application_date: "2026-12-30",
  commodity: "Coffee (Robusta green beans)",
  hs_code: "0901",
  regulation: "Regulation (EU) 2023/1115 as amended by Regulation (EU) 2025/2650",
  deforestation_cutoff_date: "2020-12-31",
  origin_country_note: "Viet Nam is listed as low-risk under Commission Implementing Regulation (EU) 2025/1093 (22 May 2025). Under Regulation (EU) 2023/1115 Article 13, simplified due diligence still requires full Article 9 geolocation data and may no longer apply if credible information points to non-compliance risk; full Article 10-11 assessment is then required.",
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
    "national_ids_and_phones",
    "farmgate_prices_vnd",
    "internal_notes",
  ],
};

export class BuyerStore {
  constructor() {
    this.requirements = DEFAULT_REQUIREMENTS;
    this.lang = getInitialLang();
    this.assistantStateKey = null;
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
    if (typeof document !== "undefined") {
      document.querySelectorAll("#lang-switcher .lang-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (btn.dataset.lang) this.setLang(btn.dataset.lang);
        });
      });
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

  applyLanguageChrome() {
    const L = this.lang;
    document.documentElement.lang = L;
    document.title = t(L, "page_title");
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
    setNav("#nav-evidence", "https://plotline-eudr-evidence.pages.dev/");
    setNav("#nav-buyer", "https://plotline-eudr-buyer.pages.dev/");

    const setText = (selector, key) => {
      const el = document.querySelector(selector);
      if (el) el.textContent = t(L, key);
    };
    setText("#nav-workbench", "nav_workbench");
    setText("#nav-evidence", "nav_evidence");
    setText("#nav-buyer", "nav_buyer");
    setText("#assistant-heading", "assistant_heading");
    setText("#assistant-tag", "assistant_tag");
    setText("#assistant-desc", "assistant_desc");
    if (this.assistantStateKey) setText("#assistant-status", this.assistantStateKey);
    setText("#hero-title", "hero_title");
    setText("#hero-meta", "hero_meta");
    setText("#hero-pill", "hero_pill");
    setText("#hero-sub", "hero_sub");
    setText("#contract-heading", "contract_heading");
    setText("#contract-sub", "contract_sub");
    setText("#allowed-head", "allowed_head");
    setText("#blocked-head", "blocked_head");
    setText("#req-heading", "req_heading");
    setText("#lbl-reg", "lbl_reg");
    setText("#lbl-date", "lbl_date");
    setText("#lbl-cutoff", "lbl_cutoff");
    setText("#lbl-origin", "lbl_origin");
    setText("#lbl-geo", "lbl_geo");
    setText("#req-geo", "geo_val");
    setText("#ledger-heading", "ledger_heading");
    setText("#clear-dossiers", "btn_clear");
    setText("#ledger-note", "ledger_note");
  }

  renderPage() {
    if (typeof document === "undefined") return;
    const L = this.lang;
    this.applyLanguageChrome();
    const req = this.requirements;
    const regEl = document.querySelector("#req-reg");
    const originEl = document.querySelector("#req-origin");
    const discList = document.querySelector("#contract-disclosed");
    const withList = document.querySelector("#contract-withheld");

    if (regEl) regEl.textContent = t(L, "req_reg_val");
    if (originEl) originEl.textContent = t(L, "req_origin_val");
    if (discList) {
      discList.replaceChildren(...req.disclosed_fields.map((field) => {
        const li = document.createElement("li");
        const label = t(L, `field_${field}`);
        if (label !== `field_${field}`) {
          const code = document.createElement("code");
          code.className = "mono key-cap";
          code.textContent = field;
          li.append(document.createTextNode(`${label} `), code);
        } else {
          li.textContent = field;
        }
        return li;
      }));
    }
    if (withList) {
      withList.replaceChildren(...req.withheld_private_fields.map((field) => {
        const li = document.createElement("li");
        const label = t(L, `field_${field}`);
        if (label !== `field_${field}`) {
          const code = document.createElement("code");
          code.className = "mono key-cap";
          code.textContent = field;
          li.append(document.createTextNode(`${label} `), code);
        } else {
          li.textContent = field;
        }
        return li;
      }));
    }

    const ledgerPanel = document.querySelector("#buyer-ledger-panel");
    const listEl = document.querySelector("#dossier-list");
    if (!listEl) return;
    const items = this.listDossiers();
    if (ledgerPanel) {
      ledgerPanel.classList.toggle("has-dossiers", items.length > 0);
    }
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "muted-note";
      empty.textContent = t(L, "ledger_empty");
      listEl.replaceChildren(empty);
      return;
    }

    const shieldIcon = () => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "ui-icon");
      svg.setAttribute("width", "12");
      svg.setAttribute("height", "12");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "1.75");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("aria-hidden", "true");
      const p1 = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p1.setAttribute("d", "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10");
      const p2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p2.setAttribute("d", "m9 12 2 2 4-4");
      svg.append(p1, p2);
      return svg;
    };

    listEl.replaceChildren(...items.map((item) => {
      const card = document.createElement("article");
      card.className = "dossier-card";

      const head = document.createElement("div");
      head.className = "dossier-card-head";
      const h3 = document.createElement("h3");
      h3.className = "mono";
      h3.textContent = t(L, "card_receipt_lot", { receipt: item.receipt_id, lot: item.lot_id });
      const stamp = document.createElement("span");
      stamp.className = "scope-tag mono";
      stamp.textContent = item.received_at;
      head.append(h3, stamp);

      const fmt = new Intl.NumberFormat(localeFor(L));
      const meta = document.createElement("p");
      meta.textContent = t(L, "card_meta_row", {
        origin: item.caller_origin,
        kg: fmt.format(item.total_net_kg),
        plots: fmt.format(item.plot_count),
      });
      const sha = document.createElement("p");
      sha.className = "mono";
      sha.textContent = t(L, "card_sha_row", { sha: item.evidence_sha256 });
      const disc = document.createElement("p");
      disc.textContent = t(L, "card_disclosed_row", { fields: item.disclosed_fields.join(", ") });
      const withh = document.createElement("p");
      withh.textContent = t(L, "card_withheld_row", { fields: item.withheld_fields.join(", ") });

      const proofs = document.createElement("div");
      proofs.className = "proof-row";
      for (const label of [t(L, "chip_pii"), t(L, "chip_price"), t(L, "chip_risk")]) {
        const chip = document.createElement("span");
        chip.className = "proof-chip";
        chip.append(shieldIcon(), label);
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

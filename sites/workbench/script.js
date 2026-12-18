import { ActionBridgeClient, setActionWindowPrompt } from "./runtime/action-transport.js";

export const EVIDENCE_ORIGIN = "https://plotline-eudr-evidence.pages.dev";
export const EVIDENCE_BRIDGE_URL = `${EVIDENCE_ORIGIN}/bridge/action-bridge.html`;
export const EVIDENCE_NETWORK_URL = `${EVIDENCE_ORIGIN}/forest_evidence`;

export const BUYER_ORIGIN = "https://plotline-eudr-buyer.pages.dev";
export const BUYER_BRIDGE_URL = `${BUYER_ORIGIN}/bridge/action-bridge.html`;
export const BUYER_NETWORK_URL = `${BUYER_ORIGIN}/buyer_intake`;

const WITHHELD_FIELDS = ["farmer_roster", "farmgate_prices_vnd", "national_ids_and_phones", "internal_notes"];

class WorkbenchPage {
  constructor() {
    this.lot = null;
    this.excludedRefs = new Set();
    this.undoStack = [];
    this.focusedRefs = new Set();
    this.ledger = [];
    this.consentHook = null;
    this.reviewHook = null;
    this.pendingBuyerPopup = null;
    this.lastLiveVerification = null;
  }

  async loadInitialData() {
    try {
      const resp = await fetch(new URL("./data/lot-VN-DL-0412.json", import.meta.url).href, { cache: "no-store" });
      if (resp.ok) {
        this.lot = await resp.json();
      }
    } catch {
      // Fallback for non-browser tests without fetch.
    }
    if (!this.lot) {
      this.lot = {
        lot_id: "VN-DL-0412",
        cooperative: "Ea Tu Robusta Cooperative (Synthetic)",
        province: "Dak Lak Province",
        commune: "Ea Tu Commune, Buon Ma Thuot",
        commodity: "Coffee (Robusta green beans)",
        hs_code: "0901",
        harvest_window: "2026-11 / 2026-12",
        target_min_kg: 18000,
        cached_evidence: {
          aoi_id: "vn-dak-lak-buon-ma-thuot-01",
          peer_origin: EVIDENCE_ORIGIN,
          retrieved_at: "2026-12-18T09:00:00.000Z",
          sha256: "pending-raster-build",
        },
        plots: [
          { ref: "P-009", area_ha: 2.4, geometry_type: "point", lat: 12.6531, lon: 108.0522, kg: 450, verdict: "loss_not_forest_2020", loss_years: [2022], note: "Shade-tree pruning" },
          { ref: "P-017", area_ha: 2.2, geometry_type: "point", lat: 12.6641, lon: 108.0630, kg: 480, verdict: "deforestation_risk", loss_years: [2022], note: "Forest 2020 overlap" },
        ],
      };
    }
    this.render();
    return this.lot;
  }

  setHooks({ onConsent, onReview } = {}) {
    if (typeof onConsent === "function") this.consentHook = onConsent;
    if (typeof onReview === "function") this.reviewHook = onReview;
  }

  setPendingBuyerPopup(popup) {
    this.pendingBuyerPopup = popup;
  }

  consumePendingBuyerPopup() {
    const popup = this.pendingBuyerPopup;
    this.pendingBuyerPopup = null;
    return popup;
  }

  activePlots() {
    return (this.lot?.plots || []).filter((p) => !this.excludedRefs.has(p.ref));
  }

  getLot(args = {}) {
    if (!this.lot) {
      return { ok: false, reason: "Lot data is still loading." };
    }
    const active = this.activePlots();
    const totalNetKg = active.reduce((sum, p) => sum + Number(p.kg || 0), 0);
    const riskPlots = active.filter((p) => p.verdict === "deforestation_risk");
    const amberPlots = active.filter((p) => p.verdict === "loss_not_forest_2020");
    const clearPlots = active.filter((p) => p.verdict === "clear");
    const requestedFilter = typeof args?.filter === "string" ? args.filter : "all";
    let listed = this.lot.plots;
    if (requestedFilter === "flagged") {
      listed = this.lot.plots.filter((p) => p.verdict !== "clear");
    } else if (requestedFilter === "excluded") {
      listed = this.lot.plots.filter((p) => this.excludedRefs.has(p.ref));
    }
    return {
      ok: true,
      lot_id: this.lot.lot_id,
      commodity: this.lot.commodity,
      hs_code: this.lot.hs_code,
      province: this.lot.province,
      commune: this.lot.commune,
      ready_for_export: riskPlots.length === 0 && totalNetKg >= Number(this.lot.target_min_kg || 0),
      status: riskPlots.length > 0 ? "BLOCKED" : "READY",
      total_net_kg: totalNetKg,
      target_min_kg: this.lot.target_min_kg,
      active_plot_count: active.length,
      excluded_refs: [...this.excludedRefs],
      risk_refs: riskPlots.map((p) => p.ref),
      non_forest_loss_refs: amberPlots.map((p) => p.ref),
      clear_count: clearPlots.length,
      evidence_sha256: this.lot.cached_evidence?.sha256 || "pending-raster-build",
      evidence_peer_url: EVIDENCE_ORIGIN,
      buyer_peer_url: BUYER_ORIGIN,
      plots: listed.map((p) => ({
        ref: p.ref,
        kg: p.kg,
        area_ha: p.area_ha,
        verdict: p.verdict,
        excluded: this.excludedRefs.has(p.ref),
      })),
    };
  }

  focusPlots(args = {}) {
    const refs = Array.isArray(args?.refs) ? args.refs.map((r) => String(r)) : [];
    const valid = refs.length
      ? refs.filter((ref) => (this.lot?.plots || []).some((p) => p.ref === ref))
      : (this.lot?.plots || []).filter((p) => p.verdict !== "clear").map((p) => p.ref);
    this.focusedRefs = new Set(valid);
    this.render();
    return {
      ok: true,
      focused_refs: [...this.focusedRefs],
      count: this.focusedRefs.size,
    };
  }

  rebalanceLot(args = {}) {
    if (!this.lot) {
      return { ok: false, reason: "Lot data is still loading." };
    }
    this.undoStack.push(new Set(this.excludedRefs));
    const requested = Array.isArray(args?.exclude_refs) ? args.exclude_refs.map((r) => String(r)) : [];
    const toExclude = requested.length
      ? requested
      : this.activePlots().filter((p) => p.verdict === "deforestation_risk").map((p) => p.ref);

    for (const ref of toExclude) {
      if ((this.lot.plots || []).some((p) => p.ref === ref)) {
        this.excludedRefs.add(ref);
      }
    }
    this.render();
    const after = this.getLot();
    return {
      ok: true,
      action: "rebalanced",
      newly_excluded: toExclude,
      status: after.status,
      total_net_kg: after.total_net_kg,
      active_plot_count: after.active_plot_count,
      risk_refs: after.risk_refs,
    };
  }

  undoRebalance() {
    if (!this.undoStack.length) return { ok: false, reason: "Nothing to undo." };
    this.excludedRefs = this.undoStack.pop();
    this.render();
    return { ok: true, status: this.getLot().status };
  }

  buildMinimalBuyerPayload(args = {}) {
    const active = this.activePlots();
    const totalNetKg = active.reduce((sum, p) => sum + Number(p.kg || 0), 0);
    return {
      lot_id: String(args?.lot_id || this.lot?.lot_id || "VN-DL-0412"),
      commodity: this.lot?.commodity || "Coffee (Robusta green beans)",
      hs_code: this.lot?.hs_code || "0901",
      harvest_window: this.lot?.harvest_window || "2026-11 / 2026-12",
      total_net_kg: totalNetKg,
      evidence_sha256: this.lot?.cached_evidence?.sha256 || "pending-raster-build",
      withheld_fields: WITHHELD_FIELDS,
      plots: active.map((p) => {
        const entry = {
          ref: p.ref,
          area_ha: p.area_ha,
          geometry_type: p.geometry_type || "point",
          lat: p.lat,
          lon: p.lon,
          verdict: p.verdict,
        };
        if (p.ring_json) entry.ring_json = p.ring_json;
        return entry;
      }),
    };
  }

  getDossierDetails(args = {}) {
    const state = this.getLot();
    const details = {
      "Destination": BUYER_ORIGIN,
      "Lot ID": String(args?.lot_id || state.lot_id),
      "Disclosed Payload": `${state.total_net_kg} kg across ${state.active_plot_count} active plots (Article 9 geolocations + evidence SHA-256)`,
      "Withheld Locally": WITHHELD_FIELDS.join(", "),
    };
    if (args?.recipient_note) {
      details["Recipient Note"] = String(args.recipient_note);
    }
    if (!state.ready_for_export) {
      details["Readiness Notice"] = `Lot currently has ${state.risk_refs.length} deforestation_risk plot(s): ${state.risk_refs.join(", ")}. Buyer intake enforces clean lots.`;
    }
    return details;
  }

  async reverifyWithEvidencePeer() {
    if (!this.lot) return { ok: false, reason: "Lot data not loaded." };
    const plotsPayload = (this.lot.plots || []).map((p) => {
      const item = {
        ref: p.ref,
        area_ha: p.area_ha,
        kind: p.geometry_type || "point",
        lat: p.lat,
        lon: p.lon,
      };
      if (p.ring_json) item.ring_json = p.ring_json;
      return item;
    });
    const consentInfo = {
      kind: "action",
      peerLabel: "Plotline Forest Evidence Peer",
      peerOrigin: EVIDENCE_ORIGIN,
      requestText: `Verify ${plotsPayload.length} plot geometries locally via bridge action check_plots (no upload).`,
      est: { totalTokens: 0, costText: "$0.00 (local bridge)" },
    };
    if (typeof this.consentHook === "function") {
      const decision = await this.consentHook(consentInfo);
      if (decision === "decline") {
        return { ok: false, reason: "Visitor declined evidence peer bridge contact." };
      }
    }
    const client = new ActionBridgeClient(EVIDENCE_BRIDGE_URL, "Plotline Forest Evidence Peer");
    try {
      await client.connect(false);
      const response = await client.request("execute", {
        name: "check_plots",
        args: { plots: plotsPayload },
        requestId: crypto.randomUUID(),
        slyData: {},
      });
      if (response?.ok && Array.isArray(response.results)) {
        const byRef = new Map(response.results.map((r) => [r.ref, r]));
        for (const plot of this.lot.plots) {
          const hit = byRef.get(plot.ref);
          if (hit) {
            plot.verdict = hit.verdict;
            plot.loss_years = hit.lossYears || [];
          }
        }
        this.lot.cached_evidence = {
          aoi_id: response.aoi_id,
          peer_origin: EVIDENCE_ORIGIN,
          retrieved_at: new Date().toISOString(),
          sha256: response.evidenceSha256,
        };
        this.lastLiveVerification = {
          at: this.lot.cached_evidence.retrieved_at,
          checkedCount: response.checked_count ?? response.results.length,
          sha256: response.evidenceSha256,
        };
        this.render();
      }
      return response;
    } finally {
      client.dispose();
    }
  }

  async sendDossier(args = {}, context = {}) {
    const preopened = this.consumePendingBuyerPopup();
    if (typeof window === "undefined") {
      return { ok: false, reason: "Dossier handoff requires a browser window." };
    }
    const payload = this.buildMinimalBuyerPayload(args);
    const requestId = context?.requestId || crypto.randomUUID();
    const client = new ActionBridgeClient(BUYER_BRIDGE_URL, "Hanseatic Roasters GmbH");
    if (preopened && !preopened.closed) {
      setActionWindowPrompt(async () => preopened);
    }
    try {
      await client.connect(true, context?.signal);
      let timeoutId = null;
      const outcome = await Promise.race([
        client.request("execute", {
          name: "receive_dossier",
          args: payload,
          requestId,
          slyData: {},
        }),
        new Promise((resolve) => {
          timeoutId = setTimeout(() => {
            resolve({
              ok: false,
              status: "awaiting_buyer_ack",
              reason: "Buyer confirmation window timed out at 60 seconds.",
            });
          }, 60000);
        }),
      ]);
      if (timeoutId !== null) clearTimeout(timeoutId);

      if (outcome?.ok) {
        this.ledger.unshift({
          receipt_id: outcome.receipt_id,
          lot_id: outcome.lot_id,
          destination: BUYER_ORIGIN,
          sent_at: outcome.received_at,
          disclosed_fields: outcome.disclosed_fields,
          withheld_fields: outcome.withheld_fields,
          evidence_sha256: payload.evidence_sha256,
        });
        this.render();
        return {
          status: "sent",
          receipt_id: outcome.receipt_id,
          lot_id: outcome.lot_id,
          disclosed_fields: outcome.disclosed_fields,
          withheld_fields: outcome.withheld_fields,
          sly_data: {
            last_receipt: outcome.receipt_id,
          },
        };
      }
      return {
        ok: false,
        status: outcome?.status || "declined",
        reason: outcome?.reason || "Buyer window declined or did not complete.",
      };
    } finally {
      setActionWindowPrompt(null);
      client.dispose();
    }
  }

  async triggerManualSend() {
    const lotId = this.lot?.lot_id || "VN-DL-0412";
    const items = [{
      action: "send_dossier",
      origin: location.origin,
      effect: "irreversible",
      description: "Send minimal EUDR Article 9 lot dossier to Hanseatic Roasters GmbH.",
      arguments: { lot_id: lotId },
    }];
    const confirmed = typeof this.reviewHook === "function"
      ? await this.reviewHook(items)
      : false;
    if (!confirmed) {
      return { status: "declined", reason: "Visitor declined disclosure." };
    }
    return this.sendDossier({ lot_id: lotId }, {});
  }

  render() {
    if (typeof document === "undefined" || !this.lot) return;
    const summary = this.getLot();
    const metaEl = document.querySelector("#lot-meta");
    if (metaEl) {
      metaEl.textContent = `${this.lot.lot_id} | ${this.lot.cooperative} | ${this.lot.commune}, ${this.lot.province}`;
    }

    const banner = document.querySelector("#lot-status-banner");
    const stateEl = document.querySelector("#banner-state");
    const detailEl = document.querySelector("#banner-detail");
    if (banner && stateEl && detailEl) {
      banner.className = summary.ready_for_export ? "banner banner-ready" : "banner banner-blocked";
      stateEl.textContent = summary.status;
      detailEl.textContent = summary.ready_for_export
        ? `${summary.total_net_kg} kg ready (${summary.active_plot_count} active plots, 0 deforestation risk, ${summary.non_forest_loss_refs.length} non-forest tree-loss notes)`
        : `${summary.total_net_kg} kg (${summary.active_plot_count} plots) blocked by ${summary.risk_refs.length} plot(s): ${summary.risk_refs.join(", ")}`;
    }

    const undoBtn = document.querySelector("#btn-undo");
    if (undoBtn) undoBtn.disabled = this.undoStack.length === 0;

    const stampEl = document.querySelector("#evidence-stamp");
    if (stampEl) {
      if (this.lastLiveVerification) {
        stampEl.dataset.evidenceVerified = "live";
        stampEl.textContent = `Live verified (${this.lastLiveVerification.checkedCount} plots) | SHA-256: ${this.lastLiveVerification.sha256}`;
      } else {
        stampEl.dataset.evidenceVerified = "cached";
        stampEl.textContent = `Local baseline (${this.lot.cached_evidence?.aoi_id || "Dak Lak"}) | SHA-256: ${summary.evidence_sha256}`;
      }
    }

    const grid = document.querySelector("#plot-grid");
    if (grid) {
      grid.replaceChildren(...this.lot.plots.map((plot) => {
        const btn = document.createElement("button");
        btn.type = "button";
        const excluded = this.excludedRefs.has(plot.ref);
        const focused = this.focusedRefs.has(plot.ref);
        const kindClass = plot.verdict === "deforestation_risk"
          ? "risk"
          : (plot.verdict === "loss_not_forest_2020" ? "amber" : "");
        btn.className = `plot-tile ${kindClass}${excluded ? " excluded" : ""}${focused ? " focused" : ""}`;
        btn.setAttribute("aria-label", `${plot.ref}, ${plot.kg} kg, ${plot.verdict}${excluded ? ", excluded" : ""}`);
        const refEl = document.createElement("strong");
        refEl.textContent = plot.ref;
        const kgEl = document.createElement("span");
        kgEl.textContent = `${plot.kg} kg (${plot.area_ha} ha)`;
        const statusText = document.createElement("span");
        statusText.textContent = excluded ? "excluded" : plot.verdict;
        btn.append(refEl, kgEl, statusText);
        btn.addEventListener("click", () => this.focusPlots({ refs: [plot.ref] }));
        return btn;
      }));
    }

    const ledgerEl = document.querySelector("#ledger-list");
    if (ledgerEl) {
      if (!this.ledger.length) {
        const empty = document.createElement("p");
        empty.className = "muted-note";
        empty.textContent = "No disclosures sent yet. Declining or pressing Escape leaves this ledger unchanged.";
        ledgerEl.replaceChildren(empty);
      } else {
        ledgerEl.replaceChildren(...this.ledger.map((item) => {
          const row = document.createElement("div");
          row.className = "ledger-entry";
          row.textContent = `Receipt ${item.receipt_id} -> ${item.destination} | Lot ${item.lot_id} | Disclosed: ${item.disclosed_fields.join(", ")} | Withheld: ${item.withheld_fields.join(", ")}`;
          return row;
        }));
      }
    }
  }
}

export const App = {
  page: new WorkbenchPage(),
};

if (typeof window !== "undefined") {
  await App.page.loadInitialData();
  document.querySelector("#btn-reverify")?.addEventListener("click", () => {
    App.page.reverifyWithEvidencePeer().catch((err) => console.error("Re-verify failed", err));
  });
  document.querySelector("#btn-rebalance")?.addEventListener("click", () => App.page.rebalanceLot({}));
  document.querySelector("#btn-undo")?.addEventListener("click", () => App.page.undoRebalance());
  document.querySelector("#btn-send-dossier")?.addEventListener("click", () => {
    App.page.triggerManualSend().catch((err) => console.error("Send dossier failed", err));
  });
}

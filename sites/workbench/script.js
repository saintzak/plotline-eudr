import { ActionBridgeClient, setActionWindowPrompt } from "./runtime/action-transport.js";

export const EVIDENCE_ORIGIN = "https://plotline-eudr-evidence.pages.dev";
export const EVIDENCE_BRIDGE_URL = `${EVIDENCE_ORIGIN}/bridge/action-bridge.html`;
export const EVIDENCE_NETWORK_URL = `${EVIDENCE_ORIGIN}/forest_evidence`;

export const BUYER_ORIGIN = "https://plotline-eudr-buyer.pages.dev";
export const BUYER_BRIDGE_URL = `${BUYER_ORIGIN}/bridge/action-bridge.html`;
export const BUYER_NETWORK_URL = `${BUYER_ORIGIN}/buyer_intake`;

const AOI_BBOX = [108.28, 12.60, 108.37025, 12.69];
const SVG_W = 1083;
const SVG_H = 1080;
const WITHHELD_FIELDS = ["farmer_roster", "farmgate_prices_vnd", "national_ids_and_phones", "internal_notes"];

const MIXED_GEOJSON_SAMPLE = {
  type: "FeatureCollection",
  name: "Dak Lak + Border Sample GeoJSON",
  features: [
    {
      type: "Feature",
      properties: { ref: "GEO-01", area_ha: 2.2, kg: 490, farmer_name: "Y Nuen Eban (Local)", price_vnd: 114000, note: "Plot near forest edge" },
      geometry: { type: "Point", coordinates: [108.304125, 12.670875] },
    },
    {
      type: "Feature",
      properties: { ref: "GEO-02", area_ha: 2.2, kg: 440, farmer_name: "H'Ju Nie (Local)", price_vnd: 113500, note: "Macadamia intercrop pruning" },
      geometry: { type: "Point", coordinates: [108.327125, 12.681875] },
    },
    {
      type: "Feature",
      properties: { ref: "GEO-03", area_ha: 4.8, kg: 1120, farmer_name: "Cu Ebur Block C (Local)", price_vnd: 114500, note: "Cooperative contiguous plot > 4 ha" },
      geometry: {
        type: "Polygon",
        coordinates: [[[108.345605, 12.677855], [108.347645, 12.677855], [108.347645, 12.679895], [108.345605, 12.679895], [108.345605, 12.677855]]],
      },
    },
    {
      type: "Feature",
      properties: { ref: "GEO-04", area_ha: 1.8, kg: 410, farmer_name: "Bao Loc Highlands (Local)", price_vnd: 112000, note: "Plot located in Lam Dong outside Dak Lak AOI" },
      geometry: { type: "Point", coordinates: [108.458313, 11.940419] },
    },
  ],
};

function lonToX(lon) {
  return ((lon - AOI_BBOX[0]) / (AOI_BBOX[2] - AOI_BBOX[0])) * SVG_W;
}

function latToY(lat) {
  return ((AOI_BBOX[3] - lat) / (AOI_BBOX[3] - AOI_BBOX[1])) * SVG_H;
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function buildMixedGeoJsonLot() {
  const features = MIXED_GEOJSON_SAMPLE.features;
  return parseGeoJsonLot(
    { type: "FeatureCollection", features },
    "Sample Mixed GeoJSON (incl. outside AOI)",
    "VN-MIXED-GEO",
  );
}

function parseGeoJsonLot(fc, sourceLabel, customId = "VN-GEO-CUSTOM") {
  if (!fc || fc.type !== "FeatureCollection" || !Array.isArray(fc.features) || !fc.features.length) {
    throw new Error("Expected a GeoJSON FeatureCollection with at least one feature.");
  }
  const plots = [];
  const roster = [];

  fc.features.forEach((feat, idx) => {
    const props = feat?.properties || {};
    const geom = feat?.geometry || {};
    const ref = String(props.ref || feat.id || `G-${String(idx + 1).padStart(2, "0")}`);
    const areaHa = Number(props.area_ha ?? props.areaHa ?? (geom.type === "Polygon" ? 4.8 : 1.8));
    const kg = Number(props.kg ?? Math.round(areaHa * 220));
    const farmerName = String(props.farmer_name || props.farmer || `Local Grower ${idx + 1} (Synthetic)`);
    const priceVnd = Number(props.price_vnd ?? 114000);

    roster.push({
      farmer_code: `L-${String(idx + 1).padStart(2, "0")}`,
      full_name: farmerName,
      phone: "+84-90-000-0199",
      farmgate_vnd_per_kg: priceVnd,
      plot_refs: [ref],
    });

    if (geom.type === "Point" && Array.isArray(geom.coordinates)) {
      const [lon, lat] = geom.coordinates.map(Number);
      const inside = lon >= AOI_BBOX[0] && lon <= AOI_BBOX[2] && lat >= AOI_BBOX[1] && lat <= AOI_BBOX[3];
      plots.push({
        ref,
        area_ha: Number.isFinite(areaHa) ? areaHa : 1.8,
        geometry_type: "point",
        lat,
        lon,
        kg,
        verdict: inside ? "pending_screen" : "no_coverage",
        pending_screen: true,
        pixels: { total: 0, forest2020: 0, lossAfterCutoff: 0, both: 0 },
        loss_years: [],
        note: String(props.note || (inside ? "Uploaded GeoJSON point inside Dak Lak AOI" : "Outside Dak Lak AOI bounds (re-verify to confirm no_coverage)")),
      });
    } else if (geom.type === "Polygon" && Array.isArray(geom.coordinates) && Array.isArray(geom.coordinates[0])) {
      const outer = geom.coordinates[0];
      const lons = outer.map((p) => Number(p[0]));
      const lats = outer.map((p) => Number(p[1]));
      const cLon = Number(((Math.min(...lons) + Math.max(...lons)) / 2).toFixed(6));
      const cLat = Number(((Math.min(...lats) + Math.max(...lats)) / 2).toFixed(6));
      const inside = cLon >= AOI_BBOX[0] && cLon <= AOI_BBOX[2] && cLat >= AOI_BBOX[1] && cLat <= AOI_BBOX[3];
      plots.push({
        ref,
        area_ha: Number.isFinite(areaHa) ? areaHa : 4.8,
        geometry_type: "polygon",
        lat: cLat,
        lon: cLon,
        ring_json: JSON.stringify(outer),
        kg,
        verdict: inside ? "pending_screen" : "no_coverage",
        pending_screen: true,
        pixels: { total: 0, forest2020: 0, lossAfterCutoff: 0, both: 0 },
        loss_years: [],
        note: String(props.note || "Uploaded GeoJSON polygon (> 4 ha)"),
      });
    }
  });

  if (!plots.length) {
    throw new Error("No Point or Polygon features found in GeoJSON.");
  }

  return {
    lot_id: customId,
    cooperative: sourceLabel,
    province: "Dak Lak AOI Check",
    commune: "Local Browser GeoJSON Import",
    commodity: "Coffee (Robusta green beans)",
    hs_code: "0901",
    harvest_window: "2026-11 / 2026-12",
    target_min_kg: Math.max(800, Math.round(plots.reduce((s, p) => s + p.kg, 0) * 0.75)),
    custom_mode: true,
    synthetic_notice: `Local GeoJSON loaded (${sourceLabel}). Click "Re-verify with evidence peer" to screen against real Dak Lak satellite tiles.`,
    cached_evidence: {
      aoi_id: "vn-dak-lak-east-01",
      peer_origin: EVIDENCE_ORIGIN,
      retrieved_at: null,
      sha256: "awaiting-peer-check",
    },
    private_local_only: {
      farmer_roster: roster,
      farmgate_prices_vnd_per_kg: { grade_1: 114000, grade_2: 109000 },
      internal_notes: "Imported local properties stay inside browser memory.",
    },
    plots,
  };
}

class WorkbenchPage {
  constructor() {
    this.lot = null;
    this.defaultLot = null;
    this.excludedRefs = new Set();
    this.undoStack = [];
    this.focusedRefs = new Set();
    this.selectedRef = "P-017";
    this.activeFilter = "all";
    this.ledger = [];
    this.consentHook = null;
    this.reviewHook = null;
    this.pendingBuyerPopup = null;
    this.lastLiveVerification = null;
    this.mapView = { zoom: 1, panX: 0, panY: 0, showBasemap: true, showOverlay: true };
  }

  async init() {
    this.bindUiEvents();
    await this.loadInitialData();
  }

  async loadInitialData() {
    try {
      const resp = await fetch(new URL("./data/lot-VN-DL-0412.json", import.meta.url).href, { cache: "no-store" });
      if (resp.ok) {
        this.defaultLot = await resp.json();
        this.lot = structuredClone(this.defaultLot);
      }
    } catch {
      // Fallback for Node.js tests without fetch.
    }
    if (!this.lot) {
      this.lot = {
        lot_id: "VN-DL-0412",
        cooperative: "Ea Tu Robusta Cooperative (Synthetic)",
        province: "Dak Lak Province",
        commune: "East Buon Ma Thuot / Krong Pac Border",
        commodity: "Coffee (Robusta green beans)",
        hs_code: "0901",
        harvest_window: "2026-11 / 2026-12",
        target_min_kg: 18000,
        synthetic_notice: "Sample Dak Lak cooperative lot (synthetic farm records on real public satellite pixels).",
        cached_evidence: {
          aoi_id: "vn-dak-lak-east-01",
          peer_origin: EVIDENCE_ORIGIN,
          retrieved_at: "2026-12-18T09:39:30.448Z",
          sha256: "pending-raster-build",
        },
        private_local_only: { farmer_roster: [], farmgate_prices_vnd_per_kg: { grade_1: 114500 } },
        plots: [
          { ref: "P-009", area_ha: 2.2, geometry_type: "point", lat: 12.681875, lon: 108.327125, kg: 450, verdict: "loss_not_forest_2020", pixels: { total: 29, forest2020: 0, lossAfterCutoff: 6, both: 0 }, loss_years: [2021], note: "Shade-tree pruning" },
          { ref: "P-017", area_ha: 2.2, geometry_type: "point", lat: 12.670875, lon: 108.304125, kg: 480, verdict: "deforestation_risk", pixels: { total: 29, forest2020: 15, lossAfterCutoff: 13, both: 6 }, loss_years: [2022], note: "Forest 2020 overlap" },
        ],
      };
      this.defaultLot = structuredClone(this.lot);
    }
    this.selectDefaultPlot();
    this.render();
    return this.lot;
  }

  selectDefaultPlot() {
    const flagged = (this.lot?.plots || []).find((p) => p.verdict === "deforestation_risk");
    this.selectedRef = flagged?.ref || this.lot?.plots?.[0]?.ref || null;
  }

  loadCustomLot(lotObj) {
    this.lot = lotObj;
    this.excludedRefs = new Set();
    this.undoStack = [];
    this.focusedRefs = new Set();
    this.lastLiveVerification = null;
    this.activeFilter = "all";
    this.selectDefaultPlot();
    this.render();
  }

  resetToDefaultLot() {
    if (!this.defaultLot) return;
    this.loadCustomLot(structuredClone(this.defaultLot));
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

  findFarmerForPlot(ref) {
    const roster = this.lot?.private_local_only?.farmer_roster || [];
    return roster.find((f) => Array.isArray(f.plot_refs) && f.plot_refs.includes(ref)) || null;
  }

  getLot(args = {}) {
    if (!this.lot) {
      return { ok: false, reason: "Lot data is still loading." };
    }
    const active = this.activePlots();
    const totalNetKg = active.reduce((sum, p) => sum + Number(p.kg || 0), 0);
    const riskPlots = active.filter((p) => p.verdict === "deforestation_risk");
    const pendingPlots = active.filter((p) => p.pending_screen || p.verdict === "pending_screen");
    const amberPlots = active.filter((p) => p.verdict === "loss_not_forest_2020");
    const oobPlots = active.filter((p) => p.verdict === "no_coverage");
    const clearPlots = active.filter((p) => p.verdict === "clear" && !p.pending_screen);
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
      ready_for_export: riskPlots.length === 0 && pendingPlots.length === 0 && totalNetKg >= Number(this.lot.target_min_kg || 0),
      status: riskPlots.length > 0 ? "BLOCKED" : (pendingPlots.length > 0 ? "PENDING" : "READY"),
      total_net_kg: totalNetKg,
      target_min_kg: this.lot.target_min_kg,
      active_plot_count: active.length,
      excluded_refs: [...this.excludedRefs],
      risk_refs: riskPlots.map((p) => p.ref),
      pending_refs: pendingPlots.map((p) => p.ref),
      non_forest_loss_refs: amberPlots.map((p) => p.ref),
      no_coverage_refs: oobPlots.map((p) => p.ref),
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
    if (valid.length) {
      this.selectedRef = valid[0];
    }
    this.render();
    return {
      ok: true,
      focused_refs: [...this.focusedRefs],
      count: this.focusedRefs.size,
    };
  }

  togglePlotExcluded(ref) {
    if (!this.lot || !ref) return;
    this.undoStack.push(new Set(this.excludedRefs));
    if (this.excludedRefs.has(ref)) {
      this.excludedRefs.delete(ref);
    } else {
      this.excludedRefs.add(ref);
    }
    this.selectedRef = ref;
    this.render();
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

  exportArticle9GeoJson() {
    if (!this.lot || typeof document === "undefined") return;
    const payload = this.buildMinimalBuyerPayload();
    const fc = {
      type: "FeatureCollection",
      name: `${payload.lot_id}_article9_minimal`,
      properties: {
        lot_id: payload.lot_id,
        commodity: payload.commodity,
        hs_code: payload.hs_code,
        total_net_kg: payload.total_net_kg,
        evidence_sha256: payload.evidence_sha256,
        withheld_fields: payload.withheld_fields,
      },
      features: payload.plots.map((p) => {
        const geometry = p.geometry_type === "polygon" && p.ring_json
          ? { type: "Polygon", coordinates: [JSON.parse(p.ring_json)] }
          : { type: "Point", coordinates: [Number(p.lon.toFixed(6)), Number(p.lat.toFixed(6))] };
        return {
          type: "Feature",
          properties: {
            ref: p.ref,
            area_ha: p.area_ha,
            verdict: p.verdict,
          },
          geometry,
        };
      }),
    };
    const blob = new Blob([`${JSON.stringify(fc, null, 2)}\n`], { type: "application/geo+json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `plotline-${payload.lot_id.toLowerCase()}-article9.geojson`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
      if (state.risk_refs.length > 0) {
        details["Readiness Notice"] = `Lot currently has ${state.risk_refs.length} deforestation_risk plot(s): ${state.risk_refs.join(", ")}. Buyer intake enforces clean lots.`;
      } else if (state.pending_refs.length > 0) {
        details["Readiness Notice"] = `Lot has ${state.pending_refs.length} unscreened plot(s) (${state.pending_refs.join(", ")}). Re-verify with evidence peer first.`;
      }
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
            plot.pixels = hit.pixels || plot.pixels;
            plot.loss_years = hit.lossYears || [];
            plot.pending_screen = false;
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

  renderMap() {
    const viewport = document.querySelector("#map-viewport");
    const basemapImg = document.querySelector("#map-basemap");
    const overlayImg = document.querySelector("#map-raster-overlay");
    const zoomEl = document.querySelector("#zoom-readout");
    if (viewport) {
      viewport.style.transform = `translate(${this.mapView.panX}px, ${this.mapView.panY}px) scale(${this.mapView.zoom})`;
    }
    if (basemapImg) basemapImg.style.display = this.mapView.showBasemap ? "block" : "none";
    if (overlayImg) overlayImg.style.display = this.mapView.showOverlay ? "block" : "none";
    if (zoomEl) zoomEl.textContent = `${Math.round(this.mapView.zoom * 100)}%`;

    const svg = document.querySelector("#map-svg");
    if (!svg || !this.lot) return;

    const defs = svgEl("defs");
    const hatch = svgEl("pattern", {
      id: "hatch-risk",
      width: 10,
      height: 10,
      patternTransform: "rotate(45 0 0)",
      patternUnits: "userSpaceOnUse",
    });
    hatch.append(
      svgEl("rect", { width: 10, height: 10, fill: "#d92d20" }),
      svgEl("line", { x1: 0, y1: 0, x2: 0, y2: 10, stroke: "#ffffff", "stroke-width": 2.4, "stroke-opacity": 0.45 }),
    );
    const shadow = svgEl("filter", { id: "callout-shadow", x: "-10%", y: "-20%", width: "130%", height: "160%" });
    shadow.append(
      svgEl("feDropShadow", { dx: 0, dy: 2, stdDeviation: 3, "flood-color": "#101814", "flood-opacity": 0.38 }),
    );
    defs.append(hatch, shadow);

    const nodes = [defs];

    // Sort draw order so clear plots stay below focal flagged markers and selected plot sits cleanly readable.
    const priority = (p) => {
      if (p.ref === this.selectedRef) return 4;
      if (p.verdict === "deforestation_risk") return 3;
      if (p.verdict === "loss_not_forest_2020") return 2;
      if (p.geometry_type === "polygon") return 1;
      return 0;
    };
    const ordered = [...this.lot.plots].sort((a, b) => priority(a) - priority(b));

    for (const plot of ordered) {
      if (plot.verdict === "no_coverage") continue;
      if (!Number.isFinite(plot.lon) || !Number.isFinite(plot.lat)) continue;
      const cx = lonToX(plot.lon);
      const cy = latToY(plot.lat);
      if (cx < -30 || cx > SVG_W + 30 || cy < -30 || cy > SVG_H + 30) continue;

      const excluded = this.excludedRefs.has(plot.ref);
      const selected = plot.ref === this.selectedRef || this.focusedRefs.has(plot.ref);
      const g = svgEl("g", {
        class: "plot-marker",
        role: "button",
        tabindex: "0",
        "aria-label": `${plot.ref}, ${plot.area_ha} ha, ${plot.verdict}${excluded ? ", excluded" : ""}`,
      });
      const titleEl = svgEl("title");
      titleEl.textContent = `${plot.ref} | ${plot.kg} kg (${plot.area_ha} ha) | ${excluded ? "excluded" : plot.verdict}`;
      g.append(titleEl);

      if (plot.geometry_type === "polygon" && plot.ring_json) {
        try {
          const isPendingPoly = Boolean(plot.pending_screen || plot.verdict === "pending_screen");
          const ring = JSON.parse(plot.ring_json);
          const pts = ring.map(([lo, la]) => `${lonToX(lo).toFixed(1)},${latToY(la).toFixed(1)}`).join(" ");
          g.append(
            svgEl("polygon", {
              points: pts,
              fill: excluded || isPendingPoly ? "rgba(100,116,139,0.22)" : "rgba(14,116,144,0.28)",
              stroke: excluded ? "#9ca3af" : "#ffffff",
              "stroke-width": 5,
            }),
            svgEl("polygon", {
              points: pts,
              fill: "none",
              stroke: excluded ? "#6b7280" : (isPendingPoly ? "#64748b" : "#0e7490"),
              "stroke-width": 2.8,
              "stroke-dasharray": excluded || isPendingPoly ? "6 4" : "",
            }),
          );
        } catch {
          // Ignore malformed ring
        }
      } else if (plot.verdict === "deforestation_risk") {
        const s = 17;
        const pts = `${cx},${cy - s} ${cx + s},${cy} ${cx},${cy + s} ${cx - s},${cy}`;
        g.append(
          svgEl("polygon", {
            points: pts,
            fill: excluded ? "#f3f4f6" : "url(#hatch-risk)",
            "fill-opacity": excluded ? 0.55 : 0.96,
            stroke: "#ffffff",
            "stroke-width": 3.5,
          }),
          svgEl("polygon", {
            points: pts,
            fill: "none",
            stroke: excluded ? "#6b7280" : "#7f1d1d",
            "stroke-width": 2,
            "stroke-dasharray": excluded ? "5 3" : "",
          }),
        );
      } else if (plot.verdict === "loss_not_forest_2020") {
        const s = 15;
        const pts = `${cx},${cy - s} ${cx + s * 0.92},${cy + s * 0.8} ${cx - s * 0.92},${cy + s * 0.8}`;
        g.append(
          svgEl("polygon", {
            points: pts,
            fill: excluded ? "#e5e7eb" : "#d97706",
            stroke: "#ffffff",
            "stroke-width": 3,
          }),
        );
      } else if (plot.pending_screen || plot.verdict === "pending_screen") {
        g.append(
          svgEl("circle", {
            cx,
            cy,
            r: selected ? 13 : 10.5,
            fill: "#64748b",
            stroke: "#ffffff",
            "stroke-width": 2.6,
            "stroke-dasharray": "4 3",
          }),
        );
      } else {
        g.append(
          svgEl("circle", {
            cx,
            cy,
            r: selected ? 13 : 10.5,
            fill: excluded ? "rgba(156, 163, 175, 0.45)" : "#14967f",
            stroke: "#ffffff",
            "stroke-width": 2.6,
            "stroke-dasharray": excluded ? "4 3" : "",
          }),
        );
      }

      if (excluded) {
        g.append(
          svgEl("line", { x1: cx - 7, y1: cy - 7, x2: cx + 7, y2: cy + 7, stroke: "#374151", "stroke-width": 2.4 }),
          svgEl("line", { x1: cx + 7, y1: cy - 7, x2: cx - 7, y2: cy + 7, stroke: "#374151", "stroke-width": 2.4 }),
        );
      }

      if (selected) {
        g.append(
          svgEl("circle", {
            cx,
            cy,
            r: 25,
            fill: "none",
            stroke: "#ffffff",
            "stroke-width": 3.2,
            class: "plot-focus-halo",
          }),
          svgEl("circle", {
            cx,
            cy,
            r: 28,
            fill: "none",
            stroke: plot.verdict === "deforestation_risk" ? "#d92d20" : "#184a37",
            "stroke-width": 2.2,
            "stroke-dasharray": "6 4",
          }),
        );
      }

      // Render at most 4 focal map callouts so symbols never drown in overlapping badges.
      let calloutText = null;
      let badgeFill = "#184a37";
      if (plot.verdict === "deforestation_risk") {
        calloutText = `${plot.ref} ${excluded ? "Excluded" : "Risk"}`;
        badgeFill = excluded ? "#4b5563" : "#b42318";
      } else if (plot.verdict === "loss_not_forest_2020") {
        calloutText = `${plot.ref} Agroforestry`;
        badgeFill = "#b54708";
      } else if (plot.geometry_type === "polygon") {
        calloutText = `${plot.ref} (${plot.area_ha} ha)`;
        badgeFill = "#0e7490";
      }

      if (calloutText) {
        const wBox = calloutText.length * 8.6 + 20;
        const bx = Math.min(Math.max(12, cx - wBox / 2), SVG_W - wBox - 12);
        const placeAbove = cy > 140;
        const by = placeAbove ? cy - 49 : cy + 25;
        const callout = svgEl("g", { class: "plot-callout", filter: "url(#callout-shadow)" });
        callout.append(
          svgEl("rect", {
            x: bx,
            y: by,
            width: wBox,
            height: 26,
            rx: 6,
            fill: badgeFill,
            stroke: "#ffffff",
            "stroke-width": 1.6,
          }),
        );
        const txt = svgEl("text", {
          x: bx + wBox / 2,
          y: by + 17.5,
          "text-anchor": "middle",
          fill: "#ffffff",
          "font-size": 14,
          "font-weight": 700,
          "font-family": "system-ui, sans-serif",
        });
        txt.textContent = calloutText;
        callout.append(txt);
        g.append(callout);
      }

      const selectPlot = () => {
        this.selectedRef = plot.ref;
        this.focusedRefs = new Set([plot.ref]);
        this.render();
      };
      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        selectPlot();
      });
      g.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          selectPlot();
        }
      });
      nodes.push(g);
    }

    svg.replaceChildren(...nodes);
  }

  renderInspector() {
    if (typeof document === "undefined" || !this.lot) return;
    const plot = (this.lot.plots || []).find((p) => p.ref === this.selectedRef) || this.lot.plots[0];
    if (!plot) return;
    const excluded = this.excludedRefs.has(plot.ref);

    document.querySelector("#insp-ref").textContent = plot.ref;
    document.querySelector("#insp-meta").textContent = `${plot.area_ha} ha | ${plot.geometry_type === "polygon" ? "Polygon (>4 ha)" : "Point (<=4 ha)"} | ${plot.kg} kg`;

    const pill = document.querySelector("#insp-verdict");
    const isPending = Boolean(plot.pending_screen || plot.verdict === "pending_screen");
    if (pill) {
      const cls = isPending
        ? "oob"
        : (plot.verdict === "deforestation_risk"
          ? "risk"
          : (plot.verdict === "loss_not_forest_2020" ? "amber" : (plot.verdict === "clear" ? "clear" : "oob")));
      pill.className = `verdict-pill ${cls}`;
      pill.textContent = isPending ? "pending_screen" : (excluded ? `${plot.verdict} (excluded)` : plot.verdict);
    }

    const reasonEl = document.querySelector("#insp-reason");
    if (reasonEl) {
      if (isPending) {
        reasonEl.textContent = "Imported from local GeoJSON. Click 'Re-verify with evidence peer' to run satellite pixel screening in your browser.";
      } else if (plot.verdict === "deforestation_risk") {
        reasonEl.textContent = excluded
          ? `${plot.ref} showed post-2020 forest overlap and is excluded from the active container so simplified due diligence stays eligible.`
          : `${plot.ref} intersects JRC 2020 forest cover with post-2020 Hansen tree-cover loss. Under Reg. (EU) 2023/1115 Art. 13, simplified due diligence ceases to apply until excluded or fully cleared under Art. 10-11.`;
      } else if (plot.verdict === "loss_not_forest_2020") {
        reasonEl.textContent = `Hansen recorded tree-cover loss (${(plot.loss_years || []).join(", ") || "post-2020"}), but JRC GFC2020 shows 0 baseline forest pixels. Retained as non-forest coffee agroforestry pruning or replanting.`;
      } else if (plot.verdict === "no_coverage") {
        reasonEl.textContent = `Geometry lies outside the published Dak Lak AOI bounding box [${AOI_BBOX.join(", ")}] and requires a matching regional evidence peer before export.`;
      } else {
        reasonEl.textContent = plot.note || "No post-2020 deforestation signal in baseline rasters.";
      }
    }

    const coordEl = document.querySelector("#insp-coords");
    if (coordEl) {
      coordEl.textContent = Number.isFinite(plot.lat) && Number.isFinite(plot.lon)
        ? `${plot.lat.toFixed(6)}, ${plot.lon.toFixed(6)}`
        : "-";
    }

    const px = plot.pixels || { total: 0, forest2020: 0, lossAfterCutoff: 0, both: 0 };
    document.querySelector("#insp-pixels").textContent = plot.pending_screen
      ? "Pending peer verification"
      : `${px.total} total | forest2020=${px.forest2020} | loss>2020=${px.lossAfterCutoff} | overlap=${px.both}`;
    document.querySelector("#insp-years").textContent = Array.isArray(plot.loss_years) && plot.loss_years.length
      ? plot.loss_years.join(", ")
      : "None after 2020";
    document.querySelector("#insp-sha").textContent = this.lot.cached_evidence?.sha256 || "pending";

    const toggleBtn = document.querySelector("#btn-toggle-plot");
    if (toggleBtn) {
      toggleBtn.textContent = excluded ? `Restore ${plot.ref} to lot` : `Exclude ${plot.ref} from lot`;
    }

    const farmer = this.findFarmerForPlot(plot.ref);
    document.querySelector("#insp-farmer").textContent = farmer ? farmer.full_name : "Unassigned synthetic grower";
    document.querySelector("#insp-phone").textContent = farmer ? farmer.phone : "-";
    const vnd = farmer?.farmgate_vnd_per_kg || this.lot.private_local_only?.farmgate_prices_vnd_per_kg?.grade_1;
    document.querySelector("#insp-price").textContent = Number.isFinite(vnd)
      ? `${Number(vnd).toLocaleString("en-US")} VND/kg`
      : "-";
  }

  render() {
    if (typeof document === "undefined" || !this.lot) return;
    const summary = this.getLot();
    const metaEl = document.querySelector("#lot-meta");
    if (metaEl) {
      metaEl.textContent = `${this.lot.lot_id} | ${this.lot.cooperative} | ${this.lot.commune}`;
    }

    const noticeEl = document.querySelector("#dataset-notice");
    if (noticeEl && this.lot.synthetic_notice) {
      noticeEl.textContent = this.lot.synthetic_notice;
    }

    const resetBtn = document.querySelector("#btn-reset-lot");
    if (resetBtn) {
      resetBtn.hidden = !this.lot.custom_mode;
    }

    const banner = document.querySelector("#lot-status-banner");
    const stateEl = document.querySelector("#banner-state");
    const detailEl = document.querySelector("#banner-detail");
    const tonnageLabel = document.querySelector("#tonnage-label");
    const tonnageFill = document.querySelector("#tonnage-fill");

    if (banner && stateEl && detailEl) {
      const hasPending = summary.pending_refs.length > 0 && summary.risk_refs.length === 0;
      const hasOob = summary.no_coverage_refs.length > 0 && summary.risk_refs.length === 0;
      banner.className = summary.risk_refs.length > 0
        ? "banner banner-blocked"
        : (hasPending || hasOob ? "banner banner-review" : "banner banner-ready");
      stateEl.textContent = summary.status;
      if (summary.risk_refs.length > 0) {
        detailEl.textContent = `${summary.active_plot_count} active plots blocked by ${summary.risk_refs.length} forest-overlap plot(s): ${summary.risk_refs.join(", ")}.`;
      } else if (hasPending) {
        detailEl.textContent = `${summary.pending_refs.length} imported plot(s) awaiting peer verification. Click 'Re-verify with evidence peer' to screen in browser.`;
      } else if (summary.no_coverage_refs.length > 0) {
        detailEl.textContent = `${summary.active_plot_count} active plots (0 risk; ${summary.no_coverage_refs.length} outside Dak Lak AOI: ${summary.no_coverage_refs.join(", ")}).`;
      } else {
        detailEl.textContent = `${summary.active_plot_count} active plots ready (0 deforestation risk; ${summary.non_forest_loss_refs.length} non-forest agroforestry plots retained).`;
      }
    }

    if (tonnageLabel && tonnageFill) {
      const target = Math.max(1, Number(summary.target_min_kg || 18000));
      const pct = Math.min(100, Math.round((summary.total_net_kg / target) * 100));
      tonnageLabel.textContent = `${summary.total_net_kg.toLocaleString("en-US")} / ${target.toLocaleString("en-US")} kg buyer target (${pct}%)`;
      tonnageFill.style.width = `${pct}%`;
    }

    const rebalanceBtn = document.querySelector("#btn-rebalance");
    if (rebalanceBtn) rebalanceBtn.disabled = summary.risk_refs.length === 0;

    const undoBtn = document.querySelector("#btn-undo");
    if (undoBtn) undoBtn.disabled = this.undoStack.length === 0;

    const stampEl = document.querySelector("#evidence-stamp");
    if (stampEl) {
      if (this.lastLiveVerification) {
        stampEl.dataset.evidenceVerified = "live";
        stampEl.textContent = `Live peer verified (${this.lastLiveVerification.checkedCount} plots) | SHA-256: ${this.lastLiveVerification.sha256}`;
      } else {
        stampEl.dataset.evidenceVerified = "cached";
        stampEl.textContent = `Cached Dak Lak AOI (${this.lot.cached_evidence?.aoi_id || "vn-dak-lak-east-01"}) | SHA-256: ${summary.evidence_sha256}`;
      }
    }

    const plotsHeading = document.querySelector("#plots-heading");
    if (plotsHeading) {
      plotsHeading.textContent = `Lot Plot Roster (${this.lot.plots.length})`;
    }

    document.querySelectorAll("#roster-filters .filter-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.filter === this.activeFilter);
    });

    const grid = document.querySelector("#plot-grid");
    if (grid) {
      grid.replaceChildren(...this.lot.plots.map((plot) => {
        const btn = document.createElement("button");
        btn.type = "button";
        const excluded = this.excludedRefs.has(plot.ref);
        const focused = this.focusedRefs.has(plot.ref) || plot.ref === this.selectedRef;
        const isPendingTile = Boolean(plot.pending_screen || plot.verdict === "pending_screen");
        const kindClass = plot.verdict === "deforestation_risk"
          ? "risk"
          : (plot.verdict === "loss_not_forest_2020"
            ? "amber"
            : (plot.verdict === "no_coverage" || isPendingTile ? "oob" : ""));

        let hidden = false;
        if (this.activeFilter === "flagged") hidden = plot.verdict === "clear";
        else if (this.activeFilter === "polygon") hidden = plot.geometry_type !== "polygon";
        else if (this.activeFilter === "excluded") hidden = !excluded;
        else if (this.activeFilter === "no_coverage") hidden = plot.verdict !== "no_coverage";

        btn.className = `plot-tile ${kindClass}${excluded ? " excluded" : ""}${focused ? " focused" : ""}${hidden ? " hidden-by-filter" : ""}`;
        btn.setAttribute("aria-label", `${plot.ref}, ${plot.kg} kg, ${plot.verdict}${excluded ? ", excluded" : ""}`);
        const refEl = document.createElement("strong");
        refEl.textContent = plot.geometry_type === "polygon" ? `${plot.ref} [Poly]` : plot.ref;
        const kgEl = document.createElement("span");
        kgEl.textContent = `${plot.kg} kg (${plot.area_ha} ha)`;
        const statusText = document.createElement("span");
        statusText.textContent = excluded ? "excluded" : (plot.pending_screen ? "pending_screen" : plot.verdict);
        btn.append(refEl, kgEl, statusText);
        btn.addEventListener("click", () => {
          this.selectedRef = plot.ref;
          this.focusedRefs = new Set([plot.ref]);
          this.render();
        });
        return btn;
      }));
    }

    const ledgerEl = document.querySelector("#ledger-list");
    if (ledgerEl) {
      if (!this.ledger.length) {
        const empty = document.createElement("p");
        empty.className = "muted-note";
        empty.textContent = "No disclosures recorded yet. Sending opens the Article 9 field preview first; cancelling or pressing Escape records nothing.";
        ledgerEl.replaceChildren(empty);
      } else {
        ledgerEl.replaceChildren(...this.ledger.map((item) => {
          const row = document.createElement("div");
          row.className = "ledger-entry mono";
          row.textContent = `Receipt ${item.receipt_id} -> ${item.destination} | Lot ${item.lot_id} | Disclosed: ${item.disclosed_fields.join(", ")} | Withheld: ${item.withheld_fields.join(", ")}`;
          return row;
        }));
      }
    }

    this.renderMap();
    this.renderInspector();
  }

  bindUiEvents() {
    if (typeof document === "undefined") return;
    document.querySelector("#btn-reverify")?.addEventListener("click", () => {
      this.reverifyWithEvidencePeer().catch((err) => console.error("Re-verify failed", err));
    });
    document.querySelector("#btn-rebalance")?.addEventListener("click", () => this.rebalanceLot({}));
    document.querySelector("#btn-undo")?.addEventListener("click", () => this.undoRebalance());
    document.querySelector("#btn-export-geojson")?.addEventListener("click", () => this.exportArticle9GeoJson());
    document.querySelector("#btn-send-dossier")?.addEventListener("click", () => {
      this.triggerManualSend().catch((err) => console.error("Send dossier failed", err));
    });
    document.querySelector("#btn-toggle-plot")?.addEventListener("click", () => {
      if (this.selectedRef) this.togglePlotExcluded(this.selectedRef);
    });
    document.querySelector("#btn-focus-flagged")?.addEventListener("click", () => this.focusPlots({}));

    document.querySelector("#toggle-basemap")?.addEventListener("change", (ev) => {
      this.mapView.showBasemap = Boolean(ev.target.checked);
      this.renderMap();
    });
    document.querySelector("#toggle-overlay")?.addEventListener("change", (ev) => {
      this.mapView.showOverlay = Boolean(ev.target.checked);
      this.renderMap();
    });

    const clampPan = () => {
      const limit = (this.mapView.zoom - 1) * 240;
      this.mapView.panX = Math.max(-limit, Math.min(limit, this.mapView.panX));
      this.mapView.panY = Math.max(-limit, Math.min(limit, this.mapView.panY));
    };
    document.querySelector("#btn-zoom-in")?.addEventListener("click", () => {
      this.mapView.zoom = Math.min(3.0, Number((this.mapView.zoom + 0.4).toFixed(2)));
      clampPan();
      this.renderMap();
    });
    document.querySelector("#btn-zoom-out")?.addEventListener("click", () => {
      this.mapView.zoom = Math.max(1.0, Number((this.mapView.zoom - 0.4).toFixed(2)));
      clampPan();
      this.renderMap();
    });
    document.querySelector("#btn-zoom-reset")?.addEventListener("click", () => {
      this.mapView.zoom = 1;
      this.mapView.panX = 0;
      this.mapView.panY = 0;
      this.renderMap();
    });

    const stage = document.querySelector("#map-dropzone");
    const dropOverlay = document.querySelector("#drop-overlay");
    if (stage) {
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let basePanX = 0;
      let basePanY = 0;
      stage.addEventListener("pointerdown", (ev) => {
        if (this.mapView.zoom <= 1 || ev.target.closest(".plot-marker")) return;
        dragging = true;
        startX = ev.clientX;
        startY = ev.clientY;
        basePanX = this.mapView.panX;
        basePanY = this.mapView.panY;
        stage.classList.add("dragging");
      });
      window.addEventListener("pointermove", (ev) => {
        if (!dragging) return;
        this.mapView.panX = basePanX + (ev.clientX - startX);
        this.mapView.panY = basePanY + (ev.clientY - startY);
        clampPan();
        this.renderMap();
      });
      window.addEventListener("pointerup", () => {
        if (!dragging) return;
        dragging = false;
        stage.classList.remove("dragging");
      });

      const showDrop = (on) => {
        stage.classList.toggle("drag-over", on);
        if (dropOverlay) dropOverlay.hidden = !on;
      };
      stage.addEventListener("dragover", (ev) => {
        ev.preventDefault();
        showDrop(true);
      });
      stage.addEventListener("dragleave", () => showDrop(false));
      stage.addEventListener("drop", async (ev) => {
        ev.preventDefault();
        showDrop(false);
        const file = ev.dataTransfer?.files?.[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          this.loadCustomLot(parseGeoJsonLot(parsed, file.name));
        } catch (err) {
          const notice = document.querySelector("#dataset-notice");
          if (notice) {
            notice.textContent = `Could not parse ${file.name}: ${err.message} Drop a GeoJSON FeatureCollection with Point or Polygon features.`;
          }
          console.error("GeoJSON drop failed", err);
        }
      });
    }

    document.querySelector("#btn-sample-geojson")?.addEventListener("click", () => {
      this.loadCustomLot(buildMixedGeoJsonLot());
    });
    document.querySelector("#btn-reset-lot")?.addEventListener("click", () => {
      this.resetToDefaultLot();
    });
    document.querySelector("#geojson-upload")?.addEventListener("change", async (ev) => {
      const input = ev.target;
      const file = input?.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        this.loadCustomLot(parseGeoJsonLot(parsed, file.name));
      } catch (err) {
        const notice = document.querySelector("#dataset-notice");
        if (notice) {
          notice.textContent = `Could not parse ${file.name}: ${err.message} Choose a valid GeoJSON FeatureCollection.`;
        }
        console.error("GeoJSON upload failed", err);
      } finally {
        input.value = "";
      }
    });

    document.querySelectorAll("#roster-filters .filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.activeFilter = btn.dataset.filter || "all";
        this.render();
      });
    });
  }
}

export const App = {
  page: new WorkbenchPage(),
};

if (typeof window !== "undefined") {
  void App.page.init();
}

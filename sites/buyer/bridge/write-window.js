import { BuyerStore } from "../script.js";

const FORBIDDEN_KEYS = new Set([
  "farmer_roster",
  "farmer_name",
  "farmer_names",
  "farmers",
  "national_ids_and_phones",
  "national_id",
  "phone",
  "farmgate_prices_vnd",
  "farmgate_price",
  "farmgate_prices",
  "price_vnd",
  "internal_notes",
  "cooperative_margin_notes",
]);

export class WriteWindow {
  static CALLERS = [
    "https://plotline-eudr.pages.dev",
  ];

  static SITE_NAME = "Hanseatic Roasters GmbH - EUDR Intake";

  static definition() {
    return {
      name: "receive_dossier",
      description: "Accept a minimal EUDR Article 9 lot dossier in the buyer intake confirmation window. Rejects any farmer PII or pricing keys.",
      effect: "irreversible",
      availability: "bridge",
      callerOrigins: WriteWindow.CALLERS,
      confirmsInWindow: true,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["lot_id", "commodity", "hs_code", "harvest_window", "total_net_kg", "evidence_sha256", "plots", "withheld_fields"],
        properties: {
          lot_id: { type: "string", minLength: 1, maxLength: 64 },
          commodity: { type: "string", minLength: 1, maxLength: 80 },
          hs_code: { type: "string", minLength: 4, maxLength: 16 },
          harvest_window: { type: "string", minLength: 1, maxLength: 40 },
          total_net_kg: { type: "number", minimum: 1, maximum: 500000 },
          evidence_sha256: { type: "string", minLength: 8, maxLength: 128 },
          withheld_fields: {
            type: "array",
            minItems: 1,
            maxItems: 20,
            items: { type: "string", minLength: 1, maxLength: 64 },
          },
          plots: {
            type: "array",
            minItems: 1,
            maxItems: 250,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["ref", "area_ha", "geometry_type", "lat", "lon", "verdict"],
              properties: {
                ref: { type: "string", minLength: 1, maxLength: 64 },
                area_ha: { type: "number", minimum: 0.01, maximum: 5000 },
                geometry_type: { type: "string", enum: ["point", "polygon"] },
                lat: { type: "number", minimum: -90, maximum: 90 },
                lon: { type: "number", minimum: -180, maximum: 180 },
                ring_json: { type: "string", maxLength: 4096 },
                verdict: { type: "string", enum: ["clear", "loss_not_forest_2020", "deforestation_risk", "no_coverage"] },
              },
            },
          },
        },
      },
      execute: WriteWindow.start,
    };
  }

  static hasForbiddenKeys(value) {
    if (!value || typeof value !== "object") return false;
    if (Array.isArray(value)) return value.some((v) => WriteWindow.hasForbiddenKeys(v));
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k.toLowerCase())) return true;
      if (WriteWindow.hasForbiddenKeys(v)) return true;
    }
    return false;
  }

  static start(args, context) {
    if (context?.callerOrigin && !WriteWindow.CALLERS.includes(context.callerOrigin)) {
      return { ok: false, reason: "Caller origin is not authorized for dossier intake." };
    }
    if (WriteWindow.hasForbiddenKeys(args)) {
      return { ok: false, reason: "Private farmer PII or pricing keys are prohibited in Article 9 intake." };
    }
    const flagged = args.plots.filter((p) => p.verdict === "deforestation_risk");
    if (flagged.length > 0) {
      return { ok: false, reason: `Intake rejected ${flagged.length} plot(s) flagged deforestation_risk (${flagged.map((p) => p.ref).join(", ")}). Rebalance lot before submission.` };
    }
    const state = {
      store: new BuyerStore(),
      request: args,
      caller: WriteWindow.hostOf(context?.callerOrigin),
      callerOrigin: context?.callerOrigin || "",
      done: false,
    };
    return new Promise((resolve) => WriteWindow.showForm(state, resolve));
  }

  static showForm(state, resolve) {
    state.resolve = resolve;
    document.title = WriteWindow.SITE_NAME;
    WriteWindow.addStyles();

    const box = WriteWindow.element("main", "", "popup-shell");
    const intro = WriteWindow.element("section", "", "intro");
    intro.append(
      WriteWindow.element("h1", "Confirm EUDR Dossier Receipt"),
      WriteWindow.element("p", `Origin ${state.caller} sent a minimal Article 9 dossier for lot ${state.request.lot_id}. Review disclosed vs withheld fields before recording on ${location.host}.`),
    );

    const card = WriteWindow.element("section", "", "panel");
    const dl = document.createElement("dl");
    dl.className = "meta-grid";
    const pairs = [
      ["Lot ID", state.request.lot_id],
      ["Commodity", `${state.request.commodity} (HS ${state.request.hs_code})`],
      ["Net Weight", `${state.request.total_net_kg} kg across ${state.request.plots.length} plots`],
      ["Harvest Window", state.request.harvest_window],
      ["Evidence SHA-256", state.request.evidence_sha256],
      ["Disclosed Fields", "lot_id, commodity, hs_code, harvest_window, total_net_kg, plots_article9_geolocation, evidence_sha256"],
      ["Withheld by Sender", state.request.withheld_fields.join(", ")],
    ];
    for (const [label, val] of pairs) {
      dl.append(WriteWindow.element("dt", label), WriteWindow.element("dd", String(val)));
    }
    card.append(dl);

    const actions = WriteWindow.element("div", "", "actions");
    const confirmBtn = WriteWindow.element("button", "Accept and Record Dossier");
    confirmBtn.type = "button";
    confirmBtn.id = "buyer-confirm-btn";
    const cancelBtn = WriteWindow.element("button", "Cancel", "secondary");
    cancelBtn.type = "button";
    cancelBtn.id = "buyer-cancel-btn";

    confirmBtn.addEventListener("click", () => {
      if (state.done) return;
      state.done = true;
      const receiptId = `HR-${Date.now().toString(36).toUpperCase()}`;
      const receivedAt = new Date().toISOString();
      const disclosedFields = ["lot_id", "commodity", "hs_code", "harvest_window", "total_net_kg", "plots_article9_geolocation", "evidence_sha256"];
      const record = {
        receipt_id: receiptId,
        received_at: receivedAt,
        caller_origin: state.callerOrigin || state.caller,
        lot_id: state.request.lot_id,
        commodity: state.request.commodity,
        hs_code: state.request.hs_code,
        harvest_window: state.request.harvest_window,
        total_net_kg: state.request.total_net_kg,
        plot_count: state.request.plots.length,
        evidence_sha256: state.request.evidence_sha256,
        disclosed_fields: disclosedFields,
        withheld_fields: state.request.withheld_fields,
      };
      state.store.saveDossier(record);
      const doneBox = WriteWindow.element("section", "", "confirmation");
      doneBox.append(
        WriteWindow.element("h2", "Dossier Recorded"),
        WriteWindow.element("p", `Receipt: ${receiptId}`),
        WriteWindow.element("p", `Persisted minimal Article 9 payload in ${location.origin} localStorage.`),
      );
      box.replaceChildren(doneBox);
      resolve({
        ok: true,
        receipt_id: receiptId,
        received_at: receivedAt,
        lot_id: state.request.lot_id,
        plot_count: state.request.plots.length,
        disclosed_fields: disclosedFields,
        withheld_fields: state.request.withheld_fields,
      });
    });

    cancelBtn.addEventListener("click", () => {
      if (state.done) return;
      state.done = true;
      const notice = WriteWindow.element("section", "", "panel");
      notice.append(
        WriteWindow.element("h2", "Cancelled"),
        WriteWindow.element("p", "Nothing was recorded on the buyer origin."),
      );
      box.replaceChildren(notice);
      resolve({
        ok: false,
        reason: "The visitor cancelled in the buyer intake window. Nothing was recorded.",
      });
    });

    actions.append(confirmBtn, cancelBtn);
    box.replaceChildren(intro, card, actions);
    const header = document.createElement("header");
    header.className = "popup-header";
    header.append(WriteWindow.element("span", WriteWindow.SITE_NAME, "scope-tag"));
    document.body.replaceChildren(header, box);
    confirmBtn.focus();
  }

  static addStyles() {
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = new URL("../styles.css", import.meta.url).href;
    document.head.append(sheet);
  }

  static hostOf(origin) {
    try { return new URL(origin).host; } catch { return "another site"; }
  }

  static element(tag, text, className = "") {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    return el;
  }
}

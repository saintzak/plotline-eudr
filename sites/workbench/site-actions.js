import { App } from "./script.js";

class WorkbenchActions {
  static registerActions(actions) {
    actions.register({
      name: "get_lot",
      description: "Read active lot status, total net kg, risk plot references, non-forest shade-tree plot references, evidence SHA-256, and peer links. Never exposes farmer names or prices. Call with {} or optional filter.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          filter: {
            type: "string",
            enum: ["all", "flagged", "excluded"],
            description: "Optional filter for plot list.",
          },
        },
      },
      execute: (args) => App.page.getLot(args || {}),
    });

    actions.register({
      name: "focus_plots",
      description: "Highlight specific plot references on the cooperative workspace view. Call with refs array or {} to highlight flagged plots.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          refs: {
            type: "array",
            maxItems: 50,
            items: { type: "string", maxLength: 32 },
            description: "Plot references to highlight, e.g. [\"P-017\"].",
          },
        },
      },
      execute: (args) => App.page.focusPlots(args || {}),
    });

    actions.register({
      name: "rebalance_lot",
      description: "Exclude flagged plots from the active export lot with undo support so the container meets EUDR readiness. Reversible on the page. Call with exclude_refs array or {} to exclude deforestation_risk plots.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          exclude_refs: {
            type: "array",
            maxItems: 50,
            items: { type: "string", maxLength: 32 },
            description: "Plot references to exclude from the lot.",
          },
        },
      },
      execute: (args) => App.page.rebalanceLot(args || {}),
    });

    actions.register({
      name: "send_dossier",
      description: "Send the minimal Article 9 export lot dossier to the EU buyer origin. The browser always shows a field-by-field disclosure vs withheld confirmation dialog first and opens the buyer confirmation window only after the visitor confirms.",
      effect: "irreversible",
      slyData: {
        reads: ["plot_geometries", "lot_draft"],
        writes: ["last_receipt"],
      },
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          lot_id: {
            type: "string",
            minLength: 1,
            maxLength: 64,
            description: "Lot identifier to disclose, e.g. VN-DL-0412.",
          },
          recipient_note: {
            type: "string",
            maxLength: 160,
            description: "Optional non-PII shipping note.",
          },
        },
      },
      execute: (args, ctx) => App.page.sendDossier(args || {}, ctx || {}),
    });
  }
}

export const registerActions = WorkbenchActions.registerActions;

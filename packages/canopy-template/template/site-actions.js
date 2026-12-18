import { App } from "./script.js";

class EvidenceActions {
  static registerActions(actions) {
    actions.register({
      name: "get_coverage",
      description: "Read the published AOI bounding box, raster sources, licenses, and evidence SHA-256 digest. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => App.page.getCoverage(),
    });

    actions.register({
      name: "explain_verdict",
      description: "Explain deterministic EUDR screening verdict codes (clear, loss_not_forest_2020, deforestation_risk, no_coverage) using convergence of evidence rules. Pass optional code or {} for all codes.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          code: {
            type: "string",
            description: "Optional verdict code such as deforestation_risk or loss_not_forest_2020.",
          },
        },
      },
      execute: (args) => App.page.explainVerdict(args || {}),
    });
  }
}

export const registerActions = EvidenceActions.registerActions;

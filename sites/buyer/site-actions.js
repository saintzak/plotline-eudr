import { App } from "./script.js";

class BuyerActions {
  static registerActions(actions) {
    actions.register({
      name: "get_requirements",
      description: "Read Hanseatic Roasters GmbH's published EUDR intake requirements for HS 0901 coffee: cutoff date, geolocation thresholds, and required vs withheld fields. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => App.page.getRequirements(),
    });
  }
}

export const registerActions = BuyerActions.registerActions;

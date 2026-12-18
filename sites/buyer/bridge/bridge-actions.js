import { DEFAULT_REQUIREMENTS } from "../script.js";
import { WriteWindow } from "./write-window.js";

class BuyerBridgeActions {
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register({
      name: "get_requirements",
      description: "Read published EUDR intake requirements for HS 0901 coffee: cutoff date, geolocation thresholds, and disclosed vs withheld fields.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BuyerBridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: BuyerBridgeActions.getRequirements,
    });
    actions.register(WriteWindow.definition());
  }

  static async getRequirements() {
    try {
      const resp = await fetch(new URL("../requirements.json", import.meta.url).href, { cache: "no-store" });
      if (resp.ok) return await resp.json();
    } catch {
      // Fallback to static copy.
    }
    return DEFAULT_REQUIREMENTS;
  }
}

export const registerActions = BuyerBridgeActions.registerActions;

import { COVERAGE_FALLBACK, VERDICT_CATALOG } from "../script.js";
import { checkPlots, loadIndex } from "../lib/canopy-check.mjs";

let cachedIndexPromise = null;

async function getEvidenceIndex() {
  if (!cachedIndexPromise) {
    const indexUrl = new URL("../evidence/index.json", import.meta.url).href;
    cachedIndexPromise = loadIndex(indexUrl).catch((err) => {
      cachedIndexPromise = null;
      throw err;
    });
  }
  return cachedIndexPromise;
}

class EvidenceBridgeActions {
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register({
      name: "get_coverage",
      description: "Read published AOI coverage metadata, data sources, and evidence SHA-256 digest.",
      effect: "read",
      availability: "bridge",
      callerOrigins: EvidenceBridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: EvidenceBridgeActions.getCoverage,
    });

    actions.register({
      name: "explain_verdict",
      description: "Explain deterministic EUDR verdict codes and why non-forest post-2020 loss differs from deforestation risk.",
      effect: "read",
      availability: "bridge",
      callerOrigins: EvidenceBridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          code: {
            type: "string",
            description: "Optional verdict code to explain.",
          },
        },
      },
      execute: (args) => {
        const code = typeof args?.code === "string" ? args.code.trim() : "";
        if (code && Object.hasOwn(VERDICT_CATALOG, code)) {
          return { ok: true, verdict: VERDICT_CATALOG[code] };
        }
        return { ok: true, verdicts: Object.values(VERDICT_CATALOG) };
      },
    });

    actions.register({
      name: "check_plots",
      description: "Screen smallholder coffee plots against published forest evidence locally in the caller browser bridge without uploading plot data to any server.",
      effect: "read",
      availability: "bridge",
      callerOrigins: EvidenceBridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          plots: {
            type: "array",
            maxItems: 250,
            description: "List of plot descriptors with ref, area_ha, kind (point or polygon), and coordinates.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["ref"],
              properties: {
                ref: { type: "string", maxLength: 64 },
                area_ha: { type: "number", minimum: 0.01, maximum: 5000 },
                kind: { type: "string", enum: ["point", "polygon"] },
                lat: { type: "number", minimum: -90, maximum: 90 },
                lon: { type: "number", minimum: -180, maximum: 180 },
                ring_json: { type: "string", maxLength: 8192 },
              },
            },
          },
        },
      },
      execute: EvidenceBridgeActions.checkPlots,
    });
  }

  static async getCoverage() {
    try {
      const resp = await fetch(new URL("../evidence/index.json", import.meta.url).href, { cache: "no-store" });
      if (resp.ok) {
        return { ...COVERAGE_FALLBACK, ...(await resp.json()), status: "live_raster" };
      }
    } catch {
      // Fallback only if index is unreachable.
    }
    return COVERAGE_FALLBACK;
  }

  static async checkPlots(args) {
    const plots = Array.isArray(args?.plots) ? args.plots : [];
    const index = await getEvidenceIndex();
    const results = checkPlots(index, plots, { cutoffYear: 2020, minPixels: 2 });
    return {
      ok: true,
      aoi_id: index.aoi_id,
      evidenceSha256: index.sha256,
      checked_count: results.length,
      results,
    };
  }
}

export const registerActions = EvidenceBridgeActions.registerActions;

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const SITES = [
  { dir: "sites/workbench", origin: "https://plotline-eudr.pages.dev" },
  { dir: "sites/evidence", origin: "https://plotline-eudr-evidence.pages.dev" },
  { dir: "sites/buyer", origin: "https://plotline-eudr-buyer.pages.dev" },
  { dir: "sites/evidence-lamdong", origin: "https://plotline-eudr-lamdong.pages.dev" },
];

const MAX_INSTRUCTIONS_CHARS = 5000;
const MAX_TOTAL_CHARS = 16000;

function siteActionName(spec) {
  if (!spec || typeof spec.toolbox !== "string" || spec.args?.url) return null;
  return spec.toolbox.startsWith("website_") ? spec.toolbox.slice("website_".length) : null;
}

function namesWebsiteToolbox(network) {
  return (network.config?.tools || []).some((agent) => Boolean(siteActionName(agent)));
}

function agentHasWebsiteTools(ctx, network, spec, websiteToolRefusal) {
  const catalog = ctx.actions?.catalog({ base: ctx.baseOrigin, network: network.name }) || [];
  const actions = new Map(catalog.map((a) => [a.name, a]));
  if (!namesWebsiteToolbox(network)) {
    for (const action of actions.values()) {
      if (!websiteToolRefusal(ctx, action)) return true;
    }
    return false;
  }
  for (const ref of spec?.tools || []) {
    const entry = typeof ref === "string" ? network.getAgentSpec(ref) : null;
    const action = siteActionName(entry);
    if (action && !websiteToolRefusal(ctx, actions.get(action))) return true;
  }
  return false;
}

async function checkSite(site) {
  const siteRoot = path.join(REPO_ROOT, site.dir);
  const runtimeDir = path.join(siteRoot, "runtime");
  const { AgentNetwork } = await import(pathToFileURL(path.join(runtimeDir, "kernel.js")).href);
  const { ActionRegistry, actionContext } = await import(pathToFileURL(path.join(runtimeDir, "actions.js")).href);
  const { agentPresentationContext } = await import(pathToFileURL(path.join(runtimeDir, "cruse.js")).href);
  const { buildToolTable, websiteToolRefusal } = await import(pathToFileURL(path.join(runtimeDir, "runner.js")).href);

  const manifest = JSON.parse(await readFile(path.join(siteRoot, "agent-manifest.json"), "utf8"));
  const registry = new ActionRegistry();

  if (manifest.actions?.module) {
    const actionsPath = path.resolve(siteRoot, manifest.actions.module);
    const mod = await import(pathToFileURL(actionsPath).href);
    const netNames = (manifest.networks || []).map((n) => n.name);
    for (const netName of netNames) {
      mod.registerActions({
        register: (def) => registry.register({ base: site.origin, network: netName }, def),
      });
    }
  }

  const reports = [];
  for (const netEntry of manifest.networks || []) {
    const networkPath = path.resolve(siteRoot, netEntry.hocon);
    const rawConfig = JSON.parse(await readFile(networkPath, "utf8"));
    const network = new AgentNetwork(rawConfig, netEntry.name);
    const frontMan = network.findFrontMan();

    const ctx = {
      network,
      baseOrigin: site.origin,
      displayOrigin: site.origin,
      isTop: true,
      frontMan,
      manifest,
      actions: registry,
      confirmWebsiteActions: async () => true,
      trace: { note: () => {} },
    };

    for (const spec of network.config.tools || []) {
      if (siteActionName(spec) || spec.class || spec.toolbox) continue;
      const instructions = (spec.instructions || "").trim();
      const command = (spec.command || "").trim();

      const catalog = registry.catalog({ base: site.origin, network: netEntry.name });
      const presentationContext = agentPresentationContext(ctx, spec.name);
      const proposalCatalog = catalog.filter((action) => websiteToolRefusal(ctx, action));
      const websiteContext = proposalCatalog.length || (!catalog.length && ctx.isTop)
        ? actionContext(proposalCatalog)
        : !catalog.length ? ""
        : !agentHasWebsiteTools(ctx, network, spec, websiteToolRefusal) ? ""
        : "\nWebsite operations are connected as website_* tools. CRUSE forms remain available to collect missing details in one step. Return an ordinary form without submit.actions; its submitted values arrive as CRUSE interaction data on the next turn. Then call the appropriate website tool using those values. A form submission only supplies answers; checkout still requires the tool's browser confirmation. Do not report a missing integration.\n";

      const context = presentationContext + (presentationContext && ctx.actions ? websiteContext : "");
      const { toolSchemas } = await buildToolTable(ctx, spec, [], null);
      const schemasJson = JSON.stringify(toolSchemas);

      const sysChars = instructions.length + (command ? command.length + 2 : 0) + (context ? context.length + 2 : 0);
      const totalChars = sysChars + schemasJson.length;
      const pass = instructions.length <= MAX_INSTRUCTIONS_CHARS && totalChars <= MAX_TOTAL_CHARS;

      reports.push({
        site: site.dir,
        network: netEntry.name,
        agent: spec.name,
        isFrontMan: spec.name === frontMan,
        instructionsChars: instructions.length,
        contextChars: context.length,
        toolCount: toolSchemas.length,
        schemasChars: schemasJson.length,
        totalChars,
        pass,
      });
    }
  }
  return reports;
}

async function main() {
  const all = [];
  for (const site of SITES) {
    const rows = await checkSite(site);
    all.push(...rows);
  }

  let failed = false;
  for (const row of all) {
    const status = row.pass ? "PASS" : "FAIL";
    const role = row.isFrontMan ? "front_man" : "sub_agent";
    console.log(
      `${status} [${row.site}] ${row.network}/${row.agent} (${role}): `
      + `instructions=${row.instructionsChars}/${MAX_INSTRUCTIONS_CHARS}, `
      + `cruse_ctx=${row.contextChars}, tools=${row.toolCount} schemas=${row.schemasChars}, `
      + `total=${row.totalChars}/${MAX_TOTAL_CHARS}`,
    );
    if (!row.pass) failed = true;
  }

  if (!all.some((r) => r.agent === "lot_steward")) {
    console.error("FAIL: lot_steward agent not found");
    process.exit(1);
  }
  if (failed) {
    process.exit(1);
  }
  console.log("BUDGET_CHECK=PASS");
}

main().catch((err) => {
  console.error("BUDGET_CHECK=FAIL", err);
  process.exit(1);
});

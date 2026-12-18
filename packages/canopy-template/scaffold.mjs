#!/usr/bin/env node
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const PACKAGE_DIR = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_DIR = path.join(PACKAGE_DIR, "template");
const DEFAULT_CHECK_SRC = path.resolve(PACKAGE_DIR, "..", "canopy-check", "index.mjs");

function parseArgs(argv) {
  const opts = {
    out: null,
    evidence: null,
    runtime: null,
    brand: "Plotline Forest Evidence Peer",
    region: null,
    aoiId: null,
    checkLib: DEFAULT_CHECK_SRC,
    compileScript: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--out") opts.out = argv[++i];
    else if (a === "--evidence") opts.evidence = argv[++i];
    else if (a === "--runtime") opts.runtime = argv[++i];
    else if (a === "--brand") opts.brand = argv[++i];
    else if (a === "--region") opts.region = argv[++i];
    else if (a === "--aoi-id") opts.aoiId = argv[++i];
    else if (a === "--check-lib") opts.checkLib = argv[++i];
    else if (a === "--compile-script") opts.compileScript = argv[++i];
  }
  if (!opts.out || !opts.evidence || !opts.runtime) {
    throw new Error(
      "Usage: node scaffold.mjs --out <dir> --evidence <evidence_dir> --runtime <runtime_dir> [--brand <name>] [--region <region>] [--aoi-id <id>] [--compile-script <build_network.mjs>]"
    );
  }
  return opts;
}

const TEXT_EXTENSIONS = new Set([".html", ".js", ".mjs", ".css", ".json", ".hocon", ".txt", ".md"]);

async function copyTemplateRecursive(srcDir, dstDir, tokens) {
  await mkdir(dstDir, { recursive: true });
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      await copyTemplateRecursive(srcPath, dstPath, tokens);
      continue;
    }
    const ext = path.extname(entry.name).toLowerCase();
    if (TEXT_EXTENSIONS.has(ext) || entry.name === "_headers") {
      let text = await readFile(srcPath, "utf8");
      for (const [key, val] of Object.entries(tokens)) {
        text = text.replaceAll(`{{${key}}}`, val);
      }
      await writeFile(dstPath, text, "utf8");
    } else {
      await cp(srcPath, dstPath, { force: true });
    }
  }
}

async function copyIfDifferent(src, dst) {
  const rSrc = path.resolve(src);
  const rDst = path.resolve(dst);
  if (rSrc === rDst) return;
  await mkdir(path.dirname(rDst), { recursive: true });
  await cp(rSrc, rDst, { recursive: true, force: true });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = path.resolve(opts.out);
  const evidenceSrc = path.resolve(opts.evidence);
  const runtimeSrc = path.resolve(opts.runtime);

  const indexMeta = JSON.parse(await readFile(path.join(evidenceSrc, "index.json"), "utf8"));
  const tokens = {
    BRAND: opts.brand,
    REGION: opts.region || indexMeta.region || "Custom Region AOI",
    AOI_ID: opts.aoiId || indexMeta.aoi_id || "custom-aoi-01",
  };

  await copyTemplateRecursive(TEMPLATE_DIR, outDir, tokens);

  const evidenceDst = path.join(outDir, "evidence");
  await mkdir(evidenceDst, { recursive: true });
  for (const filename of ["index.json", "aoi.bin", "basemap.webp", "basemap-meta.json"]) {
    const srcFile = path.join(evidenceSrc, filename);
    if (existsSync(srcFile)) {
      await copyIfDifferent(srcFile, path.join(evidenceDst, filename));
    }
  }

  await copyIfDifferent(path.resolve(opts.checkLib), path.join(outDir, "lib", "canopy-check.mjs"));
  await copyIfDifferent(runtimeSrc, path.join(outDir, "runtime"));

  if (opts.compileScript) {
    const buildScript = path.resolve(opts.compileScript);
    const hoconPath = path.join(outDir, "forest_evidence.hocon");
    const manifestPath = path.join(outDir, "agent-manifest.json");
    const networkPath = path.join(outDir, "forest_evidence.network.json");
    await execFileAsync(process.execPath, [buildScript, hoconPath, "--manifest", manifestPath, "--out", networkPath]);
    await execFileAsync(process.execPath, [buildScript, hoconPath, "--manifest", manifestPath, "--check"]);
  }

  const binStats = await stat(path.join(evidenceDst, "aoi.bin"));
  console.log(JSON.stringify({
    scaffolded: outDir,
    brand: tokens.BRAND,
    aoi_id: tokens.AOI_ID,
    region: tokens.REGION,
    aoi_bin_bytes: binStats.size,
    evidence_sha256: indexMeta.sha256,
    compiled_network: Boolean(opts.compileScript),
  }, null, 2));
}

await main();

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const exts = new Set([".html", ".css", ".js", ".mjs", ".json", ".hocon", ".md", ".yml", ".yaml"]);
const bannedChars = [
  ["em_dash", /\u2014/g],
  ["en_dash", /\u2013/g],
  ["curly_quote", /[\u2018-\u201D]/g],
  ["unicode_ellipsis", /\u2026/g],
  ["emoji", /[\u{1F300}-\u{1FAFF}]/gu],
];

// Build words from fragments so this scanner does not match its own regex string.
const bannedWordList = [
  "seam" + "less",
  "seam" + "lessly",
  "de" + "lve",
  "tape" + "stry",
  "game-" + "changer",
  "revolu" + "tionize",
  "un" + "leash",
  "holi" + "stic",
  "para" + "digm",
  "syner" + "gy",
  "effort" + "less",
  "meticu" + "lously",
  "walking " + "skeleton",
  "verify " + "eur-lex",
  "local " + "baseline",
];
const bannedWords = new RegExp(`\\b(${bannedWordList.join("|")})\\b`, "i");

async function walk(dir) {
  const out = [];
  for (const e of await readdir(path.resolve(dir), { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "runtime" || e.name === ".git") continue;
    const p = path.join(path.resolve(dir), e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (exts.has(path.extname(e.name).toLowerCase())) out.push(p);
  }
  return out;
}

const files = [
  ...(await walk("sites")),
  ...(await walk("packages")),
  ...(await walk("tools")),
  ...(await walk(".github")),
  ...(existsSync(path.resolve("README.md")) ? [path.resolve("README.md")] : []),
];

let findings = 0;
for (const file of files) {
  const lines = (await readFile(file, "utf8")).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    for (const [label, rx] of bannedChars) {
      if (rx.test(lines[i])) {
        findings += 1;
        console.log(`${file}:${i + 1} [${label}] ${lines[i].trim()}`);
      }
      rx.lastIndex = 0;
    }
    if (bannedWords.test(lines[i])) {
      findings += 1;
      console.log(`${file}:${i + 1} [banned_word] ${lines[i].trim()}`);
    }
  }
}

assert.equal(findings, 0, `Slop findings: ${findings}`);
console.log(`SLOP_CHECK=PASS (${files.length} files, 0 findings)`);

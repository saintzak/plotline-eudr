import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const SITES = [
  { name: "workbench", url: "https://plotline-eudr.pages.dev", checkLangs: true },
  { name: "evidence", url: "https://plotline-eudr-evidence.pages.dev", checkLangs: false },
  { name: "buyer", url: "https://plotline-eudr-buyer.pages.dev", checkLangs: false },
  { name: "lamdong", url: "https://plotline-eudr-lamdong.pages.dev", checkLangs: false },
];

const LANGS = ["vi", "de", "es", "fr", "en"];

function findChrome() {
  const candidates = [
    process.env.CHROME,
    process.env.CHROME_PATH,
    path.join(process.env.ProgramFiles || "", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(process.env.LocalAppData || "", "Google", "Chrome", "Application", "chrome.exe"),
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error("Chrome or Chromium executable not found.");
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || []) {
          fn(msg.params || {}, msg.sessionId || null);
        }
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}, sessionId = undefined) {
    const id = ++this.seq;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout on ${method}`));
      }, 25000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    this.ws.close();
  }
}

async function launchChrome() {
  const chromePath = findChrome();
  const profileDir = await mkdtemp(path.join(os.tmpdir(), "plotline-no3p-"));
  const proc = spawn(chromePath, [
    "--headless=new",
    "--no-sandbox",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--window-size=1440,900",
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Chrome launch timeout: ${stderr}`)), 20000);
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });
  return { proc, wsUrl, profileDir };
}

async function main() {
  const { proc, wsUrl, profileDir } = await launchChrome();
  const cdp = new CdpClient(wsUrl);
  try {
    await cdp.ready;
    const { targetInfos } = await cdp.send("Target.getTargets");
    const target = targetInfos.find((t) => t.type === "page");
    assert(target, "Main page target missing");
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });

    let requests = [];
    const errors = [];

    cdp.on("Network.requestWillBeSent", (params, sid) => {
      if (sid === sessionId || !sid) {
        requests.push({ url: params.request.url });
      }
    });
    cdp.on("Runtime.consoleAPICalled", (params) => {
      if (params.type === "error") {
        errors.push((params.args || []).map((a) => a.value ?? a.description ?? "").join(" "));
      }
    });
    cdp.on("Runtime.exceptionThrown", (params) => {
      errors.push(params.exceptionDetails?.text || "Runtime exception");
    });

    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Network.enable", {}, sessionId);

    const evalJs = async (expression) => {
      const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "JS error");
      return r.result?.value;
    };

    const waitFor = async (expression, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await evalJs(expression)) return;
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(`Wait timeout: ${expression}`);
    };

    for (const site of SITES) {
      requests = [];
      const expectedOrigin = new URL(site.url).origin;
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
      await cdp.send("Page.navigate", { url: site.url }, sessionId);
      await waitFor("Boolean(document.querySelector('#ns-key') && document.querySelector('#lang-switcher'))");
      await new Promise((r) => setTimeout(r, 5000));

      const external = requests.filter((r) => {
        if (r.url.startsWith("data:") || r.url.startsWith("blob:")) return false;
        return new URL(r.url).origin !== expectedOrigin;
      });
      assert.equal(external.length, 0, `${site.name} made third-party requests: ${JSON.stringify(external)}`);

      const initialLang = await evalJs("document.documentElement.lang");
      assert.equal(initialLang, "en", `${site.name} default language must be en, got ${initialLang}`);

      const deskOverflow = await evalJs("({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })");
      assert(deskOverflow.sw <= deskOverflow.iw, `${site.name} desktop overflow: ${JSON.stringify(deskOverflow)}`);

      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);
      await new Promise((r) => setTimeout(r, 300));
      const mobOverflow = await evalJs("({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })");
      assert(mobOverflow.sw <= mobOverflow.iw, `${site.name} mobile overflow: ${JSON.stringify(mobOverflow)}`);

      if (site.checkLangs) {
        for (const code of LANGS) {
          await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
          await evalJs(`document.querySelector('#lang-switcher button[data-lang="${code}"]').click()`);
          await waitFor(`document.documentElement.lang === "${code}"`, 3000);
          const dOv = await evalJs("({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })");
          assert(dOv.sw <= dOv.iw, `Workbench ${code} desktop overflow: ${JSON.stringify(dOv)}`);

          await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);
          await new Promise((r) => setTimeout(r, 150));
          const mOv = await evalJs("({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })");
          assert(mOv.sw <= mOv.iw, `Workbench ${code} mobile overflow: ${JSON.stringify(mOv)}`);
        }

        await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
        await evalJs("document.querySelector('#btn-sample-geojson').click()");
        await waitFor("!document.querySelector('#oob-strip').hidden", 4000);
        const oobTxt = await evalJs("document.querySelector('#oob-strip').textContent");
        assert(oobTxt.includes("GEO-04"), `Missing GEO-04 in outside-AOI strip: ${oobTxt}`);
        await evalJs("document.querySelector('#btn-reset-lot').click()");
        await waitFor("document.querySelector('#oob-strip').hidden", 4000);
      }

      console.log(`PASS [${site.name}] 0 third-party requests (${requests.length} same-origin), desktop/mobile overflow-free`);
    }

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
    await cdp.send("Page.navigate", { url: SITES[0].url }, sessionId);
    await waitFor("Boolean(document.querySelector('#ns-key') && document.querySelector('#insp-verdict')?.textContent !== 'Deforestation risk' || Boolean(document.querySelector('#ns-key') && document.querySelector('#lot-meta') && !document.querySelector('#lot-meta').textContent.includes('Loading')))");
    await evalJs(`document.querySelector('#lang-switcher button[data-lang="vi"]').click()`);
    await waitFor('document.documentElement.lang === "vi"', 5000);
    const evHref = await evalJs('document.querySelector("#nav-evidence")?.href || ""');
    const buyHref = await evalJs('document.querySelector("#nav-buyer")?.href || ""');
    assert(evHref.includes("lang=vi") && buyHref.includes("lang=vi"), `Nav links missing ?lang=vi: ev=${evHref} buyer=${buyHref}`);
    await cdp.send("Page.navigate", { url: evHref }, sessionId);
    await waitFor('document.documentElement.lang === "vi" && document.querySelector("#m-total")?.textContent !== "-"', 10000);
    await cdp.send("Page.navigate", { url: buyHref }, sessionId);
    await waitFor('document.documentElement.lang === "vi" && !document.querySelector("#req-reg")?.textContent?.includes("Loading")', 10000);
    console.log("PASS [i18n-nav] ?lang=vi propagated across Workbench -> Evidence -> Buyer");

    assert.equal(errors.length, 0, `Console errors observed: ${JSON.stringify(errors)}`);
    console.log("NO_THIRD_PARTY=PASS");
  } finally {
    cdp.close();
    proc.kill();
    await new Promise((r) => setTimeout(r, 400));
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
}

await main();

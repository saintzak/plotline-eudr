import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const WORKBENCH_URL = process.argv[2] || "https://plotline-eudr.pages.dev";
const ALLOWED_ROUTER_ORIGIN = "https://api.otari.ai";
const CANARY_TOKEN = "canary1111222233334444555566667777";
const SYNTHETIC_KEY = `otk_${CANARY_TOKEN}`;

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
  const profileDir = await mkdtemp(path.join(os.tmpdir(), "plotline-canary-"));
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

    const observedRequests = [];
    let frameLoads = 0;
    cdp.on("Page.loadEventFired", (_p, sid) => {
      if (sid === sessionId || !sid) frameLoads += 1;
    });
    cdp.on("Network.requestWillBeSent", (params, sid) => {
      if (sid === sessionId || !sid) {
        observedRequests.push({
          url: params.request.url,
          method: params.request.method,
          headers: JSON.stringify(params.request.headers || {}),
          postData: params.request.postData || "",
        });
      }
    });

    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Network.enable", {}, sessionId);

    const evalJs = async (expression) => {
      const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "JS error");
      return r.result?.value;
    };

    const waitFor = async (fn, timeoutMs = 15000, label = "condition") => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          if (await fn()) return;
        } catch {
          // Ignore transient execution context loss across location.reload().
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(`Wait timeout: ${label}`);
    };

    await cdp.send("Page.navigate", { url: WORKBENCH_URL }, sessionId);
    await waitFor(
      () => evalJs("Boolean(document.querySelector('#ns-key') && document.querySelector('#ns-apply') && document.querySelector('#ns-input') && document.querySelector('#ns-send'))"),
      15000,
      "initial assistant mount",
    );

    const loadsBeforeApply = frameLoads;
    await evalJs(`(() => {
      const keyInput = document.querySelector('#ns-key');
      keyInput.value = ${JSON.stringify(SYNTHETIC_KEY)};
      keyInput.dispatchEvent(new Event('input', { bubbles: true }));
      keyInput.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#ns-apply').click();
      return true;
    })()`);

    await waitFor(() => frameLoads > loadsBeforeApply, 15000, "page reload after Save and start");
    await waitFor(
      () => evalJs("document.querySelector('#assistant-status')?.textContent === 'Assistant connected to this page.' && Boolean(document.querySelector('#ns-input'))"),
      15000,
      "post-reload assistant ready",
    );

    await evalJs(`(() => {
      const msg = document.querySelector('#ns-input');
      msg.value = 'List lot status cleanly';
      msg.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#ns-send').click();
      return true;
    })()`);

    await new Promise((r) => setTimeout(r, 6000));

    const canaryRequests = observedRequests.filter((r) =>
      r.url.includes(CANARY_TOKEN) || r.headers.includes(CANARY_TOKEN) || r.postData.includes(CANARY_TOKEN)
    );
    assert(canaryRequests.length >= 1, "Expected at least 1 model request carrying the entered BYOK canary key");

    for (const req of canaryRequests) {
      const origin = new URL(req.url).origin;
      assert.equal(origin, ALLOWED_ROUTER_ORIGIN, `Canary key sent to unexpected origin ${origin}`);
      assert(!req.url.includes(CANARY_TOKEN), "Canary key leaked into request URL query string");
    }

    const cookies = await evalJs("document.cookie");
    assert(!cookies.includes(CANARY_TOKEN), "Canary key leaked into document.cookie");

    console.log(`PASS: ${canaryRequests.length} model request(s) sent canary strictly in headers to ${ALLOWED_ROUTER_ORIGIN}, zero leaks.`);
    console.log("KEY_CANARY=PASS");
  } finally {
    cdp.close();
    proc.kill();
    await new Promise((r) => setTimeout(r, 400));
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
}

await main();

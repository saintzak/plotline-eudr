import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const WORKBENCH_URL = process.argv[2] || "https://plotline-eudr.pages.dev";
const EVIDENCE_ORIGIN = "https://plotline-eudr-evidence.pages.dev";
const BUYER_ORIGIN = "https://plotline-eudr-buyer.pages.dev";
const ALLOWED_INITIAL_ORIGIN = new URL(WORKBENCH_URL).origin;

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
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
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
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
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

  send(method, params = {}, sessionId = undefined, timeoutMs = 30000) {
    const id = ++this.seq;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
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
  const profileDir = await mkdtemp(path.join(os.tmpdir(), "plotline-g2-"));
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
    const timer = setTimeout(() => reject(new Error(`Chrome startup timeout: ${stderr}`)), 20000);
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });
  return { proc, wsUrl, profileDir };
}

async function evalJs(cdp, sessionId, expression) {
  const res = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }, sessionId);
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.text || "JS evaluation error");
  }
  return res.result?.value;
}

async function waitFor(fn, timeoutMs = 15000, stepMs = 150, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs} ms`);
}

async function clickSelector(cdp, sessionId, selector, { allowCloseOnRelease = false } = {}) {
  const rect = await evalJs(cdp, sessionId, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
  })()`);
  if (!rect || rect.width === 0 || rect.height === 0) {
    throw new Error(`Element not clickable: ${selector}`);
  }
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y }, sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 }, sessionId);
  if (allowCloseOnRelease) {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 }, sessionId, 3000).catch(() => {});
  } else {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 }, sessionId);
  }
}

async function pressEscape(cdp, sessionId) {
  await cdp.send("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27,
  }, sessionId);
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27,
  }, sessionId);
}

async function main() {
  const { proc, wsUrl, profileDir } = await launchChrome();
  const cdp = new CdpClient(wsUrl);
  try {
    await cdp.ready;
    const { targetInfos } = await cdp.send("Target.getTargets");
    const mainTarget = targetInfos.find((t) => t.type === "page");
    assert(mainTarget, "Main page target missing");

    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: mainTarget.targetId, flatten: true });
    await cdp.send("Target.setDiscoverTargets", { discover: true });

    const seenRequests = [];
    const createdTargets = [];
    const consoleErrors = [];
    const uncaughtExceptions = [];

    cdp.on("Target.targetCreated", (params) => {
      createdTargets.push(params.targetInfo);
    });
    cdp.on("Network.requestWillBeSent", (params, sid) => {
      if (sid === sessionId || !sid) {
        seenRequests.push({ url: params.request.url, method: params.request.method, at: Date.now() });
      }
    });
    cdp.on("Runtime.consoleAPICalled", (params, sid) => {
      if (params.type === "error") {
        const text = (params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        consoleErrors.push({ sid, text });
      }
    });
    cdp.on("Runtime.exceptionThrown", (params, sid) => {
      const desc = params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || "exception";
      uncaughtExceptions.push({ sid, desc });
    });

    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Network.enable", {}, sessionId);

    console.log(`1. Loading ${WORKBENCH_URL} with no key...`);
    await cdp.send("Page.navigate", { url: WORKBENCH_URL }, sessionId);
    await waitFor(
      () => evalJs(cdp, sessionId, "Boolean(document.querySelector('#ns-key') && document.querySelector('#lot-status-banner') && document.querySelectorAll('.plot-tile').length >= 2)"),
      15000,
      200,
      "initial workbench render"
    );

    await new Promise((r) => setTimeout(r, 10000));
    const thirdPartyOnLoad = seenRequests.filter((r) => {
      if (r.url.startsWith("data:") || r.url.startsWith("blob:")) return false;
      return new URL(r.url).origin !== ALLOWED_INITIAL_ORIGIN;
    });
    assert.equal(thirdPartyOnLoad.length, 0, `Unexpected third-party requests on load: ${JSON.stringify(thirdPartyOnLoad)}`);
    console.log(`   PASS: 0 third-party/peer requests during 10s initial load (${seenRequests.length} same-origin requests).`);

    await evalJs(cdp, sessionId, `(() => {
      window.__g2PostMessages = [];
      const orig = window.postMessage.bind(window);
      window.postMessage = function (...args) {
        window.__g2PostMessages.push({ targetOrigin: args[1] || null });
        return orig(...args);
      };
      return true;
    })()`);

    console.log("2. Testing Evidence Peer consent Decline (0 requests to evidence origin)...");
    const reqCountBeforeDecline = seenRequests.length;
    await clickSelector(cdp, sessionId, "#btn-reverify");
    await waitFor(
      () => evalJs(cdp, sessionId, 'Boolean(document.querySelector("#ns-msgs .ns-consent [data-d=\\"decline\\"]"))'),
      8000,
      100,
      "consent card decline button"
    );
    await clickSelector(cdp, sessionId, '#ns-msgs .ns-consent [data-d="decline"]');
    await new Promise((r) => setTimeout(r, 2000));
    const evidenceAfterDecline = seenRequests.slice(reqCountBeforeDecline).filter((r) => r.url.startsWith(EVIDENCE_ORIGIN));
    assert.equal(evidenceAfterDecline.length, 0, `Evidence origin contacted after Decline: ${JSON.stringify(evidenceAfterDecline)}`);
    console.log("   PASS: 0 requests to evidence origin when visitor clicks Decline.");

    console.log("3. Testing Evidence Peer consent Allow (iframe bridge check_plots)...");
    const reqCountBeforeAllow = seenRequests.length;
    await clickSelector(cdp, sessionId, "#btn-reverify");
    await waitFor(
      () => evalJs(cdp, sessionId, 'Boolean(document.querySelector("#ns-msgs .ns-consent [data-d=\\"allow\\"]"))'),
      8000,
      100,
      "consent card allow button"
    );
    await clickSelector(cdp, sessionId, '#ns-msgs .ns-consent [data-d="allow"]');
    const liveVerify = await waitFor(
      () => evalJs(cdp, sessionId, `(() => {
        const el = document.querySelector("#evidence-stamp");
        if (!el || el.dataset.evidenceVerified !== "live") return null;
        const tiles = Array.from(document.querySelectorAll(".plot-tile"));
        const counts = { clear: 0, risk: 0, amber: 0, total: tiles.length };
        for (const t of tiles) {
          if (t.classList.contains("risk")) counts.risk += 1;
          else if (t.classList.contains("amber")) counts.amber += 1;
          else counts.clear += 1;
        }
        return { text: el.textContent, counts };
      })()`),
      20000,
      200,
      "evidence bridge live check_plots completion"
    );
    const bridgeRequests = seenRequests.slice(reqCountBeforeAllow).filter((r) => r.url.startsWith(EVIDENCE_ORIGIN));
    assert(bridgeRequests.length >= 1, "Expected cross-origin iframe request to evidence origin after Allow");
    assert(liveVerify.counts.risk >= 1, `Expected >=1 deforestation_risk plot, got ${JSON.stringify(liveVerify.counts)}`);
    assert(liveVerify.counts.amber >= 2, `Expected >=2 loss_not_forest_2020 plots, got ${JSON.stringify(liveVerify.counts)}`);
    assert(liveVerify.counts.clear >= 40, `Expected >=40 clear plots, got ${JSON.stringify(liveVerify.counts)}`);
    console.log(`   PASS: ${liveVerify.text} | counts=${JSON.stringify(liveVerify.counts)}`);

    console.log("4. Testing BLOCKED-state Send guard (0 dialogs, 0 popups, 0 buyer requests)...");
    const targetsBeforeBlockedSend = createdTargets.length;
    const reqsBeforeBlockedSend = seenRequests.length;
    await clickSelector(cdp, sessionId, "#btn-send-dossier");
    await new Promise((r) => setTimeout(r, 700));
    const blockedDialogOpen = await evalJs(cdp, sessionId, "Boolean(document.querySelector('dialog.assistant-review[open]'))");
    assert.equal(blockedDialogOpen, false, "Review dialog must not open manually while lot is BLOCKED");
    const blockedHint = await evalJs(cdp, sessionId, 'document.querySelector("#blocked-hint")?.textContent || ""');
    assert(blockedHint.toLowerCase().includes("rebalance first"), `Missing rebalance-first banner hint: ${blockedHint}`);
    const buyerReqsWhileBlocked = seenRequests.slice(reqsBeforeBlockedSend).filter((r) => r.url.startsWith(BUYER_ORIGIN));
    assert.equal(buyerReqsWhileBlocked.length, 0, `Buyer origin contacted while BLOCKED: ${JSON.stringify(buyerReqsWhileBlocked)}`);
    const newTargetsWhileBlocked = createdTargets.slice(targetsBeforeBlockedSend).filter((t) => t.type === "page");
    assert.equal(newTargetsWhileBlocked.length, 0, `Popup opened while BLOCKED: ${JSON.stringify(newTargetsWhileBlocked)}`);
    console.log(`   PASS: Blocked send stayed local with banner hint: "${blockedHint}"`);

    console.log("5. Rebalancing lot -> Escape abort -> Confirm -> Buyer write-window -> Ledger persistence...");
    console.log("   5a. Clicking #btn-rebalance...");
    await clickSelector(cdp, sessionId, "#btn-rebalance");
    await waitFor(
      () => evalJs(cdp, sessionId, 'document.querySelector("#banner-state")?.textContent === "READY"'),
      5000,
      100,
      "READY banner after rebalance"
    );

    console.log("   5b. Testing READY-state Send Dossier -> Escape abort...");
    const targetsBeforeEscape = createdTargets.length;
    const postMsgBeforeEscape = await evalJs(cdp, sessionId, "window.__g2PostMessages.length");
    await clickSelector(cdp, sessionId, "#btn-send-dossier");
    await waitFor(
      () => evalJs(cdp, sessionId, "Boolean(document.querySelector('dialog.assistant-review[open]'))"),
      5000,
      100,
      "send_dossier review dialog"
    );
    await pressEscape(cdp, sessionId);
    await new Promise((r) => setTimeout(r, 800));
    const dialogStillOpen = await evalJs(cdp, sessionId, "Boolean(document.querySelector('dialog.assistant-review[open]'))");
    assert.equal(dialogStillOpen, false, "Review dialog stayed open after Escape");
    const newTargetsEscape = createdTargets.slice(targetsBeforeEscape).filter((t) => t.type === "page");
    assert.equal(newTargetsEscape.length, 0, `Popup opened on Escape: ${JSON.stringify(newTargetsEscape)}`);
    const postMsgAfterEscape = await evalJs(cdp, sessionId, "window.__g2PostMessages.length");
    assert.equal(postMsgAfterEscape, postMsgBeforeEscape, "postMessage called during Escape abort");
    const ledgerCountEscape = await evalJs(cdp, sessionId, "document.querySelectorAll('#ledger-list .ledger-entry').length");
    assert.equal(ledgerCountEscape, 0, "Ledger mutated after Escape");
    console.log("   PASS: Escape closed dialog with 0 popups, 0 postMessage calls, and 0 ledger mutations.");

    console.log("   5c. Clicking #btn-send-dossier again to confirm...");
    await clickSelector(cdp, sessionId, "#btn-send-dossier");
    await waitFor(
      () => evalJs(cdp, sessionId, "Boolean(document.querySelector('dialog.assistant-review[open]'))"),
      5000,
      100,
      "send_dossier review dialog for confirm"
    );
    console.log("   5d. Clicking Confirm in review dialog...");
    await clickSelector(cdp, sessionId, "dialog.assistant-review button:not(.assistant-decline)", { allowCloseOnRelease: true });

    const popupTarget = await waitFor(async () => {
      const { targetInfos: targets } = await cdp.send("Target.getTargets");
      return targets.find((t) => t.type === "page" && t.targetId !== mainTarget.targetId && t.url.startsWith(BUYER_ORIGIN)) || null;
    }, 15000, 150, "buyer popup navigation");
    console.log(`   5e. Popup target navigated: ${popupTarget.url}`);

    const { sessionId: popupSid } = await cdp.send("Target.attachToTarget", { targetId: popupTarget.targetId, flatten: true });
    await cdp.send("Runtime.enable", {}, popupSid);
    await cdp.send("Page.enable", {}, popupSid);

    await waitFor(
      () => evalJs(cdp, popupSid, "Boolean(document.querySelector('#buyer-confirm-btn'))"),
      15000,
      150,
      "buyer write-window #buyer-confirm-btn"
    );
    const popupBodyText = await evalJs(cdp, popupSid, "document.body.innerText");
    assert(popupBodyText.includes("VN-DL-0412"), "Buyer popup missing lot ID");
    assert(popupBodyText.includes("farmer_roster"), "Buyer popup missing withheld fields notice");
    console.log("   5f. Clicking #buyer-confirm-btn inside buyer popup...");
    await clickSelector(cdp, popupSid, "#buyer-confirm-btn", { allowCloseOnRelease: true });
    await cdp.send("Target.activateTarget", { targetId: mainTarget.targetId }).catch(() => {});

    const ledgerText = await waitFor(
      () => evalJs(cdp, sessionId, 'document.querySelector("#ledger-list .ledger-entry")?.textContent || null'),
      15000,
      150,
      "workbench disclosure ledger receipt"
    );
    assert(ledgerText.includes(BUYER_ORIGIN) && ledgerText.includes("VN-DL-0412"), `Unexpected ledger entry: ${ledgerText}`);
    console.log(`   PASS: Workbench Disclosure Ledger recorded: ${ledgerText}`);

    console.log("6. Navigating to Buyer Origin directly to verify persisted dossier...");
    await cdp.send("Page.navigate", { url: BUYER_ORIGIN }, sessionId);
    const buyerCardText = await waitFor(
      () => evalJs(cdp, sessionId, 'document.querySelector("#dossier-list .dossier-card")?.textContent || null'),
      15000,
      200,
      "buyer origin persisted dossier card"
    );
    assert(buyerCardText.includes("VN-DL-0412"), "Buyer dossier card missing lot ID");
    assert(!buyerCardText.includes("Grower F-0") && !buyerCardText.includes("H'Hen") && !buyerCardText.includes("Nguyen Van Minh"), "LEAK DETECTED: private farmer name on buyer origin!");
    assert(!buyerCardText.includes("114500"), "LEAK DETECTED: farmgate price on buyer origin!");
    assert.equal(consoleErrors.length, 0, `Console errors observed: ${JSON.stringify(consoleErrors)}`);
    assert.equal(uncaughtExceptions.length, 0, `Uncaught exceptions observed: ${JSON.stringify(uncaughtExceptions)}`);
    console.log("   PASS: Buyer origin displays minimal persisted dossier with zero farmer PII/prices and 0 console errors.");
    console.log("GATE_G2=PASS");
  } finally {
    cdp.close();
    proc.kill();
    await new Promise((r) => setTimeout(r, 500));
    await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  }
}

await main();

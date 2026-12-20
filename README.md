# Plotline + `@canopy-peer`

**Plotline** is a browser-first federated Open Agentic Web application for EU Deforestation Regulation (EUDR) lot readiness and minimal Article 9 disclosure in Vietnamese Robusta coffee supply chains, paired with **`@canopy-peer/*`** (local workspace packages under `packages/canopy-*`, not yet published on npm), an open-source toolchain that builds a standalone, zero-server satellite evidence peer in ~32 s locally (static CDN deployment separate).

![Plotline and canopy-peer overview](./docs/images/plotline-cover-3x2.png)

## Why This Exists

From **30 December 2026**, medium and large EU operators placing coffee (`HS 0901`) on the EU market under **Regulation (EU) 2023/1115** (as amended by Regulation (EU) 2025/2650) must trace shipments back to plot-level geolocation coordinates (`<= 4 ha` point or `> 4 ha` polygon) and verify zero post-2020 deforestation (`2020-12-31` cutoff).

Two operational constraints complicate cooperative compliance:
1. **Container-level blocks & agroforestry loss ambiguity:** One overlapping plot can block an entire ~19-tonne export container, and raw tree-cover loss maps combine forest clearing with non-forest shade-tree pruning or coffee replanting unless intersected with a December 31, 2020 baseline forest mask (JRC GFC2020).
2. **Data exposure in hosted upload tools:** Uploading full cooperative spreadsheets to external screening servers exposes grower rosters, phone numbers, national IDs, and VND farmgate prices that are not required for EU importer Article 9 verification.

Even under **Commission Implementing Regulation (EU) 2025/1093**, which lists Viet Nam in the **low-risk** tier (allowing simplified due diligence under Article 13 when no risk indicator appears), Article 9 plot geolocation remains mandatory and credible risk signals still trigger full Article 10-11 review or exclusion.

Plotline keeps all farmer records, prices, and plot polygons strictly inside the visitor's browser, executing satellite convergence checks locally and transmitting only minimized Article 9 fields across an origin-isolated buyer write window.

## Live Production Sites (Open Agentic Web MVP 0.3+)

| Role | Live URL | Network & Accent |
| --- | --- | --- |
| **1. Cooperative Workbench** | https://plotline-eudr.pages.dev | `lot_passport` (`lot_steward`, Forest Green `#184a37`) |
| **2. Dak Lak Forest Evidence Peer** | https://plotline-eudr-evidence.pages.dev | `forest_evidence` (`vn-dak-lak-east-01`, Slate-Teal `#155e75`) |
| **3. EU Buyer Intake Portal** | https://plotline-eudr-buyer.pages.dev | `buyer_intake` (`Hanseatic Roasters`, Cobalt Navy `#1b4670`) |
| **4. Standalone 2nd Region Peer (Lam Dong)** | https://plotline-eudr-lamdong.pages.dev | `forest_evidence` (`vn-lam-dong-01`, outside `allowed_peers`) |

All four sites support **5 languages** (`EN`, `VI`, `DE`, `ES`, `FR`) with cross-origin `?lang=` link propagation and locale-aware number formatting, and deliver full interactive functionality even before an AI provider key is connected.

## Interface Previews

![Plotline Cooperative Workbench EN 1440x900](./docs/images/workbench-desktop-en.png)

Cooperative Workbench (`https://plotline-eudr.pages.dev`): live Sentinel-2 L2A composite (`12.6900 N`), 4-cell pixel matrix (`SAMPLED / FOREST 2020 / LOSS >2020 / OVERLAP`), local-only Cooperative Record vault, and right-rail Lot Steward copilot.

![German disclosure confirmation modal](./docs/images/workbench-desktop-de-dialog.png)

Two-column disclosure modal (German view) separating minimal Article 9 fields sent to Hanseatic Roasters GmbH from the four withheld cooperative keys before opening the buyer confirmation popup.

![Lam Dong Bao Loc standalone evidence peer](./docs/images/lamdong-desktop.png)

Standalone second-region evidence peer (`https://plotline-eudr-lamdong.pages.dev`) built via `packages/canopy-*` for the Bao Loc Highlands in Lam Dong Province, kept outside the Workbench `allowed_peers` list.

## Federated Trust & Privacy Architecture

```text
+-----------------------------------------------------------------------------+
| VISITOR BROWSER (plotline-eudr.pages.dev)                                   |
|                                                                             |
|  [Private Cooperative Memory]         [Lot Screening State]                 |
|  - Grower codes (F-01..F-12)          - 47 plots (19,560 kg total)          |
|  - Phones & VND farmgate prices  -->  - P-017 Risk blocks container         |
|  - Internal margin notes              - P-009 / P-031 Agroforestry kept     |
|    (NEVER leaves origin)              - Rebalance -> 19,080 kg READY (106%) |
+---------+---------------------------------------+---------------------------+
          |                                       |
          | (1) User Allow on Consent Card        | (2) User Confirm in Review
          |     checks 47 geometries locally      |     Dialog -> Popup Window
          v                                       v
+-----------------------------------+   +-------------------------------------+
| plotline-eudr-evidence.pages.dev  |   | plotline-eudr-buyer.pages.dev       |
| - Cross-origin ActionBridge       |   | - WriteWindow + additionalProperties|
| - Offline-packed 129,960 px tile  |   |   false + FORBIDDEN_KEYS guard      |
| - @canopy-peer/check (zero upload)|   | - Stores ONLY minimized Art. 9 JSON |
| - SHA-256 verified binary index   |   |   & returns Receipt ID (HR-...)     |
+-----------------------------------+   +-------------------------------------+
```

- **BYOK Isolation:** The visitor's API key (Otari `otk_...` or OpenRouter `sk-or-v1-...`) is held in browser settings and sent strictly in headers to the selected model router, never to peer sites or analytics endpoints (`0` third-party requests verified by CDP network trace). In `AI model settings`, visitors can use 1-click **Connect with Otari** (default router `https://api.otari.ai/api/v1` used by Stage 1 conformance), 1-click **Connect with OpenRouter** (`google/gemma-4-31b-it:free` free tier for zero-cost live testing), or any OpenAI-compatible CORS-enabled endpoint.
- **Explicit Consent Gates:** Every partner agent call and cross-origin bridge action requires an explicit user consent card (`Allow` / `Decline`); the irreversible `send_dossier` step opens a two-column review modal (Disclosed vs Withheld) followed by the buyer's own popup confirmation window (`Escape` aborts with zero popups, zero `postMessage` calls, and zero ledger mutations).
- **Reference Runtime Integrity:** The official `sites/*/runtime/` bundle is unmodified (`R1` passes cleanly on all 4 sites).

## Reusable Workspace Packages (`packages/canopy-*`)

*Note: `packages/canopy-*` are currently runnable local Node 22+ workspace packages (not yet published to the npm registry).*

1. **`packages/canopy-check` (`@canopy-peer/check`)**: Dependency-free browser & Node.js EUDR verifier. Decodes packed uint8 AOI tiles (`bit7 = JRC GFC2020`, `bits 0-4 = Hansen GFC loss year`), performs even-odd ray-casting on `> 4 ha` polygons with interior holes, equal-area buffer sampling on `<= 4 ha` points, and verifies SHA-256 integrity on every tile load.
2. **`packages/canopy-build` (`@canopy-peer/build`)**: Node CLI reading public cloud-optimized GeoTIFFs (COGs) via HTTP range requests and STAC search:
   - `build.mjs`: crops JRC GFC2020 V4 (`10 m`) + Hansen GFC 2025 v1.13 (`30 m`) directly from public sources without downloading multi-gigabyte archives.
   - `basemap.mjs`: fetches cloudless Sentinel-2 L2A scenes from Element84 Earth Search STAC, projects UTM strips cleanly to WGS84, and writes lightweight WebP imagery.
3. **`packages/canopy-template` (`@canopy-peer/template`)**: Generates a complete static Open Agentic Web site (`index.html`, localized 5-language UI, browser ActionBridge, `forest_evidence.hocon`, and network compiler integration) ready for Cloudflare Pages or any CDN host.

### Prerequisites & Pinned Upstream Setup

`_upstream/` is excluded from Git commits. Clone the official Open Agentic Web repository at the pinned revision before running the scaffold compiler or official Stage 1 conformance checker:

```powershell
git clone https://github.com/cognizant-ai-labs/agentic-web _upstream
git -C _upstream checkout 0cd82ff6903be79df42efb6abe1b42741f71594b
```

### Measured 2nd-Region Build Proof (`vn-lam-dong-01`)

To verify reusability outside Dak Lak, we ran the 3 CLI commands on the **Lam Dong (Bao Loc Highlands)** coffee corridor (`107.76,11.57,107.85,11.66`, which covers out-of-AOI sample point `GEO-04` at `11.614825, 107.805412`):

```powershell
# 1. Crop JRC 2020 + Hansen post-2020 loss rasters (16.53s)
node packages/canopy-build/build.mjs `
  --bbox 107.76,11.57,107.85,11.66 `
  --out sites/evidence-lamdong/evidence `
  --aoi-id vn-lam-dong-01 `
  --region "Lam Dong Province, Viet Nam (Bao Loc Highlands)"

# 2. Fetch Sentinel-2 L2A scene via Earth Search STAC (15.10s)
node packages/canopy-build/basemap.mjs `
  --index sites/evidence-lamdong/evidence/index.json `
  --out sites/evidence-lamdong/evidence `
  --auto-stac --scale 2 --basemap-file basemap.webp --no-overlay

# 3. Scaffold complete agentic site + compile HOCON network (0.54s)
node packages/canopy-template/scaffold.mjs `
  --out sites/evidence-lamdong `
  --evidence sites/evidence-lamdong/evidence `
  --runtime sites/evidence/runtime `
  --brand "Lam Dong Forest Evidence Peer" `
  --region "Lam Dong Province, Viet Nam (Bao Loc Highlands)" `
  --aoi-id vn-lam-dong-01 `
  --compile-script _upstream/skills/agentify-website/scripts/build_network.mjs
```

- **Total wall-clock build time:** `32.17s` (`16.53s + 15.10s + 0.54s`; static Cloudflare Pages deployment run separately)
- **Output:** `129,600`-byte packed raster (`360x360`, `sha256: d9c88b3dc4e55b1b658898494b6f5785dfd01883c92561705fe0b940954f8f00`, `forest2020=3,263 px`, `risk=421 px`, `non_forest_loss=1,390 px`), Sentinel-2 scene `S2B_48PZT_20261122_0_L2A` (`3.74%` cloud), live at https://plotline-eudr-lamdong.pages.dev.

## Verification & Conformance Commands

Requirements: Node.js 22+ and headless Chrome/Chromium for live browser suites.

```powershell
# Unit, real-raster, SHA-256 tamper, 2nd-region GEO-04, and private-fields contract tests
node --test packages/canopy-check/test/check.test.mjs

# Prompt & schema token budget checks across all compiled HOCON networks
node tools/budget-check.mjs

# Zero AI-slop punctuation and copy check across code, workflows, and README.md
node tools/slop-check.mjs

# Live cross-origin verification (0 third-party calls, BLOCKED-send guard, bridge allow/decline, buyer ledger)
node tools/verify-g2.mjs https://plotline-eudr.pages.dev
node tools/no-third-party.mjs
node tools/key-canary.mjs

# Official Open Agentic Web Stage 1 conformance checker
$env:CONFORMANCE_OTARI_API_KEY="<your-otari-key>"
node _upstream/conformance/check_site.mjs https://plotline-eudr.pages.dev
node _upstream/conformance/check_site.mjs https://plotline-eudr-evidence.pages.dev
node _upstream/conformance/check_site.mjs https://plotline-eudr-buyer.pages.dev
node _upstream/conformance/check_site.mjs https://plotline-eudr-lamdong.pages.dev
```

## Prior Work & Architectural Differentiation

Plotline builds alongside existing open deforestation monitoring systems rather than replacing their global datasets:
- **FAO Open Foris Whisp & Earth Map:** Whisp establishes convergence-of-evidence analysis combining JRC forest baselines and global tree-cover loss datasets across submitted geometries. Plotline takes the convergence concept and runs it client-side inside static browser pages over compact SHA-256 verified binary tiles with zero user-row uploads.
- **Global Forest Watch (GFW):** GFW provides rich interactive cloud analysis and deforestation alerts through hosted APIs. Plotline trades global dynamic querying for $0 static CDN hosting, deterministic browser execution of `@canopy-peer/check`, strict isolation of grower PII/VND prices, and Open Agentic Web 0.3 machine-callable peer actions with visitor consent.

## Public Data & Regulatory Sources

- **EU Deforestation Regulation (EUDR):** [Regulation (EU) 2023/1115](https://eur-lex.europa.eu/eli/reg/2023/1115/oj) (amended by [Regulation (EU) 2025/2650](https://eur-lex.europa.eu/eli/reg/2025/2650/oj)) and country benchmarking in [Commission Implementing Regulation (EU) 2025/1093](https://eur-lex.europa.eu/eli/reg_impl/2025/1093/oj).
- **2020 Global Forest Baseline:** Bourgoin et al., European Commission Joint Research Centre ([JRC GFC2020 V4](https://forobs.jrc.ec.europa.eu/GFC), 10 m, JRC Open Data).
- **Post-2020 Tree-Cover Loss:** Hansen / UMD / Google / USGS / NASA ([Global Forest Change 2000-2025 v1.13](https://glad.earthengine.app/view/global-forest-change), 30 m, CC BY 4.0).
- **Optical Imagery:** Modified Copernicus Sentinel-2 L2A data (2026) queried via Element84 [Earth Search STAC](https://earth-search.aws.element84.com/v1).

## Scope & Static-Hosting Boundaries

- **Deterministic Risk Screening Only:** Plotline highlights potential intersections between lot geometry, JRC GFC2020 V4 (`10 m`), and Hansen GFC 2025 v1.13 (`30 m`). It is a triage tool, not a legal determination or an official accreditation under Regulation (EU) 2023/1115.
- **No EU TRACES API Submission:** Generating or confirming a minimal buyer dossier does not file a Due Diligence Statement to the European Commission TRACES NT registry.
- **Static Browser-Gated Buyer Storage:** Because all peers run purely on static CDN hosting with zero backend database, confirmed buyer receipts persist inside the buyer origin's browser `localStorage` (`plotline_buyer_dossiers_v1`) rather than a centralized server database.
- **Synthetic Farm Metadata on Public Satellites:** Coordinates in lot `VN-DL-0412` sample genuine Sentinel-2, JRC, and Hansen pixels in Dak Lak, while cooperative grower codes (`Grower F-01`..`F-12`) and VND farmgate prices are synthetic examples built to demonstrate local PII isolation.

## License

Released under the [Apache License 2.0](./LICENSE).

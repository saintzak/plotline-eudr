# @canopy-peer/template

Turnkey Open Agentic Web (MVP Profile 0.3) static evidence peer template powered by `@canopy-peer/check` and binary tiles from `@canopy-peer/build`.

## What It Scaffolds

Running `canopy-scaffold` emits a self-contained static HTTPS peer ready for Cloudflare Pages or any CORS-enabled static host:
- Interactive AOI canvas overlaying JRC GFC2020 + Hansen GFC loss pixels on a Sentinel-2 WebP basemap (zero third-party runtime requests).
- In-browser `check_plots` coordinate probe (`Clear`, `Loss Not Forest 2020`, `Deforestation Risk`, `No Coverage`).
- Published `agent-manifest.json`, CORS `_headers`, compiled 2-agent `forest_evidence.network.json`, and unmodified official `runtime/`.
- Cross-origin `bridge/bridge-actions.js` exposing `check_plots`, `get_coverage`, and `explain_verdict` with `callerOrigins: ["*"]` so any cooperative workbench can verify geometries locally without uploading coordinates or private records.

## Quickstart

```sh
node scaffold.mjs \
  --out ./my-region-peer \
  --evidence ./aoi-data \
  --runtime ./path/to/agentic-web/skills/agentify-website/runtime \
  --brand "Central Highlands Forest Evidence Peer" \
  --compile-script ./path/to/agentic-web/skills/agentify-website/scripts/build_network.mjs
```

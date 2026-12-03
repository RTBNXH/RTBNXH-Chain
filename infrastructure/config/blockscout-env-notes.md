# Blockscout environment notes — RTBNXH

The `blockscout`, `blockscout-frontend`, and `blockscout-db` services in
`../../docker-compose.yml` are configured entirely through `.env`. This file
records the decisions and constraints behind those values.

## Hard requirement: archive node with tracing

Blockscout imports every state change for every address; it **requires a
full archive node with tracing enabled**. If `BLOCKSCOUT_NODE_RPC_URL`
points at a pruned or slow node, the explorer indexer stalls no matter how
much CPU the Blockscout host has. At launch this is the sequencer node
itself (single-host topology); after the production split it must be the
dedicated archive/RPC node (`nitro-rpc` profile), never the sequencer.

`ETHEREUM_JSONRPC_TRACE_URL` defaults to the same endpoint as the HTTP URL —
Nitro serves `debug_trace*` on the same RPC port when `debug` is in
`--http.api` (it is, in the compose command).

## Version pinning

- `BLOCKSCOUT_VERSION` / `BLOCKSCOUT_FRONTEND_VERSION` in `.env` are
  recent-stable placeholders. Pin the exact pair that was tested together
  before any public launch; backend and frontend versions are released in
  lockstep upstream and mismatches show up as broken pages, not errors.
- Licence note (verified 2026-12-01 research): from v11.0.0 Blockscout is
  under the source-available Blockscout Software License. Self-hosting an
  explorer **for our own chain** remains free; reselling Blockscout hosting
  is what the licence restricts. RTBNXH's use is on the free side.

## Database growth is the scaling variable

The explorer database grows with transaction + inscription volume, and
inscription calldata is stored forever — budget growth as
*(bytes inscribed per day) × 2–3* across node + Blockscout DB + inscription
index combined, and watch the `blockscout-db-data` volume from month one.
A ~500 GB starting allocation is the right order of magnitude for launch
(Blockscout's own AWS-shaped minimum); the compose volume grows with the
host disk, so the host disk is the real budget line.

## Frontend public values

`NEXT_PUBLIC_*` values are baked into the browser bundle at container
start. `BLOCKSCOUT_PUBLIC_API_HOST` must be the host[:port] a visitor's
browser can reach — `localhost:4000` is correct only for a single-host
local launch. At production, set it to the public explorer API host and
`BLOCKSCOUT_PUBLIC_API_PROTOCOL=https`, then recreate the frontend
container (`docker compose up -d --force-recreate blockscout-frontend`).

## Optional microservices (not in the launch stack)

Upstream's full deployment adds Rust microservices — stats, signature
provider, contract-verification support (smart-contract-verifier),
Solidity-to-UML visualizer. They are deliberately omitted at launch size:
the core explorer works without them; add them as separate services
pointing at `blockscout-db` when the features are wanted, following
upstream's `docker-compose` examples for their env vars.

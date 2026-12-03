# RTBNXH — Infrastructure

Docker Compose stack supporting RTBNXH: Nitro node,
Blockscout explorer, inscription-indexer database, Redis, and
Prometheus + Grafana monitoring.

> **Honest status: this stack has NOT been run.** The authoring
> environment (the RTBNXH build VM) has **no Docker installed**, so every
> file here was written against the published Arbitrum Nitro, Blockscout,
> and Prometheus/Grafana documentation and the project's own research
> (`../../research_notes/rtbnxh-evm-chain-20261201/infra-stack.md`), and
> syntax-validated by parsing (YAML/JSON) only. `docker compose config`
> and a live `up` remain to be done on the first real Docker host; treat
> the first deployment as a rehearsal and expect to pin exact image tags
> and fix first-run issues there. Nothing in this directory has touched a
> live chain, and no funds have moved.

## Topology (launch: single host)

```
                 Parent chain (OWNER DECISION: Ethereum = L2,
                 Arbitrum One = L3)  — RPC + Beacon API endpoints
                              ▲   │
              batches /       │   │  state derivation
              assertions      │   ▼
        ┌─────────────────────┴───────────────────────────────┐
        │  nitro-node  (ONE Nitro process, three roles)        │
        │  • sequencer          (--node.sequencer)             │
        │  • validator / staker (--node.staker)                │
        │  • batch poster       (--node.batch-poster)          │
        │  RPC :8545 · WS :8546 · feed :9642 · metrics :6070   │
        └──────┬──────────────────────┬────────────────────────┘
               │ RPC + traces         │ sequencer feed (wss)
               ▼                      ▼
        ┌─────────────┐        (live-tx page / future feed relay —
        │ blockscout  │         there is NO public mempool on a
        │  + frontend │         sequencer chain; do not build one)
        │  + its own  │
        │  Postgres   │
        └─────────────┘
        ┌─────────────┐   ┌─────────┐   ┌──────────────────────┐
        │ indexer-db  │   │  redis  │   │ prometheus + grafana │
        │ (Postgres16)│   │ (cache) │   │ (scrapes :6070 etc.) │
        └──────▲──────┘   └─────────┘   └──────────────────────┘
               │  inscription indexer service (../indexer) reads
               └─ the node RPC and writes here
```

Optional, in the same file behind `--profile rpc-node`: a second,
non-sequencer Nitro node (`nitro-rpc`) that follows the sequencer feed —
the building block of the production split, unused at launch size.

## What runs where

| Service | Role | Data volume |
|---|---|---|
| `nitro-node` | Sequencer + validator + batch poster; RPC/WS/feed | `rtbnxh-nitro-chain-data` |
| `nitro-rpc` (profile) | Archive/full node + feed relay for the split topology | `rtbnxh-nitro-rpc-data` |
| `blockscout` + `blockscout-frontend` | Explorer (what Robinhood Chain runs) | — |
| `blockscout-db` | Blockscout's own Postgres 16 | `rtbnxh-blockscout-db-data` |
| `indexer-db` | Inscription indexer's Postgres 16 | `rtbnxh-indexer-db-data` |
| `redis` | Cache/queues (never the record of truth) | `rtbnxh-redis-data` |
| `postgres-exporter` | indexer-db metrics for Prometheus | — |
| `prometheus` / `grafana` | Monitoring; starter dashboard in `config/grafana/` | `rtbnxh-prometheus-data`, `rtbnxh-grafana-data` |

## Before first start (all mandatory)

1. Copy `.env.example` → `.env`, fill it, `chmod 600 .env`. Every
   `OWNER_DECISION` in it must actually be decided — above all the
   settlement parent and the final chain ID.
2. Place the real `chain-info.json` (output of the authorized Orbit
   rollup deployment) in `config/nitro/` — see
   `config/nitro/README-chain-info.md`. Without it the node follows no
   chain at all.
3. Fund the batch-poster and validator wallets on the parent chain —
   **owner approval required** (amounts + source). An unfunded batch
   poster means batches never land and the chain halts at the parent.
4. Pin exact image tags in `.env` (Nitro tags carry build-hash suffixes;
   Blockscout backend/frontend versions move in lockstep).
5. On the host: `docker compose config` to render and check the final
   configuration, then `docker compose up -d` and work the verification
   table in `runbooks/restart-services.md`.

Never commit a filled `.env` — add `.env` to the repository `.gitignore`
before this directory is pushed anywhere.

## Path to the production topology

The research floor for production is **two hosts**, not one: the
sequencer must never share a machine with public RPC/explorer load.

1. **Host A — sequencer only.** This same `nitro-node` service, minus the
   published RPC/WS ports. Holds the poster/staker wallets. Never
   public-facing.
2. **Host B — everything public.** The `nitro-rpc` profile node becomes
   the always-on archive node (feed input pointed at Host A via
   `SEQUENCER_FEED_URL`), serving Blockscout (`BLOCKSCOUT_NODE_RPC_URL`
   repointed to it), the indexer, and public RPC **behind a
   rate-limiting proxy** (nginx/HAProxy) — rate limiting is our policy
   problem; no vendor sells RPC for a chain that isn't on their list.
   Its feed output feeds a relay + the live-transactions page.
3. **Scale-out order** as traffic grows: second RPC node → separate
   Blockscout DB host → HA sequencer pair (Arbitrum documents the
   pattern) → consider RaaS only with eyes open (quote-only pricing,
   realistically an order of magnitude above bare metal).
4. **Hosting economics** (from the research, re-check before spending):
   two Hetzner-class dedicated boxes ≈ €360–520/mo is the realistic
   floor; the AWS equivalent is ~$1,200–1,800/mo. A free-plan cloud
   account's $100 credit is experiment money — and free-plan auto-close
   terms make it actively dangerous as the home of production chain data.

## Operations

`runbooks/` — restart-services, recover-node, restore-database,
resync-indexer, batch-poster-failure, sequencer-outage, backup-procedure.
Read the one that matches the symptom; each ends with explicit
stop/escalate conditions.

# RTBNXH — Deployment Guide

Nothing in this repository has been deployed to any live network. This
guide covers what runs today, what is prepared, and exactly which owner
approvals gate each next stage. Sources:
[`../chain/README.md`](../chain/README.md) (stages and gates) and
[`../infrastructure/README.md`](../infrastructure/README.md) (the Docker
stack and its honest limits).

## Stage A — Local development (available now)

```bash
cd chain/devnet && npm ci && npm run node   # JSON-RPC 127.0.0.1:8545, chain ID 31337
tests/run-all.sh                            # every test suite, from the repo root
```

Chain ID **31337 is a local placeholder**, not a registered RTBNXH chain
ID — the real IDs are an owner decision and are never invented in config
(production/testnet configs carry `OWNER_DECISION` markers). The local
node is a Hardhat stand-in for the Orbit devnet because the build
environment has no Docker/Go for Arbitrum's `nitro-testnode`; that
limitation is stated, not papered over. Verified locally: the node
answers `eth_chainId`, and a 65,536-byte (protocol-maximum) inscription
transaction executes on it.

## Stage B — Integration (local)

Indexer, platform, contracts, and the transaction monitor all develop
against the local devnet's RPC (`http://127.0.0.1:8545`). The contracts
genesis rehearsal (`cd contracts && npm run deploy:local`, with the
devnet running) deploys the vaults + token locally and asserts the
buckets sum to exactly 21,000,000; the script refuses to run on any
chain ID other than 31337.

## Stage C — Public testnet (gated)

Requires, in order:

1. **Owner ratifies the settlement parent** (ADR-001 recommends Arbitrum
   One L3 → test parent Arbitrum Sepolia; the alternative is Ethereum
   L2 → Ethereum Sepolia).
2. **A Docker-capable host or a RaaS testnet plan** — paid infrastructure
   requires owner approval of the spend (published reference point:
   Conduit testnet ≈ $250/mo; self-hosted bare-metal floor
   ≈ €360–520/mo at production size).
3. Testnet parent gas from public faucets.

Then: deploy the rollup from `chain/configs/` templates (producing the
real `chain-info.json`), stand up the `infrastructure/` Compose stack
(first boot is a rehearsal — pin exact image tags there), and work the
verification table in `infrastructure/runbooks/restart-services.md`.

## Stage D — Independent verification & security review

External review of the contracts and architecture (Phase 5 — see
[`security.md`](security.md)), plus a self-assessment of the
sequencer/validator/upgrade-council posture. **Public trading and public
bridge activation stay off until this stage completes.**

## Stage E — Production readiness (six owner sign-offs)

(1) Settlement architecture · (2) infrastructure & operating budget ·
(3) founder allocation (0.5% vs 1%) · (4) deployment network ·
(5) contract addresses & initial allocation · (6) final security
assessment.

## Stage F — Mainnet (only after Stage E)

Deploy the rollup on the ratified parent, register the chain ID
publicly, fund operator wallets (parent-chain ETH — a real, recurring
spend), publish RPC / explorer / bridge endpoints, and deploy the
governance token at genesis. **Never executed without explicit owner
authorization.**

## Operations

`infrastructure/runbooks/` — restart services, node recovery, database
restore, indexer resync, batch-poster failure, sequencer outage, backups.
Before any first start: copy `infrastructure/.env.example` to `.env`,
fill every `OWNER_DECISION`, `chmod 600`, place the real
`chain-info.json`, fund the poster/validator wallets (owner approval),
and pin exact image tags.

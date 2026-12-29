# RTBNXH

> **Status — 2026-12-29:** KAT testnet is live; check current height/peers at https://gateway.8ie8ieengine.xyz/api/status and explore at https://8ie8ieengine.xyz. Testnet KAT has no value. KAT mainnet is NOT live and remains NO-GO until independent review. CPU-only RandomX; AuxPoW inert; 12.375 KAT/block; 150-second target. Build functional technology that lasts.

- **2026-12-29 — KATRUNES / Katoshi terminology:** KAT fungible assets display as **KATRUNES** (singular **KatRune**), inscriptions as **Katordinals**, smallest unit **Katoshi** (1 KAT = 100,000,000 Katoshi), fees **Katoshi/vB** (BTC keeps sat), **Rare KATs** (`rare-sats` API aliases kept). Asset selector: KAT / KatRunes / Katordinals / KATLAS / characters / domains (.kat/.kom/.rom/.8ie), protected UTXOs, PSBT safety, TV watch-only. Display only — `/runes` canonical, `/katrunes` alias pending gateway deploy. Spec: [KATRUNES.md](https://github.com/RTBNXH/Killah-Audio-Tools/blob/main/KATRUNES.md). Testnet live, no value; **mainnet NO-GO** until independent review.



**RTBNXH** is an Arbitrum Orbit / Nitro blockchain whose core application is
**ORDIHOOD** — an Ordinals-style inscription protocol for EVM chains
(RTBNXH Inscription Protocol v1). Inscriptions are working software —
single-file apps, music tools, games, images, and text — written directly
into transaction calldata: no file servers, no link rot, permanent by
construction. The native gas currency is **ETH**. The **RTBNXH token**
(21,000,000, fixed, minted once) is the chain's governance token.

Two protocol rules define the ecosystem:

- **65 KB max** — every inscription payload is capped at 65,536 bytes.
- **No app, no token** — an `rtbnxh-20` token is valid only when bound to a
  working interactive single-file application inscription. Unbound deploys
  are void by protocol rule.

> **Build functional technology that lasts.**

## Components

| Path | What it is |
|---|---|
| [`protocol/`](protocol/) | RTBNXH Inscription Protocol Specification v1 — the normative rule set (numbering, ownership, transfers, collections, editions, royalties, the 65 KB cap, app-bound tokens, indexer validation rules). |
| [`indexer/`](indexer/) | Reference indexer. Reconstructs inscription ownership from raw chain data under the protocol rules; proven against live Robinhood Chain (4663) data. |
| [`platform/`](platform/) | The inscription platform: a single self-contained HTML file — gallery, explorer, sandboxed app player, inscribe wizard with the 65 KB validator, collections, token panel with app-binding verification, wallet connect. |
| [`contracts/`](contracts/) | The RTBNXH governance token (ERC20 + Permit + Votes, hard 21M cap, mint-once, no owner, no upgrade path) and the VestingVault locking each allocation bucket. Hardhat primary, Foundry port included. |
| [`contracts/market/`](contracts/market/) | Market ecosystem: escrow marketplace for calldata inscriptions (spec §4.3/§8 settlement with royalty splits) and a constant-product AMM in the Uniswap V2 design. **Local testing only — public trading is gated on independent review.** |
| [`chain/`](chain/) | Architecture decision record (ADR-001), settlement evaluation, deployment configs, and the local development network. |
| [`infrastructure/`](infrastructure/) | Docker Compose stack (Nitro node, Blockscout, Postgres, Redis, Prometheus/Grafana) and operations runbooks. |
| [`services/tx-monitor/`](services/tx-monitor/) | Transaction monitoring service with an honest sequencer-chain status model (there is no public mempool on a sequencer chain — it never pretends otherwise). |
| [`docs/`](docs/) | Architecture, protocol spec, tokenomics, security status, deployment guide. |
| [`tests/`](tests/) | `run-all.sh` — one entry point for every test suite in the repo. |

## Build & test

Prerequisites: Node.js ≥ 18, and Foundry (`forge`) for the contracts
Foundry suite. Everything below runs locally; nothing deploys anywhere.

```bash
# Every suite (each missing prerequisite reports SKIP, not a crash)
tests/run-all.sh

# Per component
cd contracts && npm ci && npm test          # Hardhat suite (20 tests)
cd contracts && forge test                   # Foundry port (same 20 assertions)
cd contracts/market && npm ci && npm test    # Marketplace + AMM suites
cd platform && npm ci && npm test            # jsdom harness for the platform file
cd indexer && npm test                       # Indexer sanity + reconciliation checks

# Local development network (Hardhat stand-in for the Orbit devnet —
# see chain/README.md for why), JSON-RPC on 127.0.0.1:8545
cd chain/devnet && npm ci && npm run node
```

## Status — honest version (2026-12-01, evening)

The canonical readiness assessment is the production-readiness capstone,
[`docs/phase5/production-readiness.md`](docs/phase5/production-readiness.md);
the per-workstream final state is in
[`docs/release-readiness.md`](docs/release-readiness.md) (FINAL STATE
addendum). Summary of its verdicts: **Local: PROVEN · Testnet: READY,
gated only on the owner · Production: NOT READY (13 blockers).**

**Verified working, locally:**

- Protocol spec v1: complete and implementable; its rules are exercised
  by the indexer suites, the platform harness, and the SDK validators.
  The 65,536-byte cap is enforced exactly in three independent places.
- Governance token contracts: 20/20 Hardhat tests and 20/20 Foundry tests,
  both founder-allocation scenarios (1% and 0.5%), exact vesting math, and
  a genesis rehearsal against the local devnet in which the six buckets
  summed to exactly 21,000,000. A fuzz + invariant pass (25 fuzz tests at
  10,000 runs each; 8 invariants; 128,000 market calls, 0 reverts) found
  **no contract bugs**.
- Market + AMM contracts: 26/26 tests, settlement splits proven to the
  wei, reentrancy attack rejected. Application registry: 18/18, deployed
  on the local chain with a real inscription registered and verified.
- Platform: full module set passing a **186-check** jsdom harness, plus a
  **12/12 live integration proof** against the reference indexer serving
  verified live-chain data.
- Reference indexer: verified against live Robinhood Chain (4663) data —
  **135/135 inscriptions match Ordihood's production indexer
  field-for-field**, and the RTBNXH catalog reconciles **20/20**. Hardened
  with per-chain rule namespaces, reorg rollback/replay, and crash
  recovery (all test-proven). Its database is runtime data and is not
  committed (see `indexer/data/.gitkeep`).
- End-to-end journey: inscribe → index → register → app-bound token →
  list → buy → ownership verified, **PASS on two consecutive runs**,
  including both negative controls (unbound and foreign-bound token
  deploys correctly void).
- Local activation network: full battery passed, restart PASS, state
  preserved as a checksummed backup (recovery test 7/7). The node is
  **not currently running** — it is a preserved snapshot, not a live
  service.
- Transaction monitor: verified end-to-end against the local devnet,
  including the full submitted → sequenced → confirmed → finalized
  lifecycle (finality labeled as an estimate where the chain can't prove it).
- Operations center v2: incident lifecycle, task assignments, and a
  classified recovery-action registry verified live (22/22); disaster-
  recovery drills D1–D4 all PASS with observed evidence.

**Local-only / not yet run:**

- The Docker infrastructure stack is authored and config-validated but
  **has never been run** — the build environment provably cannot execute
  containers. First boot on a real Docker host is a rehearsal.
- No Nitro node, sequencer, or Blockscout instance exists yet.
- The public testnet is fully prepared (validated deployment package,
  verified deployer, funding gate proven) but **not deployed**.

**Gated on owner approval — none of this has happened:**

- Settlement ratification (ADR-001 recommends Arbitrum One L3; the
  Ethereum L2 option remains open until the owner decides).
- Any testnet or mainnet deployment; any paid infrastructure; funding any
  operator wallet; token issuance on a live network; public bridge
  activation; public trading; production DNS.
- Security: an internal scan battery (dependency + static analysis +
  pattern sweeps) and a fix pass **have** been performed — findings
  F-01/F-03/F-04/F-05/F-06 are closed; F-02 (build-toolchain dependency
  advisories) remains open and gates the testnet release tag
  (see [`docs/security-scans-phase4.md`](docs/security-scans-phase4.md)).
  **No independent third-party security audit has been performed**, and
  internal scans plus fuzzing are not an audit. Nothing in this
  repository should be described as production-secure.

## License

AGPL-3.0 — see [`LICENSE`](LICENSE). Individual contracts carry
`SPDX-License-Identifier: AGPL-3.0-only`. Vendored dependencies keep their
own licenses (e.g. `contracts/lib/forge-std/`, MIT/Apache-2.0).

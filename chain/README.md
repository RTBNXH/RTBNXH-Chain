# RTBNXH — Phase 3: Architecture & Deployment Preparation

This folder contains the **evaluation and preparation** work for deploying
RTBNXH (Arbitrum Orbit / Nitro, ETH native gas — the RTBNXH token is the
governance token, not the gas token; see `ADR-001-settlement.md`). Per the
owner's directive, **nothing here is deployed, nothing has been spent, and
no unresolved decision has been assumed.**

## Contents

| Path | What it is | Status |
|---|---|---|
| `ARCHITECTURE-EVALUATION.md` | Decision-grade comparison of the settlement options (Ethereum L2 / Arbitrum One L3 / Robinhood Chain L3): AEP revenue share, inherited security, DA costs, withdrawal times, ops burden — ending in a one-page decision brief for the owner. **Research record; the option set and gas model are superseded by ADR-001** | Complete; **decision pending (owner)** |
| `ADR-001-settlement.md` | Architecture decision record under the owner's 2026-12-01 directive: **ETH native gas** (no custom gas token, no fee-token pricer), settlement narrowed to two options (Ethereum L2 vs Arbitrum One L3), **recommends Arbitrum One L3** | **Proposed — awaiting owner ratification** |
| `configs/local-devnet.json` | Config matching the runnable local devnet | **Verified running** |
| `configs/testnet-sepolia.json` | Public-testnet template (all three testnet parents listed; settlement = OWNER_DECISION) | Template only |
| `configs/production.json` | Production template; every decision value marked, all secrets as env-var references | Template only — gated |
| `configs/orbit-rollup-params.template.json` | Orbit SDK `createRollup` parameter template (not executed; field names to be re-validated against the pinned SDK at build time) | Template only |
| `devnet/` | Local development network (Hardhat) + probe script + `VERIFICATION.md` with the actual run record | **Verified running** |

## What runs today (verified 2026-12-01)

A local EVM node stands in for the Orbit devnet, because this environment
has **no Docker and no Go** — Arbitrum's `nitro-testnode` cannot run here,
and that limitation is stated rather than papered over.

```bash
cd devnet && npm install && npm run node     # JSON-RPC on 127.0.0.1:8545
npm run probe                                # second shell
```

Verified probe results (full record in `devnet/VERIFICATION.md`):

- `eth_chainId` → `0x7a69` (**31337** — local placeholder, NOT a registered
  chain ID; production/testnet IDs are an owner decision)
- A transaction carrying exactly **65,536 bytes** of calldata — the
  inscription protocol's maximum payload — succeeds in one block,
  gasUsed **2,642,440** (the EIP-7623 calldata floor on Prague-rules EVMs;
  real Nitro prices calldata differently — see the verification record)

The indexer and platform workstreams develop against
`http://127.0.0.1:8545`, chain ID 31337. Applications consume only an RPC
URL + chain ID from config, so the settlement decision never touches app
code (modularity strategy: `ARCHITECTURE-EVALUATION.md` §8).

## What is template-only (not run, not deployed)

- The Orbit rollup deployment itself (contract deployment on any parent
  chain, testnet or otherwise) — prepared as templates in `configs/`.
- Any Nitro node, sequencer, batch poster, validator, or Blockscout
  instance. Standing these up needs Docker/Go hosts or rented servers —
  an infrastructure decision and budget that belong to the owner.
- The RTBNXH governance token's deployment on RTBNXH itself at genesis.
  The token contract exists (contracts workstream); deploying it anywhere
  is a separate, gated step. (ETH gas — ADR-001 — means there is no
  fee-token pricer and no parent-chain gas-token deployment to prepare.)

## Deployment stages and their gates

| Stage | What it needs |
|---|---|
| **A. Local dev** | ✅ Done — this folder. No approvals needed, no cost. |
| **B. Integration** | Indexer + platform + contracts running against the local devnet; automated end-to-end tests (Phase 4 of the directive). No external spend. |
| **C. Public testnet** | Owner ratifies the settlement parent (ADR-001; two options: Ethereum L2 / Arbitrum One L3) → matching test parent (Ethereum Sepolia / Arbitrum Sepolia); a host with Docker or a RaaS testnet plan (Conduit testnet ≈ $250/mo is the published reference point — **any spend needs owner approval**); testnet parent gas from public faucets. |
| **D. Independent verification & security review** | External review of contracts + this architecture; L2Beat-style self-assessment of sequencer/validator/council posture. |
| **E. Production readiness** | All six directive approval gates, explicitly signed off by the owner: **(1) settlement architecture · (2) infrastructure & operating budget · (3) founder allocation (0.5% vs 1%) · (4) deployment network · (5) contract addresses & initial allocation · (6) final security assessment.** |
| **F. Mainnet** | Only after Stage E. Deploys the rollup on the chosen parent, registers the chain ID publicly, funds operator wallets (parent-chain ETH — a real, recurring spend), publishes RPC/explorer/bridge. **Never executed without explicit owner authorization.** |

## Hard rules carried through every file here

- No private keys, seed phrases, or RPC credentials in this repository —
  secrets appear only as `${ENV_VAR}` references.
- The only keys that exist anywhere near this work are Hardhat's publicly
  known built-in dev accounts, used solely by the local node and labeled
  DEV-ONLY wherever they appear.
- Chain IDs 4663/46630 (Robinhood) are Robinhood's. RTBNXH's IDs are
  `OWNER_DECISION` until the owner registers them.

# RTBNXH — Phase 5 Mission 1: Dependency Map

**Date:** 2026-12-01 · Companion to `architecture-report.md`. Every edge
is grounded in the cited file. **OG** = owner-gated (cannot be satisfied
by engineering alone).

## Diagram (text)

```
                        ┌─────────────────────────────────────────────┐
                        │ OWNER (Ivan) — decisions, keys, funds,    │
                        │ GitHub App selection, ADR ratification    │── OG
                        └──────┬───────────────┬──────────────┬───────┘
                               │               │              │
              ratifies         │      funds    │   adds repo  │ supplies
              ADR-001          │      deployer │   to App     │ WC proj. ID
                               ▼               ▼              ▼
┌──────────────┐   config   ┌────────────┐  ┌───────────┐  ┌──────────────┐
│ chain/       │──────────► │ Orbit      │  │ GitHub    │  │ Platform     │
│ configs +    │            │ createRollup│ │ RTBNXH-   │  │ wallet slot  │
│ ADR-001      │            │ (chain/    │  │ Chain     │  │ (empty)      │
└──────────────┘            │  testnet/) │  └─────▲─────┘  └──────────────┘
                            └─────┬──────┘        │ push (403 today)
                                  │ deploys       │
                                  ▼               │
┌──────────────────────────────────────────┐   ┌──┴───────────────┐
│ PARENT CHAIN (Arbitrum Sepolia testnet / │   │ repo tree + CI   │
│ Arbitrum One production, per ADR-001)    │   │ (.github/        │
│  ▲ batches/assertions   ▲ bridge msgs    │   │  workflows/ci.yml)│
└──┼──────────────────────┼────────────────┘   └──────────────────┘
   │                      │
┌──┴──────────────────────┴───────────────┐        ┌──────────────────┐
│ NITRO NODE (infrastructure/ compose)    │◄───────│ DOCKER HOST      │
│ sequencer + batch poster + validator    │ needs  │ (ABSENT — SPOF-1)│
│ RPC :8545 · WS :8546 · feed :9642       │        └──────────────────┘
└──┬────────┬──────────┬──────────┬───────┘
   │RPC     │RPC+trace │feed      │RPC
   ▼        ▼          ▼          ▼
┌───────┐ ┌────────┐ ┌─────────┐ ┌──────────────────────────────┐
│Indexer│ │Block-  │ │tx-      │ │ Ops center                   │
│(index-│ │scout + │ │monitor  │ │ (detectors read RPC +        │
│er/)   │ │its PG  │ │(8787/88)│ │  monitor + indexer /stats)   │
└──┬────┘ └────────┘ └────┬────┘ └──────────────────────────────┘
   │API                   │API (optional, configured)
   ▼                      ▼
┌──────────────────────────────────────────────┐
│ PLATFORM (platform/rtbnxh-inscriptions.html) │
│ reads indexer API · wallet (EIP-6963/1193)   │
│ market/swap/bridge views read CHAIN_CONFIG   │
└──┬──────────────┬───────────────┬────────────┘
   │custody/      │quotes/settle  │delegate/balances
   ▼              ▼               ▼
┌──────────────────────────────────────────────┐
│ CONTRACTS: market+AMM (contracts/market/) ·  │
│ token+VestingVault (contracts/) — deployed   │
│ only locally today; genesis at chain birth   │
└──────────────────────────────────────────────┘

EXTERNAL READS (no control): Robinhood Chain public RPC (indexer
reference scan + platform reference network), Ordihood public API
(indexer numbering seeds + crosscheck), chainid.network registry.
```

## Dependency table

| Component | Depends on | Type | Evidence |
|---|---|---|---|
| Orbit deployment (`chain/testnet/deploy-testnet.js`) | Deployer wallet funded ≥ 1.5 Sepolia ETH on Arbitrum Sepolia | **OG (funds)** | `chain/testnet/README.md` (funding gate proven to refuse at 0) |
| Orbit deployment | `DEPLOYER_PRIVATE_KEY` in environment at execution time | **OG (custody)** | `chain/testnet/README.md` prerequisite 4 |
| Orbit deployment | ADR-001 topology (testnet path fixed to Arbitrum Sepolia by owner directive; production parent unratified) | **OG (decision)** | `chain/ADR-001-settlement.md` §7; `chain/testnet/README.md` |
| Nitro node (`infrastructure/`) | A Docker host where containers can execute | **OG (paid infra)** — absent | `docs/deployment-readiness.md` Part B (setns wall) |
| Nitro node | `chain-info.json` from an authorized rollup deployment | Deployment output | `infrastructure/README.md` "Before first start" #2 |
| Nitro node | Funded batch-poster + validator wallets on parent | **OG (funds)** | `infrastructure/README.md` #3 |
| Nitro node | Parent-chain RPC (+ Beacon API on the Ethereum-L2 option) | External service | `infrastructure/README.md` topology |
| Blockscout | Nitro node RPC with traces (archive profile for full history) | Internal | `infrastructure/README.md` |
| Indexer (RTBNXH namespace) | RTBNXH node RPC; new chain namespace (782694 proposed) | Internal | `chain/testnet/README.md` step 4 |
| Indexer (reference scan, 4663) | Robinhood Chain public RPC (`rpc.mainnet.chain.robinhood.com`) — rate-limited, ~35 blocks/s observed | External, uncontrolled | `indexer/README.md` |
| Indexer numbering (sampled windows) | Ordihood public API seeds (`src/anchor.js`) — genesis-anchored runs exempt | External, uncontrolled | `indexer/README.md` "Assumptions & limits" |
| Indexer storage | SQLite today; Postgres 16 provisioned by infra — **unresolved divergence** | Internal decision | `indexer/README.md`; `infrastructure/README.md` |
| tx-monitor | Node RPC (sequencer feed substitute = block stream); `finalized` tag or estimate fallback | Internal | `services/tx-monitor/VERIFICATION.md` |
| Bridge tracker | Bridge config populated from a real deployment (RollupCreated receipt, gateway deployment) | Deployment output | `bridge/README.md` (per Phase 2 record); `bridge/bridge-config.template.json` |
| Ops center | Node RPC + tx-monitor API; indexer `/stats` and explorer URL **optional and currently unconfigured** | Internal | `services/ops-center/VERIFICATION.md` |
| Platform | Indexer API (primary) — **base/route mismatch unexercised** (platform default `localhost:8739/api` vs indexer CLI port 8463 bare routes); sample fallback otherwise | Internal | `platform/README.md`; `indexer/README.md`; `developers/README.md` |
| Platform | Injected wallet (EIP-6963); WalletConnect project ID slot empty | **OG (project ID)** for WC only | `platform/README.md` "Stubbed" |
| Platform Market/Swap/Bridge/Governance views | `CHAIN_CONFIG` slots (`marketAddress`, `rtbnxhTokenAddress`, `bridgeApiUrl`, `txMonitorUrl`, `faucetUrl`) — all ship empty until deployments exist | Deployment outputs | `platform/README.md` portal expansion |
| Market contracts | Protocol transfer semantics (spec §4.2/§4.3) for custody; indexer as the ownership truth the contract cannot see | Protocol | `docs/architecture.md` "Markets" |
| Token contracts | Genesis event itself; beneficiary/multisig addresses + founder % | **OG (decision + addresses)** | `contracts/README.md` "Not verified" |
| CI (`.github/workflows/ci.yml`) | GitHub App repository selection including RTBNXH-Chain | **OG (access)** — blocked, pushes 403 | `docs/deployment-readiness.md` §A6 |
| Developers' SDK / faucet | A running chain RPC + indexer API; faucet needs a funded (dev) account | Internal | `developers/README.md` |
| Security audit (Phase 5) | Nothing technical — scheduling + (for external) budget | **OG (budget, external option)** | `docs/security.md` |

## Single points of failure

| ID | SPOF | Blast radius | Status / mitigation path |
|---|---|---|---|
| SPOF-1 | **No Docker host exists.** The build VM cannot execute any container (`setns: operation not permitted`, user-namespace + seccomp — `docs/deployment-readiness.md` B3) | Nitro node, Blockscout, Postgres/Redis, the whole `infrastructure/` stack: zero runtime | Owner-gated (paid infra). Hetzner-class floor spec'd (≥4 cores / ≥16 GB / ≥100 GB) in `docs/deployment-readiness.md` B4 |
| SPOF-2 | **Single sequencer** (one Nitro process = sequencer + poster + validator) | Chain halts if it halts; ~1024-entry sequencer queue expires outage-window txs (no mempool) | Accepted launch posture (ADR-001 §1); production split + HA pair documented, unbuilt (`infrastructure/README.md`) |
| SPOF-3 | **Single parent RPC endpoint** per chain in every config | Batch posting, state derivation, and bridge tracking all blind if it fails | No redundancy configured anywhere in the tree; add multi-endpoint failover at deployment |
| SPOF-4 | **Deployer-key custody.** One testnet deployer key exists, generated 2026-12-01, held as a single file (mode 600) on this sandbox VM; it is simultaneously testnet chain owner, sequencer, poster, validator | Loss = loss of the testnet chain's operator; compromise = full testnet control | Testnet-only by design (`chain/testnet/README.md` trust note). Production requires multisig owner + separated poster/staker keys — required, not yet designed in detail |
| SPOF-5 | **The indexer is the ownership source of truth** for every surface (`docs/architecture.md`) | A silent indexer bug = wrong ownership displayed/enforced everywhere (market front-ends must flag royalty mismatches for the same reason) | Mitigations in place: deterministic spec, three independent implementations agreeing locally. Missing: completed live crosscheck (PENDING), second independent indexer, reorg handling |
| SPOF-6 | **GitHub publication path** — one App installation's repository selection | No push, no CI, no release, no merge protection | Owner action, minutes (`docs/deployment-readiness.md` blocker 1) |
| SPOF-7 | **Ordihood public API** as numbering seed for sampled-window reference scans | Reference-scan numbering for non-genesis windows depends on a third-party API's correctness | Genesis-anchored full scans don't need it; RTBNXH's own indexer (own chain, from block 0) won't either |
| SPOF-8 | **One accountable engineer** for upgrades/keys/incidents (self-host model) | Bus-factor on all operations | Named in ADR-001 §3 as the scarcest resource; RaaS is the priced alternative — owner decision |

## Owner-gated dependencies (summary)

Funds (testnet deployer, poster/validator wallets) · Docker host /
paid infra · ADR-001 ratification · founder allocation (0.5% vs 1%) ·
final chain ID registration · multisig + beneficiary addresses ·
WalletConnect project ID · GitHub App repository selection · external
audit budget (if external) · any distribution/airdrop (legal counsel
first — see risk register R-10).

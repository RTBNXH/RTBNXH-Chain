# RTBNXH — Architecture

RTBNXH is an **Arbitrum Orbit / Nitro** chain. Its native gas currency is
**ETH**. Its core application is the ORDIHOOD inscription protocol
([`protocol-spec-v1.md`](protocol-spec-v1.md)). The RTBNXH token is a
governance token deployed on RTBNXH itself — it is not the gas token.

The authoritative architecture decision record is
[`../chain/ADR-001-settlement.md`](../chain/ADR-001-settlement.md); the
underlying research comparison is
[`../chain/ARCHITECTURE-EVALUATION.md`](../chain/ARCHITECTURE-EVALUATION.md).
This document is the summary; where it differs from ADR-001, ADR-001 governs.

## The settlement decision (ADR-001 — Proposed, awaiting owner ratification)

The owner's directive narrowed settlement to exactly two options, both
under ETH gas:

| | Option 1 — Ethereum-parent L2 | Option 2 — Arbitrum One-parent L3 |
|---|---|---|
| AEP revenue share | **10% of net protocol revenue, forever** | **0%** (license exemption) |
| Withdrawal to Ethereum | ~6 days 8 hours | ~13 days (two challenge periods) |
| Parent maturity | Ethereum itself | Arbitrum One, L2Beat Stage 1 |
| Operating cost | Highest (Ethereum blob fees) | Lowest safe profile |
| Exit story | One hop, "secured by Ethereum" | Two hops via Arbitrum One |

**ADR-001 recommends Option 2 (Arbitrum One L3).** It is the only option
with no perpetual revenue share, its parent is battle-tested, and its
operating economics fit a calldata-heavy inscription chain. The accepted
trade-offs are the ~13-day end-to-end withdrawal latency and one extra
parent to monitor. Ratification is the owner's; no deployment is
authorized by the ADR.

### What ETH gas removes

Fixing gas as ETH deletes the entire custom-gas-token subsystem from
every option: no gas-token registration at rollup creation
(`nativeToken` = zero address), **no fee-token pricer contract** (the
rate is 1:1 by construction — no operator duty, no attack surface), the
canonical Arbitrum ETH bridge and WETH staking gateway with no custom
surface, and one asset (parent ETH) to fund all operator wallets in.

## System shape

```
Users ──► Platform (platform/, single-file HTML)
            │ reads ownership from
            ▼
          Indexer (indexer/) ──► reconstructs inscription state from
            │                      raw chain data under protocol/ rules
            ▼
          RTBNXH (Orbit/Nitro) ── sequencer + validator + batch poster
            │                      (infrastructure/ Docker stack)
            ▼
          Parent chain (Ethereum L2  OR  Arbitrum One L3 — ADR-001)
```

- **Protocol first.** Inscription ownership is derived state: indexers
  compute it deterministically from plain transactions under the spec.
  The indexer is therefore the ownership source of truth for every
  surface, and two correct indexers must always agree.
- **Modularity.** Settlement, sequencer, data availability, and RPC are
  configuration, not application code: applications consume only an RPC
  URL + chain ID (`chain/configs/`), so the settlement decision can be
  ratified late without touching app code.
- **Explorer** is Blockscout (what Robinhood Chain runs), configured in
  `infrastructure/`; the transaction monitor (`services/tx-monitor/`)
  presents sequencer-feed status honestly — a sequencer chain has no
  public mempool, and no component in this repo pretends it has one.
- **Markets** (`contracts/market/`) are built around the calldata
  ownership model: custody transfer is a protocol transfer transaction,
  settlement splits follow spec §8, and royalty enforcement exists only
  inside the escrow — a limit the spec states openly.

## Deployment stages

Local dev (done) → integration → public testnet → independent security
review → production readiness (six owner sign-offs) → mainnet, only on
explicit owner authorization. Full detail: [`deployment.md`](deployment.md)
and [`../chain/README.md`](../chain/README.md).

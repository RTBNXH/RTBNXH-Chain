# ADR-001 — Settlement Parent and Native Gas Currency for RTBNXH

| | |
|---|---|
| **Status** | **Proposed** — recommendation recorded; awaiting owner ratification. Deployment remains gated on the owner's Section P approvals (see §7). |
| **Date** | 2026-12-01 |
| **Deciders** | Owner (RTBNXH) — ratification required. Prepared by the architecture workstream. |
| **Supersedes** | The three-option, custom-gas-token framing of `ARCHITECTURE-EVALUATION.md` (same date). That document remains as the underlying research record; where it conflicts with this ADR, this ADR governs. |
| **Owner directive applied** | The owner's 2026-12-01 launch directive narrows settlement to exactly two options and fixes the native gas currency as **ETH**. This ADR evaluates only those two options, under ETH gas. |

---

## 1. Context

RTBNXH is an Arbitrum Orbit / Nitro chain whose core application is the ORDIHOOD inscription protocol (RTBNXH Inscription Protocol v1, 65,536-byte max payload). Two things must be fixed before any testnet deployment can be rehearsed honestly:

1. **What the chain settles to** — the parent chain whose bridge, fraud proofs, and data availability ultimately secure RTBNXH state and user exits.
2. **What users pay gas in** — settled by owner directive: **ETH**. The RTBNXH token (ERC20Votes, hard 21,000,000 cap, minted once) is a **governance token deployed on RTBNXH itself**, not a custom gas token.

Everything else — stack (Orbit/Nitro), protocol, token supply and allocations, the chain's own launch posture (single-operator sequencer, whitelisted validators, multisig upgrade council) — is decided elsewhere or is a separate owner decision, and applies identically on top of either option below.

### What the ETH-gas decision removes

Fixing gas as ETH is not a cosmetic choice; it deletes an entire subsystem that the earlier custom-gas-token design carried on **every** settlement option:

- **No custom-gas-token registration.** Orbit's `nativeToken` is the zero address. There is no parent-chain gas-token contract to register at rollup creation, and no plain-ERC-20 constraints (no rebasing, no transfer fees, no transfer hooks) imposed on the RTBNXH token by the gas mechanism.
- **No fee-token pricer duty.** With a custom gas token, a pricer contract must continuously maintain the gas-token/parent-token exchange rate, forever — an operator duty, a monitoring target, and an economic attack surface (a stale or manipulated rate overcharges users or starves the batch poster). Under ETH gas the rate is 1:1 by construction. The duty, the contract, and the attack surface do not exist.
- **Standard bridge architecture.** Deposits and withdrawals use the canonical Arbitrum ETH bridge; the rollup's BoLD stake token is the parent's standard **WETH gateway** token. No custom gateway, no token-mapping exceptions, and every wallet, explorer, and bridge UI works with RTBNXH's gas asset out of the box.
- **One asset to fund operations in.** Sequencer, batch poster, and validator wallets are funded in the parent's ETH — the same asset users pay gas in — on either option.

The RTBNXH token's role narrows to what it is actually for: governance and ecosystem alignment (ERC20Votes checkpoints, vesting vaults, published allocations), deployed on RTBNXH at genesis.

---

## 2. Options considered

Exactly two, per owner directive. (A third option evaluated earlier — an L3 on Robinhood Chain — is out of scope under the directive and is not reconsidered here.)

- **OPTION 1 — Ethereum-parent Orbit L2.** RTBNXH settles directly to Ethereum mainnet (testnet path: Ethereum Sepolia). This is Robinhood Chain's model.
- **OPTION 2 — Arbitrum One-parent Orbit L3.** RTBNXH settles to Arbitrum One, which itself settles to Ethereum (testnet path: Arbitrum Sepolia).

## 3. Comparison

| Axis | **Option 1 — Ethereum L2** | **Option 2 — Arbitrum One L3** |
|---|---|---|
| **Settlement security** | Strongest available. Fraud proofs, settlement, and DA verification all anchor on Ethereum directly; anyone can reconstruct RTBNXH state from Ethereum data and force an exit through Ethereum contracts even if every RTBNXH operator disappears. Security story is one sentence: "secured by Ethereum." | Security inherited through one intermediary. Arbitrum One is a mature, L2Beat **Stage 1** chain with years of operation and a large validator set — a strong parent. Exits route RTBNXH → Arbitrum One → Ethereum, so the exit path also depends on Arbitrum One's liveness and bridge; if Arbitrum One's sequencer halts, RTBNXH batch posting halts with it. |
| **Data availability** | Ethereum blobs (Rollup mode) — data on Ethereum itself, strongest guarantee. Alt-DA (AnyTrust DAC, Celestia/EigenDA/Avail) available at lower cost with added trust assumptions. | Batch data posted to Arbitrum One at Arbitrum prices; ultimate DA guarantee is Arbitrum One's own (Ethereum blobs underneath). Same Alt-DA menu available. For a chain whose core asset is permanent inscription data, AnyTrust's committee assumption needs explicit owner sign-off on either option — it is not a default. |
| **Sequencing** | RTBNXH's own sequencer (single operator at launch) on both options — identical. Difference is downstream: batch posting targets Ethereum directly. | Identical sequencer posture; batch posting targets Arbitrum One, so parent sequencer liveness is an added dependency for confirmation of batches. |
| **Parent-chain fees** | **Highest.** Every batch pays Ethereum blob fees, which scale with inscription volume — and RTBNXH is an inscription chain, so calldata-heavy traffic is the normal case, not the edge case. Operator wallets funded in mainnet ETH. The 65 KB protocol cap bounds worst-case DA spend per inscription and keeps this predictable, but the unit price is Ethereum's. | **Much lower.** Batches post at Arbitrum One fee levels; operator funding is Arbitrum One ETH — cheap to acquire, move, and spend. Structurally the cheapest *safe* operating profile of the two. |
| **Deployment costs** | Rollup creation and core contracts deploy on Ethereum mainnet — the most expensive gas venue for a one-time genesis, plus mainnet-ETH funding of all operator wallets from day one. | Rollup creation deploys on Arbitrum One at Arbitrum prices — a fraction of the Ethereum-mainnet genesis cost. Testnet rehearsal (Arbitrum Sepolia) is likewise cheaper to iterate on. |
| **Infrastructure requirements** | Sequencer + batch poster + validator(s) + archive/RPC + Blockscout, 24/7, plus an outsourced Ethereum RPC **and Beacon API** endpoint. One parent to monitor. Realistic self-hosted floor ≈ €360–520/mo bare metal; AWS ≈ $1,200–1,800/mo; RaaS ≈ 10× bare metal (quote-only). | Same node/explorer stack, plus monitoring of **two** parents (Arbitrum One, and Ethereum for the final exit hop). No Beacon API needed for the direct parent. Same hosting cost bands; lower variable (fee) spend on top. In both options the scarcest resource is one accountable engineer for upgrades, keys, and incidents — RaaS converts that into a bill, self-hosting converts the bill into a person. |
| **Bridge architecture** | Canonical Arbitrum ETH bridge, one hop: Ethereum ↔ RTBNXH. WETH gateway supplies the BoLD stake token. Deposits ~10 minutes. Simplest possible bridge surface. | Canonical bridge per hop: Ethereum ↔ Arbitrum One ↔ RTBNXH, WETH gateway on Arbitrum One for staking. Deposits still ~10 minutes per hop, but the withdrawal path is two sequential bridges (see latency below). No custom bridge code on either option — ETH gas keeps both fully standard. |
| **Long-term scalability** | Throughput ceiling is Nitro's on both. Ethereum blob capacity is shared with every L2 and priced accordingly — inscription volume growth bids against the whole ecosystem for DA. Scaling headroom exists (blob count increases on Ethereum's roadmap) but at Ethereum prices. | DA spend grows at Arbitrum prices, leaving far more margin to absorb inscription growth; the chain inherits Arbitrum One's own scaling roadmap. Trade-off: RTBNXH's ceiling is nested inside Arbitrum One's — acceptable at any plausible RTBNXH volume for the foreseeable future. |
| **Arbitrum Expansion Program (AEP) revenue share** | **10% of net protocol revenue, forever.** Nitro is BUSL-1.1; deploying an Orbit chain that settles anywhere other than Arbitrum One/Nova opts into the AEP — 10% of profit after operating/L1 costs (not gross fees), split 8% ArbitrumDAO / 2% Developer Guild, collected via AEP fee-router contracts. Nothing is owed while the chain runs at a loss; once it earns, the skim is permanent and cannot be renegotiated without migrating the chain. **This is a genesis-day decision.** | **0%.** Settling to Arbitrum One is exactly the case the license's Additional Use Grant exempts — no revenue share, ever. |
| **Withdrawal latency** | **~6 days 8 hours** to Ethereum (one BoLD challenge period at Robinhood-equivalent `confirmPeriodBlocks`; the owner can lengthen, not safely shorten). | **~13 days end-to-end to Ethereum**: ~6.4 days RTBNXH → Arbitrum One, then a second ~6.4–7 day period Arbitrum One → Ethereum. Withdrawal *to Arbitrum One* is the single-period ~6.4 days. Third-party fast bridges can mask either wait for users at a fee once the chain has volume — an ecosystem integration, not a launch dependency, on both options. |

---

## 4. Recommendation (one page)

**Adopt Option 2: RTBNXH as an Arbitrum One-parent L3, ETH gas, Ethereum-blob-equivalent data availability via the parent (Rollup mode), self-hosted or RaaS per the separate hosting decision.**

**Why — lowest complexity that meets the security and economic requirements:**

1. **It is the only option with no forever-rent.** The 10% AEP share on Option 1 is a permanent claim on protocol profit, locked in at genesis, payable precisely in the scenario where the chain succeeds. Option 2's exemption is structural (it is the license's intended case), not a promotional rate that can expire.
2. **The security delta is real but small in practice.** Option 1's exit path is stronger — one hop, anchored on Ethereum directly. But Option 2's parent is not a young corporate chain: Arbitrum One is L2Beat Stage 1, battle-tested for years, and itself settles to Ethereum. What RTBNXH gives up is exit *simplicity and speed*, not a sound security anchor. RTBNXH's own launch posture (single sequencer, upgrade council) is the weakest link under **either** option, and it is identical on both.
3. **Operating economics fit an inscription chain.** RTBNXH's traffic is calldata-heavy by design. Paying Ethereum blob prices for every batch (Option 1) makes the chain's core activity its largest variable cost; Arbitrum-priced posting (Option 2) keeps inscription fees low, which is the product. The 65 KB cap already bounds per-inscription DA spend — Option 2 multiplies that discipline by a cheaper venue.
4. **ETH gas compounds the simplicity.** On top of the settlement choice, the ETH-gas directive has already removed the pricer contract, the gas-token registration, and all non-standard bridge surface. Option 2 + ETH gas is the configuration with the fewest moving parts that still meets the requirements: canonical bridges on every hop, WETH staking, standard wallet/explorer support, one funding asset.

**The trade-offs, stated plainly:**

- **Withdrawals to Ethereum take ~13 days, not ~6 days 8 hours.** This is the single largest user-facing cost of Option 2. It is partially mitigable later with fast-bridge integrations, and withdrawals to Arbitrum One (where much of the ecosystem liquidity sits) take the single-period ~6.4 days.
- **Two parents to depend on and monitor.** Arbitrum One liveness gates RTBNXH batch posting. Operationally this is one more dashboard and one more status feed — a modest, known burden.
- **A nested ceiling.** RTBNXH's DA costs and throughput ultimately sit inside Arbitrum One's envelope. At any realistic inscription volume this is not binding, but it is a real structural fact.
- **If the owner's priority is instead the strongest possible exit guarantee and the simplest "secured by Ethereum" story** — and the 10% perpetual revenue share and Ethereum-priced operations are acceptable as the cost of that story — Option 1 is a defensible choice. That is a values/budget call, not a technical one, and it is the owner's to make. This ADR recommends; it does not decide.

**What this recommendation does *not* settle** (separate owner decisions, unchanged): data-availability mode if it were ever to move off the parent's rollup default, self-host vs RaaS, chain ID registration, ArbOS version at deploy time, founder allocation, and infrastructure budget.

---

## 5. Consequences if ratified

- `configs/` settlement blocks resolve to one parent (production: Arbitrum One, chain ID 42161; testnet: Arbitrum Sepolia, 421614), replacing the two-candidate `OWNER_DECISION` placeholders.
- The Orbit rollup template's `nativeToken` is the zero address (ETH gas); `stakeToken` is the parent WETH.
- Testnet rehearsal proceeds on Arbitrum Sepolia once a host/RaaS and budget are approved.
- The RTBNXH governance token deploys on RTBNXH at genesis under the contracts workstream's existing tests (both founder-allocation scenarios already verified).

## 6. Sources

`ARCHITECTURE-EVALUATION.md` (this folder), `~/workspace/research_notes/rtbnxh-evm-chain-20261201/robinhood-fork.md`, `~/workspace/research_notes/rtbnxh-evm-chain-20261201/infra-stack.md` — Arbitrum Orbit/AEP licensing terms, L2Beat staging, and cost bands as cited there (2026-12-01).

## 7. Approval gate

This ADR is a recommendation only. **No deployment — testnet or mainnet — is authorized by it.** Deployment proceeds only after the owner explicitly approves, per Section P of the launch directive: settlement architecture (this ADR's ratification), infrastructure provisioning and budget, founder allocation, deployment network, contract addresses and initial allocation, and the final security assessment. Paid infrastructure is not provisioned before that approval.

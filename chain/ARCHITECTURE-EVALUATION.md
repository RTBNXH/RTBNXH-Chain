# RTBNXH — Architecture Evaluation: Settlement Options

**Date:** 2026-12-01 · **Phase:** 3 (evaluation + preparation only)
**Status:** No option is selected. No deployment has been made or authorized by this document.
**Sources:** `robinhood-fork.md` and `infra-stack.md` (RTBNXH research notes, 2026-12-01), Arbitrum Orbit/AEP documentation as cited there. Items the research flagged as inference are flagged again here.

---

## 0. What is already fixed (not part of this decision)

- **Stack:** Arbitrum Orbit / Nitro, mirroring Robinhood Chain's architecture.
- **Gas token:** RTBNXH — a plain ERC-20 (ERC20Votes, hard 21M cap, mint-once; contracts workstream) deployed on the parent chain and used as the Orbit custom gas token. This creates a **permanent fee-token pricer duty on every option below** (see §4).
- **Protocol:** RTBNXH Inscription Protocol v1 (65,536-byte max payload) runs at the application layer and is identical on every option.
- **The chain's own trust posture** (single-operator sequencer at launch, whitelisted validators, multisig upgrade council) is a separate owner decision that applies on top of whichever settlement parent is chosen. L2Beat will grade it publicly either way.

The only question this document answers: **what does RTBNXH settle to?**

---

## 1. The three options at a glance

| | **A. Ethereum L2** | **B. Arbitrum One L3** | **C. Robinhood Chain L3** |
|---|---|---|---|
| Parent | Ethereum mainnet (1) | Arbitrum One (42161) | Robinhood Chain (4663) |
| Relationship to Robinhood | **Exactly Robinhood's model** | Cousin — same stack, different parent | Child of Robinhood's chain |
| AEP revenue share | **10% of net protocol revenue, forever** | **0%** (license exemption) | **10% of net protocol revenue** *(inference — see §2)* |
| Withdrawal to Ethereum | ~6 d 8 h (one challenge period) | ~13 days (two challenge periods) | ~13 days (two challenge periods) |
| Batch-posting cost | Highest (Ethereum blobs) | Much lower (Arbitrum fees) | Lowest-ish (Robinhood fees) |
| Security anchor | Ethereum directly | Ethereum via Arbitrum One (Stage 1) | Ethereum via Robinhood Chain (**Stage 0**) |
| Ecosystem continuity | None with existing RTBNXH items | None direct | **Highest** — RTBNXH's ordihood items already live on the parent |

---

## 2. Arbitrum Expansion Program (AEP) revenue share

Verified from Arbitrum Foundation terms (research §2.1):

- Nitro is **BUSL-1.1**. Deploying a chain that settles to **Arbitrum One or Nova** is free under the Additional Use Grant — no revenue share, ever.
- Deploying anywhere else (an Ethereum-settled L2, or an L3 on another parent) opts into the **AEP: 10% of net protocol revenue** (profit after operating/L1 costs — not gross fees), split 8% ArbitrumDAO / 2% Developer Guild, collected via AEP fee-router contracts. Robinhood Chain pays this today.
- **Option A (Ethereum L2): 10%.** Certain — this is Robinhood's own arrangement.
- **Option B (Arbitrum One L3): 0%.** Certain — this is the exemption the license is built around.
- **Option C (Robinhood Chain L3): 10%, flagged as inference.** The research concluded the AEP covers L3s on non-One/Nova parents, and a 2024 ArbitrumDAO temperature check extended the program to any parent chain. This reading is well-supported but was labeled **[Inference]** in the research; it must be confirmed against the AEP terms in force at deploy time before anyone budgets around either answer.

**What 10% means in practice:** nothing while the chain runs at a loss (the share is on *net* revenue), and a permanent 10% skim on profit once it earns. It is a forever term, not a launch fee — it cannot be renegotiated later without migrating the chain, which in practice means it is a genesis-day decision.

---

## 3. Security assumptions inherited

All three options share RTBNXH's *own* trust assumptions (our sequencer can censor/delay, our council can upgrade). What differs is what sits **underneath** — whose bridge, sequencer, and upgrade keys a user's exit path ultimately depends on.

**A. Ethereum L2.** Settlement, DA (blobs), and fraud-proof verification all happen on Ethereum. Anyone can reconstruct RTBNXH state from Ethereum data and force an exit through Ethereum contracts after the challenge period, even if every RTBNXH operator disappears. This is the strongest and simplest story to tell users: "secured by Ethereum," with only RTBNXH's own Stage-0-style choices (sequencer, council) as caveats — the same posture Robinhood Chain presents.

**B. Arbitrum One L3.** Exits route RTBNXH → Arbitrum One → Ethereum. Arbitrum One is a mature, L2Beat **Stage 1** chain with a large validator set and years of operation — a substantially stronger parent than Robinhood Chain today. Costs of the extra hop: two sequential challenge periods (§5), two parents' liveness to depend on, and a security story that needs one more sentence ("settles to Arbitrum One, which settles to Ethereum"). If Arbitrum One's sequencer halts, RTBNXH's batch posting halts with it.

**C. Robinhood Chain L3.** Exits route RTBNXH → Robinhood Chain → Ethereum. The parent is **Stage 0**: a single corporate sequencer, 2 whitelisted validators, a 7-of-8 Security Council that can upgrade **instantly with no exit window**, and a transaction-filterer precompile that lets an authorized party force specific transactions to fail. RTBNXH would inherit all of that underneath its own choices — including the tail risk that Robinhood changes terms, deprecates the chain, or that its filterer/council interferes with our batch poster's parent-chain transactions. In exchange: the parent is where RTBNXH's audience and inscriptions already are, and moving value between RTBNXH and Robinhood Chain is one short hop instead of a cross-ecosystem bridge.

**Honest summary:** A maximizes independence and exit strength. B keeps near-equal practical security with a stronger-than-Robinhood parent and zero license rent. C maximizes ecosystem continuity at the price of building on the least decentralized parent of the three — a corporation's Stage-0 chain.

---

## 4. What each option means for the gas token + fee-pricer duty

The fee-token pricer exists on **all three** options, because RTBNXH (not ETH) is the gas token:

- Users pay gas in RTBNXH. The batch poster pays the parent chain in the **parent's** gas token. The pricer contract sets the RTBNXH/parent exchange rate that reconciles the two. A stale rate overcharges users or under-reimburses the batch poster; a manipulated rate is an economic attack surface. It needs an assigned operator, an update cadence, and monitoring — forever.
- **A (Ethereum parent):** the pricer tracks RTBNXH/ETH. Operator wallets (batch poster, validators) must be kept funded in **mainnet ETH** — the most expensive funding rail, and blob fees are paid in it too.
- **B (Arbitrum One parent):** the pricer still tracks RTBNXH/ETH (Arbitrum One's gas is ETH), but operator funding is Arbitrum-One ETH — cheap to move and spend. Same duty, smaller bills.
- **C (Robinhood parent):** same RTBNXH/ETH pricer shape (Robinhood's gas is also ETH), cheapest posting — but operator ETH must be bridged into Robinhood Chain and held there, adding Robinhood's bridge/council to the list of things that can strand an operator wallet.

There is no option without the pricer. If the owner ever wants to drop the duty entirely, the only route is ETH gas (zero address as native token), which contradicts the current RTBNXH-gas-token direction and would itself be an owner decision to revisit explicitly.

---

## 5. Bridge latency / withdrawal times

Optimistic-rollup withdrawals are bounded by the BoLD challenge period, set by `confirmPeriodBlocks` at deployment (Robinhood-equivalent ≈ **6 days 8 hours**). Figures below assume Robinhood-equivalent configuration on every hop; the owner can lengthen, not safely shorten, these numbers.

| Path | Time | Notes |
|---|---|---|
| Deposit parent → RTBNXH (any option) | ~10 min | Standard Arbitrum bridge behavior |
| **A:** RTBNXH → Ethereum | **~6 d 8 h** | One challenge period |
| **B:** RTBNXH → Arbitrum One | ~6.4 days | Then Arbitrum One → Ethereum is a **second** ~6.4–7 d period → **~13 days end-to-end** |
| **C:** RTBNXH → Robinhood Chain | ~6.4 days | Then Robinhood → Ethereum ~6 d 8 h → **~13 days end-to-end** |
| **C only:** RTBNXH ↔ Robinhood Chain ecosystem | ~6.4 d withdrawal / ~10 min deposit | The fast internal hop that is Option C's main UX prize |

Third-party fast bridges (liquidity networks) can mask these waits for users at a fee, on any option, once the chain has volume — they are an ecosystem integration, not a launch dependency.

---

## 6. Data availability options and costs

- **Ethereum blobs (Rollup mode)** — Robinhood's choice. Strongest guarantee (data on Ethereum), and the **dominant variable cost** on Option A: every batch pays Ethereum blob fees that scale with inscription volume — and RTBNXH is an inscription chain, so calldata-heavy traffic is the normal case, not the edge case. On L3 options (B/C), batch data is posted to the parent chain instead, at parent prices — structurally far cheaper.
- **AnyTrust (DAC committee)** — available on any option. Data held by a committee under an honesty assumption; posting cost collapses to a signature. Cheapest mode, weakest guarantee: if the committee withholds data, state reconstruction depends on them. For a chain whose core asset is permanent inscription data, this trade deserves explicit owner sign-off, not a default.
- **Alt-DA (Celestia / EigenDA / Avail)** — middle path on cost, external dependency and integration work; data-availability sampling guarantees differ per provider.

**Interaction with the 65 KB protocol cap:** the cap is also a cost control. At 65,536 bytes max per inscription, worst-case DA spend per inscription transaction is bounded and predictable on every DA mode — one of the quiet economic benefits of the owner's cap decision.

---

## 7. Operational burden

Common to all options (from the infra research): sequencer + batch poster + validator(s) + archive/RPC nodes + Blockscout, 24/7, plus an outsourced parent RPC/Beacon endpoint, plus the fee-pricer duty (§4), plus Nitro/ArbOS upgrades and key management. Realistic self-hosted floor ≈ **€360–520/mo** bare metal (two Hetzner-class boxes); AWS equivalent ≈ $1,200–1,800/mo; RaaS (Conduit/Caldera-class) is quote-only at roughly 10× bare metal, with Conduit additionally taking ~5% of sequencer profit on mainnet plans. The $100 AWS free-plan credit funds ~2–3 days of a minimal stack and its auto-close terms make it unsafe for production data — testnet/experiments only.

Differences by option:

- **A:** highest parent-gas spend and funding vigilance (mainnet ETH wallets); one parent to monitor; AEP fee accounting added.
- **B:** cheapest *safe* operations; two parents to monitor (Arbitrum One + Ethereum for the last hop); no AEP accounting.
- **C:** cheapest posting; two parents to monitor, one of which is a young Stage-0 chain whose operator can change the rules — add "watch Robinhood's governance/announcements" to the ops checklist permanently; AEP accounting (per §2, to be confirmed).

In all cases the scarcest resource is not servers — it is **one accountable engineer** for upgrades, keys, and incidents. RaaS converts most of that burden into a bill; self-hosting converts the bill into a person.

---

## 8. Modular configuration strategy (how nothing here locks us in early)

The settlement choice is deliberately kept to **one section of one config file per environment**, so deciding late — or even switching the *testnet* parent to rehearse two options — touches configuration, not application code:

1. **Single source of truth:** `chain/configs/<environment>.json` (local-devnet / testnet-sepolia / production). Each file has the same sections: `settlement`, `chain`, `gasToken`, `sequencer`, `dataAvailability`, `rpc`, `explorer`, `keys`.
2. **Settlement is data, not code.** `settlement.parentChain / parentChainId / parentRpcEnvVar` is the only place the parent appears. The Orbit deployment parameters (`configs/orbit-rollup-params.template.json`) and the Nitro node's chain config JSON are **generated from** the environment file at build time — never hand-edited per option.
3. **Secrets are env-var references only** (`${RTBNXH_SEQUENCER_KEY}` etc.). No key material exists in any config, template, or this repository.
4. **Applications never learn the settlement.** The indexer and platform consume exactly two values — an RPC URL and a chain ID — from config. Settlement, DA mode, and parent choice are invisible to them, so Options A/B/C are interchangeable from the app layer's perspective. The local devnet (chain ID 31337, no settlement at all) proves this: the same indexer/platform code develops against a node with *no* parent.
5. **Node config maps 1:1.** A Nitro node's `--chain.*`, `--parent-chain.connection.*`, and `--node.data-availability.*` flags are populated from the `chain`, `settlement`, and `dataAvailability` sections respectively; swapping parents is a flag change plus a fresh genesis — which is exactly why the decision can wait until testnet rehearsals are done, but **cannot** wait past mainnet genesis (a production chain cannot change parents without a full migration/relaunch).

---

## 9. Decision brief — for DeWayn (one page)

**You are choosing the ground RTBNXH stands on. Everything else is already decided or downstream of this.**

**Q1. Settlement parent (pick one):**
- ☐ **Ethereum L2** — Robinhood's exact model. Strongest exits (~6 d 8 h to Ethereum), simplest story. Costs: 10% of net revenue to Arbitrum forever + the highest running costs (Ethereum blob fees, mainnet-ETH operator wallets).
- ☐ **Arbitrum One L3** — **Zero** license rent. Near-equal practical security (Arbitrum One is Stage 1, far more mature than Robinhood's chain). Cheaper to run. Costs: ~13-day end-to-end withdrawals to Ethereum; one extra hop in every explanation.
- ☐ **Robinhood Chain L3** — Your existing audience and ordihood inscriptions are one hop away. Cheapest posting. Costs: 10% rent (to be confirmed), ~13-day exits to Ethereum, and your chain's foundation is a corporation's Stage-0 chain that can change its rules.

**Q2. Data availability:** ☐ Ethereum blobs (strongest, priciest) · ☐ AnyTrust committee (cheapest, trust assumption on your permanent inscription data) · ☐ Alt-DA (middle). *Can be rehearsed on testnet before final call.*

**Q3. Operations:** ☐ Self-host bare metal (~€360–520/mo + an accountable engineer) · ☐ RaaS vendor (quote-only, ~10× the cost, live in days–weeks, vendor dependence).

**Q4. Chain identity:** ☐ Approve registering a unique chain ID and picking the final ArbOS version at deploy time (Robinhood runs ArbOS 61).

**Also required before any mainnet step (from the directive's approval gates):** infrastructure budget sign-off · founder allocation (0.5% vs 1% — contracts are built for either, one-line change) · deployment network confirmation · contract addresses & initial allocation review · final security assessment.

**What your answer unlocks:** Q1 + a testnet budget approval → a public testnet on the matching test parent (Ethereum Sepolia / Arbitrum Sepolia / Robinhood Testnet), where the indexer, platform, and token are rehearsed end-to-end before mainnet is discussed again.

*Nothing in this brief is pre-approved. The research recommendation, for the record and no stronger than that: Option B (Arbitrum One L3) is the only option with no forever-rent and a stronger parent than Robinhood's — but Option C is the only one that keeps your existing Robinhood Chain ecosystem one hop away, and that continuity may be worth more than the rent. That trade is a business call, and it is yours.*

# RTBNXH — Phase 5 Mission 1: Risk Register

**Date:** 2026-12-01 · Likelihood / Impact: Low · Medium · High ·
Critical (impact only). Severity = likelihood × impact in this
project's actual posture (pre-testnet, no live funds). **Owner** =
who can retire the risk: *Engineering* (build/test work), *Ivan*
(decision, funds, access, or acceptance), or *Both*.

| ID | Risk | Likelihood | Impact | Severity | Owner |
|---|---|---|---|---|---|
| R-01 | Sandbox cannot run containers → Nitro/Blockscout runtime unproven | Certain (measured) | High | **High** | Ivan (host) |
| R-02 | Public testnet unfunded & unhosted → deployment slips, momentum loss | High (today's state) | Medium | **High** | Ivan |
| R-03 | Single-operator trust model (sequencer = poster = validator = owner) | Certain at launch | High | **High** | Both |
| R-04 | Unaudited market contracts → escrow/AMM flaw with user funds | Medium | Critical | **High** | Both |
| R-05 | No formal security audit performed (whole system) | Certain (recorded) | High | **High** | Both |
| R-06 | Indexer is sole ownership source of truth; live verification incomplete; no reorg handling exercised | Medium | High | **High** | Engineering |
| R-07 | Production key management undefined (single-key custody pattern from testnet carried forward) | Medium | Critical | **High** | Ivan |
| R-08 | Topology reversal re-opens AEP: Ethereum-L2 option = 10% of net protocol revenue forever | Low (ADR recommends L3) | High | **Medium** | Ivan |
| R-09 | GitHub publication blocked (App repo selection) → no CI, no release, no merge protection | Certain (today) | Medium | **Medium** | Ivan |
| R-10 | Token distribution / airdrop without U.S. counsel → securities-law exposure | Medium | High | **High** | Ivan |
| R-11 | Withdrawal latency (~13 days to Ethereum on the recommended L3) misread by users as lost funds | High | Medium | **Medium** | Both |
| R-12 | Royalty non-enforcement outside the project's own escrow → creator-expectation gap | Certain (by design) | Medium | **Medium** | Both |
| R-13 | Local-finality semantics misread as production finality in ops/monitoring | Medium | Medium | **Medium** | Engineering |
| R-14 | Platform↔indexer API mismatch ships unnoticed (live path never exercised) | Medium | Medium | **Medium** | Engineering |
| R-15 | Dependency/toolchain drift (Nitro, ArbOS, SDK, OZ versions move before deployment) | Medium | Medium | **Medium** | Engineering |
| R-16 | Permanent inscription content → moderation/legal exposure on platform surfaces | Medium | Medium | **Medium** | Ivan |
| R-17 | Free-plan cloud account auto-close if production data ever lands on it | Low | High | **Medium** | Ivan |

---

## Detail

### R-01 — Sandbox cannot run containers
- **Evidence:** `docs/deployment-readiness.md` Part B — Docker 29.1.3
  installs, the daemon starts, images pull; **every** container start
  fails: `runc … join container mntns: setns: operation not permitted`,
  identically with `--privileged` and `--network none`. Root cause
  measured: the VM itself runs inside a user namespace
  (`uid_map 0 131072 65536`) with seccomp filtering + NoNewPrivs; IPv4
  forwarding also disabled. RAM is a second, independent wall
  (~1.2 GiB available vs a two-chain + explorer stack).
- **Consequence:** the Nitro test-node, the `infrastructure/` compose
  stack, and Blockscout have **zero** runtime evidence. All Phase 2
  §12 runtime acceptance items stay host-gated.
- **Mitigation:** provision a real Docker host (≥4 cores, ≥16 GB RAM,
  ≥100 GB disk — `docs/deployment-readiness.md` B4); treat first boot
  as a rehearsal (image tags are placeholders to pin —
  `infrastructure/README.md`). No engineering workaround exists
  inside this VM; do not simulate one and call it Nitro.

### R-02 — Public testnet unfunded & unhosted
- **Evidence:** deployer balance on Arbitrum Sepolia verified **0**
  (live RPC query); funding target 1.5 Sepolia ETH (estimate,
  itemized); the deployment script's funding gate **refused** in
  dry-run with the exact shortfall (`chain/testnet/README.md`).
  Faucet attempts to date have not closed the gap (public faucets
  typically drip less than the 1 ETH validator stake alone).
- **Consequence:** chain ID 782694 stays proposed, not real; every
  downstream runtime item (node, explorer, indexer namespace, bridge
  activation) queues behind it.
- **Mitigation:** Ivan funds `0xf2ccf8C2c715Ad0e147745F9Cc8a36e7dCf836C5`
  (address from `chain/testnet/README.md`) to ≥ 1.5 Sepolia ETH on
  Arbitrum Sepolia, or designates his own wallet; host per R-01.

### R-03 — Single-operator trust model
- **Evidence:** testnet design consolidates owner + sequencer + batch
  poster + validator into one address, stated plainly in
  `chain/testnet/README.md` ("That is a single-operator test network,
  not a decentralized one"). ADR-001 §4 notes RTBNXH's own launch
  posture is the weakest link under **either** settlement option.
  Sequencer outage = chain outage; the private sequencer queue
  (~1024 entries / ~12 s) means outage-window transactions expire
  (`infrastructure/runbooks/sequencer-outage.md` per Phase 1 record).
- **Mitigation:** production role separation is already a recorded
  requirement (multisig owner, distinct poster/staker keys,
  independent validator) — it must be *implemented and rehearsed*,
  not just required; HA sequencer pair per `infrastructure/README.md`
  scale-out order. Never describe the launch posture as decentralized
  in any copy.

### R-04 — Unaudited market contracts
- **Evidence:** `docs/security.md` — no audit exists. Market suite is
  strong locally (26/26 incl. a reentrancy-attack test; settlement
  proven to the wei) but carries recorded limits: royalty terms are
  seller-declared and cannot be verified on-chain (front-ends must
  flag mismatches); a deposit whose ID's first 4 bytes collide with a
  function selector (~2⁻³² per function) cannot be escrowed; fixed
  price only; no fuzz testing yet (Phase 2/4 records).
- **Mitigation:** independent audit + fuzz/invariant suites before any
  public trading (already a hard gate in the owner's directives);
  launch with value caps; keep the review gate in the platform Swap/
  Market activation copy (already present — `platform/README.md`).

### R-05 — No formal security audit performed
- **Evidence:** `docs/security.md`, verbatim: "The Phase 5 security
  audit has NOT been performed yet… Nothing in this repository may be
  described as audited or production-secure." The completion matrix
  independently confirms the claim is accurate
  (`docs/completion-matrix.md`).
- **Status note:** the Phase 4 §10 scan battery (dependency audits,
  secret scan, static analysis, exposure review) is **PENDING — in
  flight at the time of this register**; its results, when they land,
  reduce but do not retire this risk (scans ≠ audit).
- **Mitigation:** complete the scan battery → remediate → internal
  audit pass → independent audit before mainnet / public bridge /
  public trading (all already gated on it).

### R-06 — Indexer as ownership source of truth
- **Evidence:** `docs/architecture.md` — "The indexer is therefore
  the ownership source of truth for every surface." Against that:
  (a) final live-verification numbers are **PENDING** — the results
  section of `indexer/README.md` is empty and the API crosscheck had
  not run at matrix time; (b) **reorg handling has never been
  exercised** — the README's own limits say proof ranges are deep
  history and a production deployment "should hold a 2-block
  confirmation buffer" (not implemented as a finalization rule);
  (c) crash-recovery / rollback-replay untested; (d) sampled-window
  numbering is seeded from a third-party API (`indexer/README.md`).
- **Consequence:** a silent derivation bug corrupts displayed
  ownership everywhere at once, including market decisions.
- **Mitigation:** finish + publish the live verification and
  crosscheck (diff = 0 or every diff rule-explained); add
  confirmation-buffer finalization, reorg rollback-replay tests, and
  crash-recovery tests; commission a second independent indexer
  implementation and diff outputs continuously.

### R-07 — Production key management
- **Evidence:** the only operator key in existence is the testnet
  deployer key, generated 2026-12-01 and held as a single file
  (mode 600) on this sandbox VM; the deployment flow takes it from
  `DEPLOYER_PRIVATE_KEY` env at execution time
  (`chain/testnet/README.md`). No multisig exists; no production key
  ceremony, backup, or rotation procedure is documented anywhere in
  the tree. Genesis beneficiary/multisig addresses are likewise not
  yet supplied (`contracts/README.md`).
- **Consequence:** carrying the testnet pattern into production would
  put chain ownership, poster funds, and validator stake behind one
  key on one machine.
- **Mitigation:** before any mainnet step: multisig chain owner
  (Safe-class), hardware-backed signer keys, separated poster/staker
  keys with limited balances, documented ceremony + recovery. Ivan
  owns the decisions; engineering owns the runbook.

### R-08 — AEP revenue terms if topology changes
- **Evidence:** `chain/ADR-001-settlement.md` §3 — an Orbit chain
  settling anywhere other than Arbitrum One/Nova owes the Arbitrum
  Expansion Program **10% of net protocol revenue, forever** (8%
  ArbitrumDAO / 2% Developer Guild), locked in at genesis and not
  renegotiable without migrating the chain. The recommended L3
  option is the license's exempt case (0%).
- **Consequence:** ratifying Option 1 (Ethereum L2) for its exit
  story silently accepts a perpetual revenue share; the decision is
  effectively irreversible post-genesis.
- **Mitigation:** none needed if ADR-001 is ratified as recommended.
  If Ivan prefers Option 1, the AEP cost must be an explicit,
  recorded part of that decision — not discovered later.

### R-09 — GitHub publication blocked
- **Evidence:** pushes fail **403 "Resource not accessible by
  integration"**; the Muse GitHub App's repository selection omits
  RTBNXH-Chain; the repo holds only generated initial commit
  `76501e7f` (`docs/deployment-readiness.md` §A6). CI
  (`.github/workflows/ci.yml`) has therefore never run on GitHub, and
  branch protection / required checks cannot be configured.
- **Mitigation:** Ivan: Settings → Applications → Installed GitHub
  Apps → Meta Muse AI → Repository access → add RTBNXH-Chain →
  Save. Minutes of work; unblocks publication, CI, and releases in
  one step.

### R-10 — Distributions without counsel (regulatory)
- **Evidence:** tokenomics includes a Community & airdrops bucket
  (10%, 2,100,000 — `contracts/README.md`); the project's own
  tokenomics research flags Howey/Tomahawk risk and recommends U.S.
  counsel before any airdrop/distribution (`docs/tokenomics.md`).
  The token is ERC20Votes governance — distribution mechanics and
  marketing language materially affect its legal posture.
- **Mitigation:** no airdrop, public sale, or distribution of any
  bucket until Ivan has U.S. counsel's written guidance; keep all
  public copy to the verified-facts discipline already in force
  (inscriptions/on-chain work; no listing or return promises).

### R-11 — Withdrawal-latency expectation risk
- **Evidence:** ADR-001 §3/§4 — recommended L3: ~6.4 days to Arbitrum
  One, ~13 days end-to-end to Ethereum. The platform Bridge view
  already displays these values (`platform/README.md`).
- **Mitigation:** keep the numbers prominent in every bridge surface;
  fast-bridge integrations only after volume exists (ecosystem
  integration, not a launch dependency — ADR-001 §3).

### R-12 — Royalty enforcement limit
- **Evidence:** spec §8 + `docs/security.md` — royalties are
  enforceable only inside the project's own escrow; peer-to-peer
  transfers cannot be forced to pay. The market contract enforces
  the 2500 bps cap on seller-declared terms but cannot verify them
  against the collection key on-chain.
- **Mitigation:** platform already surfaces the escrow-only note in
  collection detail (`platform/README.md`); creator-facing copy must
  never promise universal royalty enforcement.

### R-13 — Local finality misread
- **Evidence:** `docs/completion-matrix.md` observation 2 and
  `services/tx-monitor/VERIFICATION.md` — on Hardhat the `finalized`
  tag equals head, so local tooling labels 1-confirmation txs
  "finalized"; the monitor's estimate mode is labeled
  (`finalizedIsEstimate: true`) but a hurried reader can still
  over-claim.
- **Mitigation:** keep the estimate flag in every UI/report; on the
  real chain, wire finality to L1-posted state and re-verify the
  monitor + ops-center finality detectors against Nitro semantics
  (currently inferred — `services/ops-center/VERIFICATION.md`).

### R-14 — Platform ↔ indexer integration mismatch
- **Evidence:** platform default API base `http://localhost:8739/api`
  vs indexer CLI serving bare routes on port 8463; the live fetch
  path "has not been exercised against a real API — only the fallback
  is verified" (`platform/README.md`, "Not verified";
  `developers/README.md` notes the base is deployment-specific).
- **Mitigation:** one integration run (indexer serving → platform
  pointed at it → harness + manual pass) and a single canonical API
  base recorded in both READMEs; add the pairing to CI once GitHub
  access lands (R-09).

### R-15 — Toolchain / version drift
- **Evidence:** testnet config pins SDK 0.28.0 / nitro-contracts 3.2 /
  ArbOS 51 as of 2026-12-01 (`chain/testnet/README.md`); infra image
  tags are "recent-stable placeholders to pin exactly at deploy
  time" (Phase 1 record; `infrastructure/README.md` step 4);
  contracts pin OpenZeppelin 5.4.0 (`contracts/README.md`).
- **Mitigation:** re-validate config + tags against current releases
  at deployment time (the Orbit template's field names are already
  flagged for re-validation — `docs/deployment-readiness.md` §A4);
  Dependabot is configured for dependency PRs once publication lands.

### R-16 — Permanent content / platform moderation
- **Evidence:** `docs/security.md` — "inscription content is
  permanent, so content policy operates on the platform's own
  surfaces, not on chain data." The platform renders arbitrary
  inscribed HTML in a sandboxed iframe (`platform/README.md`).
- **Mitigation:** a written content policy + a hide-list mechanism on
  platform/indexer surfaces before public launch; the sandbox pattern
  stays as-is (it is the correct containment).

### R-17 — Free-plan cloud auto-close
- **Evidence:** `infrastructure/README.md` — a free-plan cloud
  account's $100 credit "is experiment money — and free-plan
  auto-close terms make it actively dangerous as the home of
  production chain data" (the owner's AWS free plan expires
  2027-05-30 or when credits run out).
- **Mitigation:** production chain data never lives on the free-plan
  account; hosting decision (R-01/R-02) should name the paid host
  explicitly.

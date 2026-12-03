# RTBNXH — Production-Readiness Assessment (Phase 5 M9 Capstone)

**Date:** 2026-12-01 · **Scope:** every phase's evidence, folded into one
canonical assessment. **Governing rule (Phase 5 directive, M9):**
testnet success is not production readiness — and the public testnet
is **not deployed yet**, so this report grades three tiers separately
and never lets a lower tier's evidence impersonate a higher one:

- **PROVEN LOCALLY** — executed and verified in this environment.
- **READY FOR TESTNET** — packaged, gated, and executable the moment
  the owner's Gate A inputs land.
- **REQUIRED FOR PRODUCTION** — not started, not decided, or not
  independently verified; each item names its owner.

Every number below traces to a cited document. Where documents
disagree, both are cited and the disagreement is stated (§7).

---

## 1. Executive verdict

**Tier 1 — Local: PROVEN.** Everything that can execute without a
container runtime or a funded wallet has been executed and verified:
contracts under unit, fuzz, and invariant suites with zero bugs found
(`docs/phase5/contract-fuzz-report.md`); the protocol exercised
end-to-end including a full inscribe → index → register → token →
list → buy → verify journey run twice with identical results
(`docs/phase6/e2e-integration-test.md`); the indexer verified against
live Robinhood Chain data (crosscheck 135/135 strict fields,
RTBNXH catalog reconciliation 20/20 MATCH) and hardened with reorg
rollback/replay and crash recovery proven on real chains
(`docs/phase5/indexer-hardening.md`); platform at 186/186 harness
checks plus a 12/12 live-indexer integration proof (same sources).
The local activation node is **not currently running** — it is a
preserved snapshot (`backups/local-network-20261201/`, recovery from
backup proven 7/7; state also at `chain/local-activation/state/`),
not a live service, and nothing in this report treats it as one.

**Tier 2 — Testnet: READY, gated only on the owner.** The deployment
package is complete and self-guarding: SDK-validated config, a
manifest with the deployer key verified by derivation (MATCH), a
funding gate proven to refuse at balance 0 with the exact 1.5 Sepolia
ETH shortfall (`chain/testnet/DEPLOYMENT-MANIFEST.md` §§2, 10), and a
deterministically predicted rollup address. What is missing is not
engineering: Gate A funding (deployer balance 0), a Docker-capable
host (this VM provably cannot run any container —
`docs/deployment-readiness.md` Part B), and the owner's go. Two
residual items the manifest does not itself carry are named in §4 —
neither blocks the deployment transaction; one (F-02 disposition)
blocks the testnet *release tag*.

**Tier 3 — Production: NOT READY.** This is not a close call and is
not softened: no independent security audit has ever been performed;
production key management does not exist (the only operator key is a
single testnet file on a sandbox VM); no part of the production stack
has ever run in a container anywhere; the settlement decision
(ADR-001) is still *Proposed*, carrying a permanent 10%-of-net-revenue
term on one of its two branches; the founder allocation, market fee,
treasury, and indexer production storage are all undecided; and no
token distribution may be designed before U.S. counsel review.
Thirteen production blockers are enumerated in §3. The shortest path
runs through the testnet first (§6) — production readiness is graded
on evidence that mostly cannot exist until the testnet has lived.

---

## 2. Area assessments

### 2.1 Protocol / specification
- **Status: Proven locally.**
- **Strongest evidence:** spec v1 rules exercised by the indexer
  suites, the platform harness, and the SDK validators; the WS10 E2E
  ran the full §3–§9 journey twice with identical verdicts, including
  negative controls (unbound deploy correctly void)
  (`docs/phase6/e2e-integration-test.md` Steps 4, 6). The 65,536-byte
  cap was enforced exactly in three independent places (devnet gas
  probe: 65,536 B at exactly 2,642,440 gas, `docs/completion-matrix.md`;
  indexer boundary tests 65,536 valid / 65,537 rejected,
  `docs/phase5/indexer-hardening.md` §1; SDK example 02 rejection).
- **Top remaining gap:** divergence D2 stands by design — collection
  and `rtbnxh-20` ledgers are derived in the platform/SDK, not the
  indexer (`docs/phase6/standards.md` D2). Surfaces must keep labeling
  that state platform-derived until an indexer ledger exists.

### 2.2 Contracts (token, vesting, market, AMM, registry)
- **Status: Proven locally.**
- **Strongest evidence:** unit suites — token 20/20 Hardhat + 20/20
  Foundry, market+AMM 26/26, registry 18/18 (all re-executed in
  `docs/release-readiness.md` §1 with no drift). Fuzz/invariant pass:
  25 fuzz tests at 10,000 runs each and 8 invariants (token 128×64,
  8,192 calls; market 256×500, 128,000 calls, 0 reverts) — **no
  contract bugs found** (`docs/phase5/contract-fuzz-report.md`).
  Settlement split proven to the wei; a reentrancy attack test fails
  both re-entries (`docs/completion-matrix.md`). Registry deployed
  locally and verified against a real inscription (creator-match and
  content-hash-match PASS, `contracts/registry/DEPLOYMENT-LOCAL.md`).
- **Top remaining gap:** no independent audit (PB-1). Known honest
  limits stand: royalty terms are seller-declared and unverifiable
  on-chain; a deposit ID colliding with a function selector (~2⁻³²
  per function) cannot be escrowed (`docs/phase5/risk-register.md`
  R-04 detail).

### 2.3 Indexer
- **Status: Proven locally** (the largest single improvement since
  the M1 audit, where this area was PENDING).
- **Strongest evidence:** live 4663 verification completed — sanity
  34/34 against the verified database, Ordihood API crosscheck
  **135/135 strict fields, 0 unexplained owner mismatches**, RTBNXH
  catalog reconciliation **20/20 MATCH** with zero diffs
  (`docs/phase5/indexer-hardening.md` §§0, 5). Hardening suites:
  namespaces 35/35, local-chain end-to-end against the real market
  contract 30/30, content-header tests 11/11, reorg + crash recovery
  15/15 — including a SIGKILL mid-scan (800 blocks committed)
  recovering to a field-for-field match with the uninterrupted
  control. Confirmation buffer (default 2) implemented. F-03 closed
  (see §2.9). D1 closed: the indexer now honors
  `rtbnxh_protocol_Transfer` under the RTBNXH namespace and the
  Ordihood topic under 4663, each namespace applying only its own
  event (contrast run, §1 of the hardening report).
- **Top remaining gap:** production storage is undecided — the
  shipped indexer is SQLite while `infrastructure/` provisions
  Postgres (backlog P1-4, PB-8). Also unproven: a long live run
  against RTBNXH's own chain (none exists yet) and a second
  independent implementation for continuous diffing (P2-3).

### 2.4 Platform
- **Status: Proven locally.**
- **Strongest evidence:** harness **186 passed, 0 failed** (146-check
  baseline intact + 40 Phase 6 creator/command-center checks,
  `docs/phase6/creator-command-center.md` §3); live integration proof
  **12/12** against a real indexer serving the verified 4663 database
  — all 135 inscriptions rendered from live responses
  (`docs/phase5/indexer-hardening.md` §3). Market settlement mirrors
  the contract's BigInt math exactly; unconfigured services present
  honest unconfigured states, never fabricated data.
- **Top remaining gap:** never run against testnet services (all
  testnet service URLs ship empty by design); WalletConnect project
  ID not yet supplied (config slot reserved, zero-code-change swap).

### 2.5 Developer SDK & examples
- **Status: Proven locally.**
- **Strongest evidence:** all five original examples executed live on
  a fresh devnet with on-chain deltas verified
  (`developers/EXAMPLES-VERIFIED.md`); example 06 (registry verify)
  and the WS10 E2E completed the set, with the indexer leg running
  and passing in the E2E (`docs/phase6/e2e-integration-test.md`
  Step 3). The E2E caught a real, silent bug — the SDK's §4.1 mint
  address defaulted to the 4663 constant for every chain — now fixed
  via per-chain decimal derivation with a tree-wide audit for the
  same trap (`docs/phase6/sdk-mint-address-fix.md`).
- **Top remaining gap:** faucet limit state is in-memory (Redis is
  the named production backing); SDK collection/token derivations
  inherit the D2 caveat above.

### 2.6 Bridge
- **Status: Built-unrun** (rehearsal-proven models; canonical bridge
  does not exist until a rollup does).
- **Strongest evidence:** two-Anvil rehearsal — deposit locked →
  credited/redeemed; double-redeem reverted on both sides; early
  withdrawal execution reverted, executed after the challenge period;
  an expired ticket refunded; mid-flight reconciliation honestly
  reported `match: false` when a committed-but-unclaimed refund made
  it false, and matched exactly at the end (`bridge/REHEARSAL.md`).
- **Top remaining gap:** every production address in
  `bridge-config.template.json` is an `OWNER_DEPLOYMENT` placeholder;
  the rehearsal contracts are models (trusted relayer, timer instead
  of fraud proofs). Activation is a testnet step (P1-11), not a
  production claim.

### 2.7 Infrastructure & HA
- **Status: Built-unrun.**
- **Strongest evidence:** the compose stack (10 services) and the HA
  overlay (14 services merged) are config-valid — the base file's
  redis defect (F-06) is fixed and the base file validates today
  (spot-checked for this report with env set; see §7, conflict 3).
  The one runtime-proven component is the RPC failover proxy:
  client-visible failover ≤ 0.08 s, zero failed client requests,
  anti-flap failback 1.5–1.9 s (`docs/phase5/ha-summary.md`).
- **Top remaining gap:** **no container has ever executed** — not in
  this VM (proven impossible, `docs/deployment-readiness.md` B3) and
  not anywhere else, because no host exists. Nitro, Blockscout,
  Postgres, Redis, and the monitoring stack have zero runtime
  evidence. Sequencer HA is explicitly not claimed (single-writer;
  warm-standby promotion is a procedure, RTO target ≤ 30 min).

### 2.8 Operations (ops center, runbooks, disaster recovery)
- **Status: Proven locally.**
- **Strongest evidence:** ops center v1 live-verified through a real
  incident arc (WARN → CRIT → acknowledged → auto-resolved, log
  surviving restart); v2 adds incident → specialist task assignments
  and a 22-action recovery registry (7 AUTO-SAFE / 10 OWNER-GATED /
  5 NEVER-AUTO) while re-proving the rule that the service executes
  no infrastructure action of any class (`docs/phase5/ops-center-v2.md`).
  Disaster-recovery drills **4/4 PASS**: RPC outage, database
  failure, invalid-config rejection, parent-RPC failure
  (`docs/phase5/disaster-recovery-drills.md`). Seven runbooks ship
  with the infrastructure stack.
- **Top remaining gap:** detectors infer Nitro semantics from generic
  RPC signals (finality via the `finalized` tag — R-13); they have
  never observed a real sequencer, poster, or validator. No external
  alerting channel exists (UI/API/files only).

### 2.9 Security posture
- **Status: internal posture Proven locally; independent audit Absent.**
- **Strongest evidence:** the Phase 4 §10 battery (osv-scanner
  against live OSV/GHSA, Slither 0.11.6 on both contract suites,
  secret scan: zero true secrets) plus fuzz/invariants (§2.2).
  Findings disposition: F-01 (High, `debug` RPC namespace) **fixed**
  in all three node definitions; F-04 (tx-monitor bind) **fixed** and
  live-retested; F-05 (faucet fail-open) **fixed**, refusal proven
  against the real Arbitrum Sepolia; F-06 (compose defect) **fixed**,
  base file validates. **F-03 is CLOSED** — verified for this report
  two ways: the hardening report's header tests pass 11/11 with the
  exact headers asserted (`docs/phase5/indexer-hardening.md` §2), and
  the shipped code carries them (`indexer/src/server.js:42`:
  `Content-Security-Policy: default-src 'none'; sandbox`, plus
  `nosniff` and `no-referrer`).
- **Top remaining gap:** F-02 (Medium) is still open — 36/36/33/3
  known-vulnerable packages, all transitive Hardhat-toolchain
  dependencies, none shipped in any deployed artifact; the scan's
  own gate requires pin bumps + lock regeneration + 0 High **before
  the testnet release tag** (`docs/security-scans-phase4.md` §§1, 9).
  Above all: scans and fuzzing are not an audit (PB-1).

### 2.10 CI / release
- **Status: Built-unrun** (on GitHub); locally proven.
- **Strongest evidence:** five workflow files; every locally runnable
  command executed — full battery 5/5 suites PASS, release bundle
  `v0.1.0` built (297 files, 849,748 bytes) with checksums verifying
  and an exclusion audit proving no secrets/state/backups ship
  (`docs/phase5/ci-cd.md` §3). The bundle build caught and fixed a
  real leak (benchmark state files) before any publication.
- **Top remaining gap:** CI has never run on GitHub — publication is
  blocked (PB-12), so branch protection, required checks, CodeQL,
  gitleaks, and the npm-audit gates are all unverified in their real
  environment (several are CI-only by necessity from this VM).

### 2.11 Ecosystem & application factory
- **Status: Proven locally.**
- **Strongest evidence:** the factory pipeline produced RTBNXH Pocket
  Drums (14,370 / 65,536 bytes) through all six stages with records
  `ok: true`, and its gates were proven to bite by negative tests (an
  oversize concept halts at BUILD; an `eval(` concept halts at
  SECURITY) (`factory/samples/pocket-drums/records/`,
  `release/manifest.json`). Architecture + standards + a validated
  ecosystem manifest (30 components) are delivered
  (`docs/phase6/ecosystem-architecture.md`, `standards.md`,
  `ecosystem-manifest.json`). Creator layer and AI command center
  shipped inside the platform (§2.4).
- **Top remaining gap:** Pocket Drums sits at
  READY_FOR_OWNER_APPROVAL — the factory correctly never inscribes,
  registers, or publishes on its own; the first real registration
  awaits the owner's approval and a chain to register on.

---

## 3. Production blockers — the definitive list

Each blocker states what it is, why it blocks *production*
specifically, what closes it, and whose action it is.

**PB-1 — No independent third-party security audit.** Internal scans
(osv/Slither), fuzzing at 10,000 runs/test, and invariant suites are
engineering evidence, not an audit; `docs/security.md` states plainly
that nothing may be described as audited. Production moves real
value through escrow, AMM, and bridge contracts. *Closes with:* an
engaged external audit of contracts + platform sandbox + indexer,
all Critical/High remediated and retested (backlog P1-6). *Owner:*
Both (owner funds it; engineering remediates).

**PB-2 — Production key management does not exist (R-07, SPOF-4).**
The only operator key in existence is the testnet deployer file
(mode 600) on this sandbox VM; no multisig, no hardware signers, no
ceremony, backup, or rotation procedure exists anywhere in the tree.
Carrying this pattern forward would put chain ownership, poster
funds, and validator stake behind one key on one machine.
*Closes with:* the P1-7 package — multisig chain owner, hardware
signer keys, separated poster/staker keys, documented ceremony +
recovery, genesis multisig/beneficiary addresses supplied.
*Owner:* Ivan (decisions/custody); engineering writes the runbook.

**PB-3 — No production infrastructure has ever run.** The VM cannot
execute containers (measured, not assumed), and no other host exists:
Nitro, Blockscout, Postgres/Redis, and monitoring have config
validation only — zero runtime evidence, unpinned image tags, and a
first boot that has never been rehearsed. *Closes with:* a Docker
host (≥4 cores / ≥16 GB / ≥100 GB), first boot treated as a
rehearsal, Blockscout verified against a live node (P0-3, P0-5,
P1-2). *Owner:* Ivan (paid infra approval).

**PB-4 — ADR-001 is unratified.** The production settlement parent
(Ethereum L2 vs Arbitrum One L3) is Status: **Proposed**
(`chain/ADR-001-settlement.md`). The genesis configuration cannot
freeze without it, and the choice is effectively irreversible
post-genesis. *Closes with:* owner ratification (P1-1). *Owner:*
Ivan.

**PB-5 — The AEP term must be decided with eyes open (conditional on
PB-4).** If the Ethereum-parent L2 is chosen, the chain owes the
Arbitrum Expansion Program **10% of net protocol revenue, forever**
(8% ArbitrumDAO / 2% Developer Guild), locked at genesis and not
renegotiable without migrating the chain; the Arbitrum One-parent L3
is the license's exempt case at **0%** (ADR-001 §3). Nothing is owed
while the chain runs at a loss — the term bites precisely in the
success scenario. *Closes with:* an explicit, recorded acceptance of
the 10% term if Option 1 is chosen, or ratification of the L3.
*Owner:* Ivan.

**PB-6 — Founder allocation undecided.** `FOUNDER_BPS = 100` (1%) is
a code default, not a decision; 0.5% routes the freed share to
Ecosystem and both settings are test-proven to sum to exactly
21,000,000. Deployed as-is, the default silently becomes the
decision. *Closes with:* owner's 0.5% vs 1% call before genesis
freeze (P1-1). *Owner:* Ivan.

**PB-7 — Market protocol fee and treasury undecided.**
`PROTOCOL_FEE_BPS = 200` is an explicit OWNER_DECISION placeholder
and the market treasury is a constructor argument with no decided
value (`docs/release-readiness.md` §4.4). The platform mirrors the
200 bps constant (divergence D7), so a late change must move both.
*Closes with:* owner sets the final fee and treasury address before
any market deployment. *Owner:* Ivan.

**PB-8 — Indexer production storage undecided (P1-4).** The shipped
indexer stores in SQLite; the infrastructure stack provisions a
Postgres `indexer-db` (with an exporter wired to it) that the indexer
as written would never touch. The indexer is the ownership source of
truth for every surface — its storage story cannot be ambiguous in
production. *Closes with:* one decision implemented in code: keep
SQLite with backup/restore proof, or port to Postgres. *Owner:*
Ivan (architecture decision); engineering implements.

**PB-9 — Public trading gate.** The owner's own directives gate any
public liquidity/trading on independent review; the platform's Swap
and Market activation copy enforces this in-product today. The AMM
is a clean-room V2-design implementation that has never faced an
external reviewer or real value. *Closes with:* PB-1's audit
covering the market/AMM, plus the owner's explicit go. *Owner:*
Both.

**PB-10 — No legal counsel before token distribution (R-10).** The
tokenomics includes a Community & airdrops bucket (2,100,000); the
project's own research flags Howey/Tomahawk exposure and recommends
U.S. counsel before any airdrop, sale, or distribution mechanics are
designed. *Closes with:* counsel's written guidance (P1-12).
*Owner:* Ivan.

**PB-11 — Single-operator posture is a testnet design, not a
production one (R-03, SPOF-2).** Owner = sequencer = batch poster =
validator in one address is stated plainly in the testnet package
and is correct *for a testnet*. Production requires the recorded
role separation (multisig owner, distinct poster/staker keys,
independent validator) to be **implemented and rehearsed on the
testnet**, not merely required (P1-9). *Owner:* Both.

**PB-12 — Publication and CI governance blocked (R-09, SPOF-6).**
The tree has never been pushed: the Muse GitHub App's repository
selection omits RTBNXH-Chain (pushes fail 403), so there is no CI
history, no branch protection, no required checks, and no release
provenance for anything production would ship. *Closes with:* the
owner's repository-selection step (minutes), first push, first green
CI run, branch protection enabled (P0-1, P1-10). *Owner:* Ivan
(access); engineering thereafter.

**PB-13 — No content policy for permanent inscriptions (R-16).**
Inscription content is permanent and arbitrary HTML is rendered on
platform surfaces (correctly sandboxed). Before a public launch
there must be a written content policy and a hide-list mechanism on
platform/indexer surfaces — the surfaces are the only control point
that exists. *Closes with:* P2-7. *Owner:* Ivan (policy);
engineering implements.

**Count: 13 production blockers** (PB-5 is conditional on the PB-4
branch chosen). None is an engineering surprise; five are pure owner
decisions (PB-4, PB-5, PB-6, PB-7, PB-10), three are owner-gated
resources (PB-1 budget, PB-2 custody, PB-3 host, PB-12 access), and
the rest close with work that is already scoped in the backlog.

---

## 4. Testnet readiness — confirmed, with residuals

**Verdict: CONFIRMED.** Everything except Gate A funding, a Docker
host, and the owner's go is in place: SDK-validated configuration
(Rollup DA, `DataAvailabilityCommittee: false`, ArbOS 51, ETH gas),
a deploy script whose funding gate was dry-run-proven to refuse at
balance 0 with the exact shortfall, a manifest with the deployer
verified by key derivation (MATCH) and the rollup address
deterministically predicted from the validated config
(`chain/testnet/DEPLOYMENT-MANIFEST.md` §§2, 6), the stale-template
and platform-identity conflicts fixed (release-readiness addendum;
platform harness then 145/145, now 186/186), and the F-06 compose
defect — which would have blocked the node's first boot — already
found and fixed.

**Residual testnet items the manifest/readiness documents missed or
that sit outside them:**

1. **F-02 disposition gates the testnet *release tag* (not the
   deployment).** The scan battery's own bottom line: F-02–F-05
   "should be fixed or formally accepted before the Phase 4 release
   tag" (`docs/security-scans-phase4.md` §8). F-03/F-04/F-05 are
   fixed; F-02 (toolchain pin bumps + lock regeneration + suite
   re-runs + osv re-scan at 0 High) is not. Deployment may proceed;
   the versioned testnet tag should not be cut until F-02 is fixed
   or formally accepted by the owner.
2. **Post-deployment wiring is real work, not a formality.** The
   platform's testnet entry ships with empty RPC/explorer/service
   URLs by design; the indexer's 782694 namespace refuses to start
   without an explicit `--rpc`; Blockscout's first boot is a
   rehearsal (P1-2). The manifest's §9 checklist covers these, but
   they are hours-to-a-day of work after `createRollup`, not zero.
3. **The 1.0 ETH base stake is effectively sunk if the testnet is
   abandoned** (manifest §8) — a funding-acceptance fact the owner
   should hold alongside the 1.5 ETH figure.
4. **Version drift must be re-validated at execution time (R-15).**
   The config pins SDK 0.28.0 / nitro-contracts 3.2 / ArbOS 51 as of
   2026-12-01; the longer funding waits, the more this matters.
5. **Nothing about the testnet proves production.** The testnet's
   role consolidation (PB-11) and happy-path withdrawal finality of
   ≈1–1.5 h at testnet parameters (manifest §5) are testnet facts;
   production challenge parameters and economics are PB-4's decision.

---

## 5. Risk register update — the 17 M1 risks, walked

Source: `docs/phase5/risk-register.md`. Statuses reflect evidence
delivered after the register was written.

| ID | Risk (short) | Status now | Evidence that moved it |
|---|---|---|---|
| R-01 | Sandbox cannot run containers | **Unchanged** | No host provisioned; wall re-measured in every Docker attempt since. Owner: Ivan. |
| R-02 | Testnet unfunded & unhosted | **Unchanged** | Deployer balance 0 at manifest time; shortfall the full 1.5 Sepolia ETH (`DEPLOYMENT-MANIFEST.md` §2). |
| R-03 | Single-operator trust model | **Unchanged** | Testnet consolidation is by design; production separation (P1-9) not yet implemented or rehearsed. Design docs only. |
| R-04 | Unaudited market contracts | **Reduced** | Fuzz + invariants now exist and pass at full depth (market fuzz 6/6, invariants 128,000 calls 0 reverts, AMM fuzz 8/8 — `contract-fuzz-report.md`). Audit still absent → not closed. |
| R-05 | No formal security audit | **Reduced** | Scan battery delivered; F-01/F-03/F-04/F-05/F-06 fixed and retested. The register's own note stands: scans ≠ audit. PB-1 remains. |
| R-06 | Indexer sole source of truth, unverified | **Reduced (substantially)** | Live verification published (135/135 crosscheck), reconciliation 20/20, reorg rollback/replay + crash recovery implemented and proven 15/15, confirmation buffer default 2 (`indexer-hardening.md`). Residual: second implementation (P2-3) and a live run on RTBNXH's own chain. |
| R-07 | Production key management undefined | **Unchanged** | No multisig or ceremony exists; the testnet key file remains the only operator key. PB-2. |
| R-08 | AEP 10% if topology reverses | **Unchanged** | ADR-001 still Proposed; the term is unchanged and now carried as PB-5. |
| R-09 | GitHub publication blocked | **Unchanged** | Pushes still 403; repo still holds only the generated initial commit. PB-12. |
| R-10 | Distribution without counsel | **Unchanged** | No counsel engaged; no distribution designed. PB-10. |
| R-11 | Withdrawal latency misread by users | **Unchanged** | The ~13-day L3 figure is inherent to PB-4's branch; platform already displays the values. Mitigation in place from the start; the risk retires only with user familiarity post-launch. |
| R-12 | Royalty non-enforcement outside own escrow | **Unchanged** | By design (spec §8); platform surfaces the escrow-only note. A permanent expectation-management fact, not a defect. |
| R-13 | Local finality misread as production | **Reduced** | Ops center v2 retains labeled finality handling and the estimate flag discipline; but Nitro-semantics verification still requires a real chain (P2-1). |
| R-14 | Platform↔indexer mismatch ships unnoticed | **CLOSED** | Root cause was deeper than the register knew (payload contract, not just the base URL); fixed platform-side and proven live 12/12 with all 135 inscriptions rendered (`indexer-hardening.md` §3). D5 closed. |
| R-15 | Toolchain/version drift | **Unchanged** | Pins recorded (SDK 0.28.0, ArbOS 51, OZ 5.4.0); drift is a function of elapsed time until deployment — see §4 residual 4. |
| R-16 | Permanent content / moderation exposure | **Unchanged** | Sandbox containment verified; no content policy or hide-list yet (P2-7, PB-13). |
| R-17 | Free-plan cloud auto-close | **Unchanged** | No production data has been placed on the free-plan account; the rule stands and the hosting decision (PB-3) must name a paid host explicitly. |

**Tally: 1 closed (R-14) · 4 reduced (R-04, R-05, R-06, R-13) ·
12 unchanged** — and of the unchanged, eight are owner-gated
(R-01, R-02, R-07, R-08, R-09, R-10, R-16, R-17), which is the
register's real message: engineering risk has been burning down;
decision and resource risk has not moved because only the owner can
move it.

---

## 6. Recommended sequence — today to a production decision

Order and dependencies only; no dates. **[OWNER GATE]** marks steps
only Ivan can take.

1. **[OWNER GATE] GitHub repository selection** → push the tree,
   verify by read-back, write the sync record (P0-1). Unblocks CI,
   releases, and PB-12.
2. **[OWNER GATE] Gate A: fund the deployer ≥ 1.5 Sepolia ETH on
   Arbitrum Sepolia + go** (P0-2). In parallel, engineering closes
   or the owner formally accepts F-02 so the testnet release tag is
   not held later (§4 residual 1).
3. **Execute the testnet deployment** (P0-4): `createRollup`,
   capture core contracts, confirm the predicted rollup address,
   register chain ID 782694.
4. **[OWNER GATE] Provision the Docker host** (P0-3) → first Nitro
   boot (P0-5) → Blockscout first boot (P1-2). First boots are
   rehearsals; expect fixes.
5. **Public testnet E2E**: services wired (indexer 782694 namespace,
   platform URLs, monitor, ops center, bridge activation P1-11),
   the manifest §9 checklist executed with recorded hashes, role
   separation rehearsed with distinct poster/staker/owner keys
   (P1-9).
6. **Publication hardening**: first green CI on GitHub, branch
   protection with required checks (P1-10), versioned testnet
   release tag.
7. **[OWNER GATE] Engage the independent audit** (P1-6, PB-1) —
   contracts + platform + indexer; remediate Critical/High; retest.
   In parallel: **[OWNER GATE] U.S. counsel review** (P1-12, PB-10)
   — elapsed-time bound, start early.
8. **[OWNER GATE] Production decisions, as one freeze:** ratify
   ADR-001 with the AEP term explicitly accepted or avoided
   (PB-4/PB-5); founder allocation (PB-6); market fee + treasury
   (PB-7); indexer storage (PB-8); production key-management package
   executed, not just designed (PB-2); content policy adopted
   (PB-13).
9. **Production-readiness re-assessment** against the frozen
   configuration — this report's successor, grading the production
   candidate itself. Only a clean re-assessment converts "NOT
   READY" into a launch decision, which remains the owner's.

---

## 7. Evidence conflicts found (both sources cited)

1. **Platform harness count grows across reports — 82 → 142 → 145 →
   146 → 186.** `docs/completion-matrix.md` (82, pre-expansion),
   `docs/release-readiness.md` §1 (142; the +60 is the portal
   expansion, explained there), release-readiness addendum (145,
   +3 testnet-identity checks), `docs/phase5/indexer-hardening.md`
   §3 (146, +1 default-base check), `docs/phase6/creator-command-center.md`
   §3 (186, +40 Phase 6 checks). Not a contradiction: each report
   counts the tree at its date. The current figure is **186**.
2. **Indexer sanity count is fixture-dependent — 20 / 25 / 34.**
   Bare snapshot 20, live-DB fixture 25 (both in
   `docs/completion-matrix.md`, discrepancy 1), synced verified
   build copy 34 (`docs/phase5/indexer-hardening.md` §0). All three
   are real; quote with fixture state.
3. **Compose validity: FAIL vs VALID.** `docs/phase5/ci-cd.md` §3
   records the base compose FAILING (`docker compose config` —
   redis `environment` nested in `healthcheck`, lines 287–288);
   `docs/security-scans-phase4.md` §9 records the F-06 fix. Spot
   check for this report (env supplied, per the fail-closed guards):
   **base file VALID**, and the redis block now sits at service
   level. Current state: the CI report is a historical record of a
   since-fixed defect. (Without env, interpolation refuses — that
   is the D3 drill's fail-closed behavior working, not the defect.)
4. **Ecosystem manifest: absent vs delivered.**
   `docs/release-readiness.md` §3 lists `ecosystem-manifest.json`
   as PENDING/absent; the file exists at
   `docs/phase6/ecosystem-manifest.json` and parses (30 components
   per the WS1 delivery). The readiness report's inventory predates
   the delivery.
5. **Registry verification: indexer leg SKIPPED vs PASS.**
   `contracts/registry/DEPLOYMENT-LOCAL.md` records
   `indexer-record — SKIPPED` (no indexer instance on that chain at
   that run); `docs/phase6/e2e-integration-test.md` Step 3 later ran
   the same four checks with the indexer leg **PASS**. Both true at
   their times; the later result supersedes.
6. **Release-readiness §3 "in flight" list is stale in four places**
   — fuzz report, benchmarks, CI report, and registry deployment
   were pending at its writing and have all since delivered
   (`docs/phase5/contract-fuzz-report.md`, `benchmarks/BASELINES.md`,
   `docs/phase5/ci-cd.md`, `contracts/registry/DEPLOYMENT-LOCAL.md`).
   Time-ordered, not contradictory.
7. **Standards register D5's premise was incomplete.** D5 states
   "route shapes are identical" between platform and indexer; the
   hardening pass found the *payload* contract also differed (bare
   array + `dataUri` vs `{items}` + `/content/:n`) and fixed it
   platform-side (`docs/phase5/indexer-hardening.md` §3). D5 is
   closed by that work, on a fuller diagnosis than the register
   recorded.
8. **Divergence register reassessment (D1–D7), current state:**
   D1 **CLOSED** (indexer namespaces, §2.3) · D2 **OPEN by design**
   (ledgers remain platform/SDK-derived, labeled) · D3 **OPEN as a
   deliberate exception** (4663 measurement mode; the RTBNXH
   namespace enforces the cap) · D4 **OPEN** (launch parameters
   still TBD — resolves at PB-4/genesis freeze; the SDK mint-address
   bug it sheltered is fixed, `docs/phase6/sdk-mint-address-fix.md`) ·
   D5 **CLOSED** (§3 above) · D6 **OPEN** (= PB-8) · D7 **OPEN**
   (= PB-7; platform and contract agree today at the placeholder).

---

*Assessment basis: the documents cited throughout, plus three spot
checks executed for this report and named where used (F-03 headers
in shipped code; base compose validity with env supplied; local
activation node confirmed not running, state preserved in backup).
No suite was re-run for this report beyond those checks.*

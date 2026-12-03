# RTBNXH — Phase 5 Mission 1: Architecture Report

**Date:** 2026-12-01 · **Scope:** full-system technical assessment of the
canonical tree at `~/workspace/rtbnxh-chain-build/repo/`, grounded only in
the tree's own verified records. Every claim cites its evidence file.

**Maturity scale:** *Proven locally* (executed end-to-end in this
environment) · *Built-unrun* (code/config complete, never executed in its
target form) · *Designed-only* (documents/config templates, no runnable
artifact exercised) · *Absent* (does not exist).

**Two statuses are PENDING at audit time and are marked as such, not
filled in:** the reference indexer's final live-verification numbers
(its README results section is still empty — `indexer/README.md`,
"RESULTS: filled in after the proof runs complete"), and the Phase 4
§10 / Phase 5 security scan battery (in flight; `docs/security.md`
still records that no formal audit has been performed).

---

## 1. Chain configuration & Nitro compatibility

- **Current state:** Settlement decision recorded as ADR-001 —
  **Proposed, not ratified** — recommending Arbitrum One-parent L3 with
  ETH gas (`chain/ADR-001-settlement.md`; summary in
  `docs/architecture.md`). Testnet configuration was generated and
  validated with the official Arbitrum Chain SDK **0.28.0**
  (@arbitrum/nitro-contracts ^3.2.0 → RollupCreator v3.2, ArbOS 51)
  against the live Arbitrum Sepolia RPC; proposed chain ID **782694**
  verified absent from the chainid.network registry
  (`chain/testnet/README.md`). Production/testnet configs remain
  templates carrying OWNER_DECISION markers — **23 markers across 14
  files** tree-wide (`docs/deployment-readiness.md` §A4).
- **What "Nitro" has actually run on:** nothing. Every local execution
  used Hardhat (chain ID 31337) or Anvil stand-ins
  (`chain/devnet/VERIFICATION.md` via `docs/completion-matrix.md`;
  `chain/local-activation/ACTIVATION-REPORT.md`). No Nitro binary has
  ever run in this environment, and cannot: containers cannot execute
  in this VM (`docs/deployment-readiness.md` Part B).
- **Maturity: Built-unrun** (config validated by the SDK's own helpers;
  zero Nitro runtime evidence).
- **Gap to production:** owner ratification of ADR-001 → funded
  `createRollup` on Arbitrum Sepolia → Nitro node rehearsal on a
  Docker host → ArbOS/config drift check against the then-current
  Nitro release at deploy time.

## 2. Sequencer & batch poster

- **Current state:** One Nitro process carrying sequencer, validator,
  and batch-poster roles via flags, defined in
  `infrastructure/docker-compose.yml` and diagrammed in
  `infrastructure/README.md`. Ops runbooks exist for sequencer outage
  and batch-poster failure (`infrastructure/runbooks/`). The Phase 4
  testnet design consolidates owner + sequencer + poster + validator
  into the single deployer address, with the single-operator trust
  model stated plainly (`chain/testnet/README.md`, "Trust note").
- **Evidence of operation:** none — the compose stack has never been
  started (`infrastructure/README.md`: "this stack has NOT been run").
  The sequencer-feed *consumer* side is proven (tx-monitor, §5 below),
  but no sequencer has produced a block for RTBNXH.
- **Maturity: Designed-only.**
- **Gap to production:** first Nitro boot on a Docker host; poster
  wallet funding policy + low-balance alerting; the documented
  production split (sequencer-only Host A, public Host B —
  `infrastructure/README.md`, "Path to the production topology");
  HA sequencer pair is a documented Arbitrum pattern, not implemented.

## 3. Validator infrastructure

- **Current state:** Same single-process posture as §2 (staker role in
  the `nitro-node` service). Testnet config carries SDK-default BoLD
  parameters (`confirmPeriodBlocks` 150, `baseStake` 1 ETH in parent
  WETH) produced by the SDK, not hand-tuned (`chain/testnet/README.md`).
- **Evidence of operation:** none. No assertion has ever been posted,
  no challenge window observed. The bridge rehearsal's "challenge" was
  a timer in a model contract, explicitly not the fraud-proof game
  (`bridge/REHEARSAL.md`, "Honest limits").
- **Maturity: Designed-only.**
- **Gap to production:** a running staker on a live rollup; a second,
  independent validator (whitelisted-validator posture per ADR-001 §1);
  assertion/challenge monitoring wired into the ops center (today the
  ops center can only *infer* poster/finality health from the
  `finalized` tag — `services/ops-center/VERIFICATION.md`, "Honest
  limits").

## 4. Parent-chain dependencies

- **Current state:** Two candidate parents remain open until ADR-001
  is ratified (Ethereum L2 vs Arbitrum One L3 —
  `docs/architecture.md`). The testnet path is fully prepared against
  Arbitrum Sepolia (421614): config SDK-validated, deployment script
  written with a hard funding gate whose refusal was proven in dry-run
  (deployer balance 0, shortfall exactly 1.5 Sepolia ETH —
  `chain/testnet/README.md`). Bridge configuration is a template with
  `OWNER_DEPLOYMENT` placeholders only; the only real addresses in it
  are fixed Nitro precompiles (`bridge/bridge-config.template.json`).
- **Bridge evidence:** the bridge *tracker* (event decoding, lifecycle
  reconstruction, escrow reconciliation) is proven against
  rehearsal-only model contracts on two local Anvil nodes, including
  double-redeem rejection on both sides and a reconciliation mismatch
  honestly surfaced mid-flight (`bridge/REHEARSAL.md`). The canonical
  bridge itself does not exist — no rollup has been deployed.
- **Maturity: Built-unrun** (testnet package validated; bridge tracker
  proven locally against models; canonical bridge absent until
  deployment).
- **Gap to production:** funded deployment; parent RPC redundancy
  (today a single public RPC endpoint per parent is assumed —
  see dependency-map.md SPOF-3); two-parent monitoring under the L3
  option (ADR-001 §4 trade-offs); ~13-day end-to-end withdrawal
  latency is inherent to the recommended option and must be a product
  decision, not a surprise.

## 5. RPC & WebSocket services

- **Current state:** Locally, the strongest area after contracts. The
  Phase 2 §1 audit executed all nine §D JSON-RPC methods live against
  the devnet (chainId, block number, block/tx/receipt fetch, balance,
  estimateGas, sendRawTransaction, call) — 9/9 OK
  (`docs/completion-matrix.md`). The local activation instance (Anvil,
  port 8547) proved WebSocket `eth_subscribe`/`newHeads` delivery and
  state survival across a restart (`chain/local-activation/ACTIVATION-REPORT.md`).
  The tx-monitor's sequencer-feed model was verified end-to-end,
  including the full submitted → sequenced → confirmed →
  finalized(estimate) lifecycle (`services/tx-monitor/VERIFICATION.md`).
- **Known unproven paths:** REVERTED-transaction display in the
  tx-monitor is implemented but was never exercised
  (`services/tx-monitor/VERIFICATION.md`, "What was NOT proven");
  nothing has run against a real Nitro sequencer feed; local
  "finalized" equals head on Hardhat and must not be read as
  production finality (`docs/completion-matrix.md`, observation 2).
- **Maturity: Proven locally** (against EVM stand-ins; Nitro-feed
  behavior unproven).
- **Gap to production:** Nitro RPC/WS rehearsal; a rate-limiting proxy
  in front of public RPC (identified as "our policy problem" in
  `infrastructure/README.md`, not yet built); the optional `nitro-rpc`
  archive profile has never been started.

## 6. Smart contracts

- **Current state:** Governance token + VestingVault
  (`contracts/src/`): **20/20 Hardhat and 20/20 Foundry**, independently
  re-executed by the completion-matrix audit; full 21,000,000 minted
  once in the constructor, no mint function, no owner, no upgrade path;
  both founder settings (1% = 210,000 / 0.5% = 105,000, freed share to
  Ecosystem) test-proven to sum exactly (`contracts/README.md`;
  `docs/completion-matrix.md`). Genesis rehearsal executed on-chain
  locally: token landed at its predicted CREATE address, all six
  buckets exact (`chain/local-activation/ACTIVATION-REPORT.md` §3c).
  Market + AMM (`contracts/market/`): **26/26** including a reentrancy
  attack test; settlement split proven to the wei
  (`docs/completion-matrix.md`; `developers/README.md` example 05).
- **Maturity: Proven locally.**
- **Gap to production:** **no security audit exists** — the Phase 5
  audit is explicitly not performed (`docs/security.md`), and the
  market contracts are unaudited with public trading gated on
  independent review. Known design limits carried openly: royalties
  are enforceable only inside the project's own escrow (spec §8);
  a market deposit whose inscription ID's first 4 bytes collide with
  a function selector cannot be escrowed (fails cleanly). Founder
  allocation is still an owner decision — the code default is
  `FOUNDER_BPS = 100` (`contracts/src/RTBNXH.sol`,
  `contracts/README.md`). Contract deployment reproducibility on a
  real network is untested (local CREATE-address prediction only).

## 7. ORDIHOOD protocol (specification)

- **Current state:** Normative spec v1 (489 lines incl. §13 security /
  failure summary) at `protocol/RTBNXH-INSCRIPTION-PROTOCOL-v1.md`
  (mirrored at `docs/protocol-spec-v1.md`). Rules are pure functions of
  canonical chain order: IDs = creating tx hash, numbering from #0,
  SHA-256 dedupe over exact calldata bytes, **65,536-byte cap** on the
  decoded payload, transfers as exactly 32×n ID bytes, app-bound token
  namespace `rtbnxh-20` with the §9.2 binding as a hard validity gate.
- **Evidence:** spec rules exercised green in two independent suites —
  the indexer's offline suite and the platform harness
  (`docs/completion-matrix.md`); the SDK re-implements the builders /
  validators and its examples pass all nine §9.2 checks plus the
  unbound-deploy negative control (`developers/README.md`,
  `developers/EXAMPLES-VERIFIED.md`); the platform enforces the same
  rules in-browser, including forged-record rejection
  (`platform/README.md`).
- **Maturity: Proven locally** (as a specification with three
  independent implementations agreeing).
- **Gap to production:** the spec's mint address is **TBD at launch**
  (spec §2; the SDK default is the reference indexer's value, exposed
  as a constructor option — `developers/README.md`); rtbnxh-20 transfer
  notes (§9.4) need ownership history the current record shape doesn't
  carry, so platform holder counts are "from mint records"
  (`platform/README.md`); no governance process exists yet for spec
  revisions (e.g. the parked music/audio size expansion).

## 8. Indexer & database

- **Current state:** Zero-dependency Node reference indexer
  (SQLite via `node:sqlite`) implementing the Ordihood rule set
  against live Robinhood Chain (4663) data (`indexer/README.md`).
  Offline suite from the shipped snapshot: **20 passed, 0 failed**;
  the 25-count seen elsewhere includes 5 DB-reconciliation checks that
  only run with a live DB present (`docs/completion-matrix.md`,
  discrepancy 1 — any quoted count needs its fixture state).
- **PENDING:** the final live-verification numbers. The build tree's
  scan log showed 63,600 blocks / 985,847 transactions scanned and the
  SQLite WAL actively being written at completion-matrix audit time,
  but `indexer/README.md`'s verification-results section is still
  empty and `test/crosscheck.js` (field-by-field comparison against
  Ordihood's public API) had not been run at matrix time. **The live
  verdict — including reconciliation diff vs the ~19 RTBNXH Ordihood
  inscriptions — is not yet recorded anywhere in the tree.**
- **Design risks visible in its own README:** numbering for sampled
  windows is *seeded from Ordihood's API* (`src/anchor.js`) — an
  external dependency for anything except the genesis-anchored run;
  **no reorg handling has been exercised** (all proof ranges are deep
  history; the README recommends a 2-block confirmation buffer a
  production deployment "should" hold — it is not implemented as a
  finalization rule); crash-recovery / rollback-replay behavior is
  untested.
- **Integration divergence:** `infrastructure/` provisions a Postgres
  16 `indexer-db` for the indexer, but the shipped indexer stores in
  SQLite. The production storage story is therefore undecided in code.
- **Platform coupling gap:** the platform defaults to
  `http://localhost:8739/api` while the indexer CLI serves bare routes
  on port 8463 (`platform/README.md` vs `indexer/README.md`;
  `developers/README.md` notes the base is deployment-specific) — the
  live-indexer fetch path has never been exercised against the real
  API; only the sample fallback is verified (`platform/README.md`,
  "Not verified").
- **Maturity: Built-unrun** for the live path (offline rules proven;
  live verification PENDING).
- **Gap to production:** completed live verification + crosscheck;
  reorg rollback/replay and crash-recovery tests; confirmation-buffer
  finalization; SQLite-vs-Postgres decision; API base alignment with
  the platform; a second independent indexer implementation to check
  the "two correct indexers must agree" property the architecture
  rests on (`docs/architecture.md`).

## 9. Explorer (Blockscout)

- **Current state:** Blockscout + frontend + its own Postgres 16 are
  defined in `infrastructure/docker-compose.yml`; all five infra
  config files re-parse clean (`docs/completion-matrix.md`). Branding
  inputs exist (token logo set). The platform links out to the
  Robinhood Chain Blockscout for the reference network
  (`platform/README.md`, CHAIN_CONFIG).
- **Evidence of operation:** none. No Blockscout instance for RTBNXH
  has ever indexed a block; contract verification via Blockscout is
  documented as a future command (`developers/README.md`).
- **Maturity: Designed-only.**
- **Gap to production:** first boot on the Docker host (image tags are
  recent-stable placeholders to pin at deploy time —
  `infrastructure/README.md`); tracing/archive-node configuration;
  verification pipeline rehearsal.

## 10. Wallet connectivity

- **Current state:** Platform implements EIP-6963 provider discovery
  with a named-wallet picker, `eth_requestAccounts`, wrong-network
  detection, and EIP-3085 switch/add-network; sends are real
  `eth_sendTransaction` calls behind honest gating — no fake success
  states (`platform/README.md`). SDK wallet flows run in the verified
  examples (`developers/EXAMPLES-VERIFIED.md`). Portal Wallet view
  reads ETH/token balances via the injected provider and labels the
  token "not deployed yet" until genesis (`platform/README.md`).
- **Not verified:** real-wallet behavior — no injected provider exists
  in this environment, so connect/switch/send are standard but
  untested against a live wallet (`platform/README.md`, "Not
  verified"). **WalletConnect is not integrated:** the
  `walletConnectProjectId` config slot ships empty; the owner's own
  project ID has not been supplied (owner input, back-burner by his
  instruction).
- **Maturity: Proven locally** at code/harness level; **Built-unrun**
  against any real wallet.
- **Gap to production:** on-device wallet test pass (Ivan's verdict is
  the project's standing proof standard); WalletConnect project ID
  from the owner; add-network metadata (final chain ID, RPC, explorer
  URL) once those exist.

## 11. Platform security

- **Current state:** Single-file platform (274,348 B, zero external
  resources). Inscription HTML renders only in an iframe with
  `sandbox="allow-scripts"` and **without** `allow-same-origin` —
  harness-verified as exactly that attribute set
  (`platform/README.md`). No decorative controls: sends are
  wallet-gated, unconfigured services render honest unconfigured
  states, sample data is banner-labeled.
- **Maturity: Built-unrun** (sandbox attributes and payload validation
  harness-proven — 142/142 checks in the current harness,
  `platform/test-harness.cjs` via `platform/README.md`; adversarial
  testing not performed).
- **Gap to production:** the Phase 5 security audit has **not been
  performed** (`docs/security.md`) — XSS / sandbox-escape testing of
  the inscription player, wallet-interaction review, and env-leakage
  checks are all outstanding. **The Phase 4 §10 scan battery
  (dependency / secret / static-analysis) is PENDING — in flight at
  audit time, results not yet in the tree.** Content-policy note from
  the spec: inscription content is permanent; moderation can only
  operate on the platform's own surfaces (`docs/security.md`).

## 12. CI/CD & infrastructure automation

- **Current state:** `.github/workflows/ci.yml` defines 4 jobs
  (governance contracts Hardhat+Foundry, market contracts, platform
  harness, indexer sanity) plus Dependabot configuration. The
  assembled tree's suites were all re-run locally against the repo
  copies (20/20, 20/20, 26/26, 82/82 at assembly; platform harness has
  since grown to 142/142 — `docs/completion-matrix.md` predates the
  portal expansion). Seven ops runbooks exist
  (`infrastructure/runbooks/`). The ops center is **proven locally**:
  9 detectors, hysteresis, incident lifecycle open → escalate →
  acknowledge → auto-resolve, JSONL persistence replayed across a
  restart, and a hard design rule that it can recommend but never
  execute privileged actions (`services/ops-center/VERIFICATION.md`).
- **The blocking fact:** **CI has never run on GitHub.** Publication
  is blocked — pushes to RTBNXH/RTBNXH-Chain fail 403 because the
  Muse GitHub App's repository selection does not include the repo;
  the repo contains only the generated initial commit `76501e7f`
  (`docs/deployment-readiness.md` §A6). Required-check merge blocking
  therefore cannot be configured or verified yet. CI also has **no
  security-scanning jobs** (no CodeQL / secret-scanning / dependency
  audit job in `ci.yml` as written).
- **Maturity: Built-unrun** (workflows authored and locally mirrored;
  never executed in GitHub; compose automation never executed
  anywhere).
- **Gap to production:** owner's GitHub App repository-selection step
  → first push → CI green on GitHub → branch protection with required
  checks → security scanning jobs → versioned release tagging.

---

## Maturity tally

| Rating | Count | Areas |
|---|---|---|
| Proven locally | 4 | RPC & WS services (§5), smart contracts (§6), protocol spec (§7), wallet connectivity — code level (§10) |
| Built-unrun | 5 | Chain config / Nitro (§1), parent-chain deps (§4), indexer live path (§8, also PENDING), platform security (§11), CI/CD (§12) |
| Designed-only | 3 | Sequencer & batch poster (§2), validator (§3), explorer (§9) |
| Absent | 0 | — (the formal security audit is absent as an *activity*, recorded under §6/§11 and the risk register, R-05) |
| PENDING verdicts | 2 | Indexer live verification (§8); Phase 4 §10 / Phase 5 security scans (§11) |

**One-sentence summary:** everything that can execute without a
container runtime or a funded wallet has been executed and verified;
everything that cannot is honestly labeled, and the distance to
production is concentrated in four owner-side gates (GitHub access,
Docker host, testnet funds, ADR-001 ratification) plus one engineering
debt (the unperformed security audit).

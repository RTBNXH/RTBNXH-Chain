# RTBNXH — Release Readiness (Phase 7.1 §1 Execution Reconciliation)

**Date:** 2026-12-01 · **Method:** the quick acceptance suites were
**re-executed against this tree** for this report (not copied from prior
claims); inventory and conflicts were verified by reading the current
files. Where sources disagree, the executed result wins and the
disagreement is noted. The name is RTBNXH throughout.

---

## 1. Verified complete — with this report's re-execution counts

| Component | Completion-matrix claim | Re-executed 2026-12-01 (this report) | Verdict |
|---|---|---|---|
| Governance token contracts — Hardhat (`contracts/`) | 20/20 | **20 passing, 0 failing** (`npm test`) | ✅ VERIFIED — no drift |
| Governance token contracts — Foundry (`contracts/test-foundry/RTBNXH.t.sol`, base suites only; fuzz/invariant excluded, see §3) | 20/20 | **20 passed, 0 failed** (2 suites × 10) | ✅ VERIFIED — no drift |
| Market + AMM contracts — Hardhat (`contracts/market/`) | 26/26 | **26 passing, 0 failing** (incl. reentrancy-attack test) | ✅ VERIFIED — no drift |
| Platform (`platform/`, harness run from a `/tmp` copy) | 82/82 | **142 passed, 0 failed** | ✅ VERIFIED — **drift explained**: the matrix ran before the Phase 2 portal expansion landed; the expansion added 60 checks (82 → 142). Increase, not regression. |
| Protocol specification (`protocol/`) | Verified (rules exercised in suites) | Rules re-exercised indirectly by all suites above | ✅ VERIFIED |
| Local network activation (`chain/local-activation/`) | Full battery passed; restart PASS; exactly 21,000,000 across six buckets | Node **live at block 756** at report time (RPC `eth_blockNumber` → `0x2f4`); activation report's on-chain allocation table sums to exactly 21,000,000 | ✅ VERIFIED — local simulation (Anvil, chain 31337 placeholder), still running |
| Transaction monitor (`services/tx-monitor/`) | Verified; Phase 1 hashes independently reproduced | Not re-run for this report; matrix re-execution stands | ✅ VERIFIED (per matrix) |
| Bridge package (`bridge/`) | Rehearsal passed (deposit/redeem, double-redeem rejected both chains, challenge enforced, reconciliation exact) | Not re-run; rehearsal record stands (`bridge/REHEARSAL.md`) | ✅ VERIFIED at rehearsal level — contracts are models; canonical bridge awaits a real rollup |
| Developer ecosystem (`developers/`) | All 5 examples ran live; SDK cap + §9.2 binding (9 checks + negative control); faucet 429s proven | Not re-run; `developers/EXAMPLES-VERIFIED.md` stands | ✅ VERIFIED |
| Operations center (`services/ops-center/`) | Live-verified incident lifecycle (stall + RPC-down fired, ack via API, auto-resolved, log survived restart) | Not re-run; `services/ops-center/VERIFICATION.md` stands | ✅ VERIFIED |
| Testnet deployment package (`chain/testnet/`) | SDK 0.28.0 config validated vs live Arbitrum Sepolia; funding gate proven (dry-run refuses at 0 balance, shortfall exactly 1.5) | Config artifacts present (`generated/chain-config.json`, `deployment-params.json`, `validation-report.json`); deployer balance re-checked in Phase 7.1 prep: **0** | ✅ VERIFIED as a package — deployment itself gated (§5) |
| Security scan battery (Phase 4 §10) | Was in flight at matrix time | **DELIVERED**: `docs/security-scans-phase4.md` — osv-scanner + Slither 0.11.6 + pattern sweeps. No criticals, no real secrets; **one High configuration finding (debug RPC namespace) = fix-before-any-public-deployment**; dependency advisories are all in the Hardhat toolchain trees (F-02, Medium) | ✅ DELIVERED — findings open, see §6 |
| HA / RPC failover (Phase 5 M3) | Was not started at matrix time | **DELIVERED**: `infrastructure/ha/FAILOVER-TEST.md` — verdict PASS (two-Anvil upstreams, `eth_sendRawTransaction` passthrough before/after failover, anti-flap failback); `ha-design.md` + `docker-compose.ha.yml` overlay are DESIGN-ONLY for the Docker host | ✅ VERIFIED locally (proxy behavior); Nitro-replica layer unproven |
| Ecosystem architecture (Phase 6 WS1) | — | **DELIVERED (2 of 3)**: `docs/phase6/ecosystem-architecture.md` + `docs/phase6/standards.md`. The referenced companion `ecosystem-manifest.json` is **not present** in `docs/phase6/` — see §3 | 🟡 PARTIAL |
| Application factory + Pocket Drums sample (Phase 6 WS2) | — | **DELIVERED**: `factory/factory.js`, `factory/samples/pocket-drums/` with all six stage records `ok: true` and `release/manifest.json`; status **READY_FOR_OWNER_APPROVAL**, 14,370 bytes, sha256 `b8faa865…f6bee76` | ✅ DELIVERED — publication correctly stopped at the owner gate |

## 2. Awaiting infrastructure (built, cannot run here)

| Item | State | Gate |
|---|---|---|
| Nitro node + Blockscout + Postgres/Redis + monitoring (`infrastructure/`) | Compose stack authored, config-validated, 7 runbooks; **never run** — this VM cannot execute containers (`setns: operation not permitted`, proven by real attempt, `docs/deployment-readiness.md`) | Docker host ≥4 cores / ≥16 GB RAM / ≥100 GB (paid infra = owner approval) |
| Public testnet rollup (Arbitrum Sepolia parent) | Config + gated deploy script ready; funding gate proven | ≥1.5 Sepolia ETH on Arbitrum Sepolia to deployer `0xf2ccf8C2c715Ad0e147745F9Cc8a36e7dCf836C5` (balance 0) + Docker host to run the node + owner go |
| Canonical bridge activation | Tracker proven in rehearsal; all real addresses are `OWNER_DEPLOYMENT` placeholders | A deployed rollup |
| GitHub CI execution | Workflows authored (`.github/workflows/`: `ci.yml`, `security.yml`, `lint.yml`, `containers.yml`); cannot run on GitHub until publication | GitHub App repository selection (§5) |

## 3. In flight — pending collection (no final artifact yet)

| Assignment | Evidence so far | Missing |
|---|---|---|
| Reference indexer live verification | Scan in flight (matrix-time log: 63,600 blocks / 985,847 txs); offline suite 20/20 (25 with live DB fixture) | Final numbers + Ordihood crosscheck in `indexer/README.md` (results section still empty) — **COLLECTED-PENDING**, do not quote finals |
| Contract fuzz + invariant suites (Phase 5 M4) | Test files landed (`contracts/test-foundry/RTBNXHFuzz.t.sol`, `RTBNXHInvariant.t.sol`) and compiled (`contracts/forge-out/…Fuzz…/…Invariant…` artifacts) | `docs/phase5/contract-fuzz-report.md` — **PENDING** (excluded from this report's Foundry re-run by design) |
| Performance benchmarks (Phase 5 M5) | `benchmarks/` has scripts, logs, state dirs | `benchmarks/results/` is **empty**; no BASELINES.md — **PENDING** |
| CI automation report (Phase 5 M10) | All four workflow files present in `.github/workflows/` | `docs/phase5/ci-cd.md` local-proof report — **PENDING** (workflows themselves delivered) |
| Ecosystem manifest (Phase 6 WS1) | Architecture + standards delivered | `docs/phase6/ecosystem-manifest.json` referenced by both documents but absent — **PENDING** |
| Application registry (Phase 6 WS3) | `contracts/registry/src/AppRegistry.sol` + `contracts/registry/test/registry.test.js` + node_modules present | `contracts/registry/scripts/` is **empty** — no local deployment record, no README, no SDK module yet — **IN FLIGHT** |
| Phase 5 audit set | **DELIVERED** `docs/phase5/` (architecture-report, dependency-map, risk-register — 17 risks, remediation-backlog — 8 P0/12 P1/12 P2) | — (listed here because earlier summaries marked it in flight; it has landed) |

## 4. Conflicting deployment configurations (each with both sources)

1. **Testnet parent + chain ID — two sources disagree.**
   `chain/configs/testnet-sepolia.json` still presents **both** candidate
   parents (Ethereum Sepolia 11155111 and Arbitrum Sepolia 421614) with
   chain ID as `OWNER_DECISION`, while `chain/testnet/generated/`
   (Phase 4, SDK-generated) commits to **Arbitrum Sepolia 421614** and
   chain ID **782694**. The Phase 4 directive supports the generated
   config; the older template was never updated. **Resolution needed:**
   retire or annotate the template so one canonical testnet config
   exists. (ADR-001 itself remains Status: Proposed.)
2. **Platform ↔ indexer address mismatch — STILL OPEN** (found by the
   Phase 5 audit, re-verified here). Platform default:
   `indexerApiUrl: 'http://localhost:8739/api'`
   (`platform/rtbnxh-inscriptions.html`). The indexer serves **bare
   routes on port 8463** (`indexer/src/cli.js`: `serve --port 8463`;
   routes `/inscriptions`, `/inscription/:n`, … — no `/api` prefix, no
   8739 listener anywhere in the tree). As shipped, the platform cannot
   reach the indexer with defaults. Fix is small (align the default +
   route shape) but has never been integration-tested live.
3. **Indexer storage: Postgres provisioned, SQLite shipped.**
   `infrastructure/docker-compose.yml` provisions `indexer-db`
   (Postgres 16) and wires `postgres-exporter` at it, but the shipped
   indexer stores in **SQLite** (`indexer/src/db.js`: `node:sqlite`
   `DatabaseSync`). Production storage is undecided in code
   (Phase 5 backlog P1-4). On a Docker host, the provisioned Postgres
   would sit unused by the indexer as written.
4. **Code defaults that silently become real if deployed as-is.**
   `contracts/src/RTBNXH.sol`: `FOUNDER_BPS = 100` (1%) while the
   founder-allocation decision is still the owner's open call (the local
   genesis used 1%). `contracts/market/src/InscriptionMarket.sol`:
   `PROTOCOL_FEE_BPS = 200` is an explicit OWNER_DECISION placeholder,
   and the market treasury is a constructor argument with no decided
   value. Neither is a code bug — both are defaults that must be
   consciously ratified before any deployment, not inherited by accident.
5. **Platform network list has no testnet entry.** Platform
   `CHAIN_CONFIG` knows 4663 (reference) and 42161 (Arbitrum One,
   ADR production parent) but not the proposed testnet (782694 /
   Arbitrum Sepolia). Consistent with "testnet not yet deployed," but
   the config must gain the entry at deployment — tracked here so it
   isn't discovered afterward.

## 5. Owner decisions, by gate

| Decision | Gate |
|---|---|
| Fund deployer ≥1.5 Sepolia ETH on Arbitrum Sepolia (deployer `0xf2ccf8C2c715Ad0e147745F9Cc8a36e7dCf836C5`, balance 0) | **BLOCKS TESTNET** |
| Provision/approve a Docker host (≥4 cores / ≥16 GB / ≥100 GB) | **BLOCKS TESTNET** (running the node) + all runtime acceptance |
| Add RTBNXH-Chain to the Muse GitHub App repository selection | **BLOCKS PUBLICATION** (pushes return 403; tree ready) |
| Ratify ADR-001 settlement parent (production: Arbitrum One L3 recommended vs Ethereum L2) | **BLOCKS PRODUCTION ONLY** — per Phase 7.1 §10 it must not block the testnet, whose parent (Arbitrum Sepolia) is already selected in the Phase 4 config; it does block the genesis/production config freeze |
| Founder allocation 1% vs 0.5% (`FOUNDER_BPS`) | **BLOCKS PRODUCTION ONLY** (token issuance); the local/testnet default is 1% |
| Market protocol fee final value + treasury address | **BLOCKS PRODUCTION ONLY** (public trading also independently gated on security review) |
| Production key management (multisig, custody ceremony, poster/validator key handling) | **BLOCKS PRODUCTION ONLY** |
| WalletConnect project ID (owner's own project) | **BLOCKS NEITHER** — config value (`walletConnectProjectId`), swaps in with zero code change; needed before public platform launch polish |
| Platform site name / production domain | **BLOCKS PRODUCTION ONLY** |

## 6. External dependencies & open findings

- **Security:** `docs/security-scans-phase4.md` — one **High**
  configuration finding (debug RPC namespace exposed in a config) must
  be fixed before any public deployment; F-02 (Medium): Hardhat
  toolchain dependency advisories (undici/ws/adm-zip trees) to be
  resolved by pin bumps + lock regeneration with suites re-run green.
  No criticals; no secrets in tree. The formal Phase 5 security audit
  (`docs/security.md`) remains **not performed** — public trading,
  bridge activation, and mainnet stay gated on independent review.
- **Faucets:** public Arbitrum Sepolia faucets did not fund the
  deployer (Chainlink faucet blocked by a Cloudflare check the browser
  could not clear); owner-offered transfer is the funding path.
- **Host economics (research, Phase 1):** Hetzner-class bare metal
  ≈ €360–520/mo vs AWS ≈ $1,200–1,800/mo; the $100 AWS free-plan credit
  covers ~2–3 days and its auto-close terms make it unsafe for chain
  data.
- **Registry/chain-ID:** proposed testnet ID 782694 verified absent from
  chainid.network at configuration time; it becomes real only at
  `createRollup` execution.
- **Arbitrum Expansion Program:** settlement choice carries a permanent
  10%-of-net-revenue term on the Ethereum-parent path, 0% on the
  Arbitrum-parent path (ADR-001) — a production economics input to §5's
  ratification, not a testnet blocker.

## 7. Canonical status summary

- **Verified complete:** protocol spec, token contracts (both
  toolchains), market + AMM contracts, platform (142 checks), local
  network activation (live, block 756), tx-monitor, bridge rehearsal,
  developer ecosystem, ops center, testnet deployment package,
  security scan battery, HA failover (local), factory + sample app,
  Phase 5 audit set, ecosystem architecture + standards.
- **Awaiting infrastructure:** Nitro/Blockscout runtime, public
  testnet, canonical bridge, GitHub CI execution.
- **In flight:** indexer live verification, fuzz/invariant report,
  benchmarks, CI report, ecosystem manifest, application registry
  deployment/SDK.
- **Conflicts open:** 5 (§4) — one (platform↔indexer) blocks a live
  integration claim; the rest are reconcile-before-deploy items.
- **Owner gates:** 3 block the testnet/publication path (funding,
  host, GitHub selection); the production decisions are correctly
  separable and do not block the testnet.

---

## Alignment fixes applied 2026-12-01

Two of the §4 conflicts were configuration drift, not open decisions, and
are now fixed in the tree. Backups of every edited file sit beside the
originals as `.bak-20261201-align` (local only, excluded from any commit).
Conflicts #2 (platform↔indexer address) and #3 (indexer storage) remain
open as recorded; conflicts #4's constants (FOUNDER_BPS,
PROTOCOL_FEE_BPS) were not touched — they are owner decisions, not code
fixes.

### Conflict #1 — stale testnet template: FIXED

- **Before:** `chain/configs/testnet-sepolia.json` (fileVersion 1,
  "TEMPLATE ONLY") presented **both** candidate parents — Ethereum
  Sepolia 11155111 and Arbitrum Sepolia 421614 — with `parentChain` and
  the chain ID as unresolved `OWNER_DECISION`, contradicting the
  SDK-generated config in `chain/testnet/generated/`.
- **After:** the template (fileVersion 2) resolves the **testnet**
  environment to the generated config: a `testnet` section names
  Arbitrum Sepolia (421614) as the settlement parent, chain ID **782694**
  explicitly marked **PROPOSED — becomes real only at createRollup
  execution**, the deployer/initial chain owner
  `0xf2ccf8C2c715Ad0e147745F9Cc8a36e7dCf836C5`, the testnet role
  consolidation (sequencer/batch-poster/validator = deployer), and
  pointers to `generated/chain-config.json`,
  `generated/deployment-params.json`, and
  `generated/validation-report.json`. Two stale Phase 3 assumptions were
  also corrected against the generated artifacts: ArbOS is **51** (the
  SDK value; the draft assumed Robinhood's 61) and data availability is
  **rollup mode, `DataAvailabilityCommittee: false`** (the draft left
  AnyTrust open). RPC endpoints are labeled "ASSIGNED AT DEPLOYMENT —
  no testnet host exists yet" rather than presented as decisions.
- **Production preserved:** a clearly separated `production` section at
  the end of the same file keeps the production parent as
  **OWNER_DECISION (ADR-001 ratification pending)** with both production
  candidates (Ethereum mainnet L2 / Arbitrum One L3) and a pointer to
  `chain/configs/production.json`. The testnet resolution does not
  pre-decide production.
- **Evidence:** `node -e require(...)` parse → `JSON OK`; testnet parent
  reads back `Arbitrum Sepolia 421614`, chain ID `782694`, production
  parent reads back `OWNER_DECISION (ADR-001 ratification pending)`.

### Conflict #5 — platform had no testnet identity: FIXED

- **Before:** `platform/rtbnxh-inscriptions.html`'s `CHAIN_CONFIG` knew
  the 4663 reference network and the Arbitrum One production parent
  (42161) but had no entry for the proposed testnet.
- **After:** `CHAIN_CONFIG.testnet` added — `chainId: 782694`
  (`0xbf166`), `chainName: 'RTBNXH Testnet'`, status **"PROPOSED — not
  yet deployed"**, parent Arbitrum Sepolia (421614), ETH native
  currency, and **all service URLs empty** (`rpcUrls: []`,
  `blockExplorerUrls: []`, `indexerApiUrl`/`txMonitorUrl`/
  `bridgeApiUrl`/`faucetUrl: ''`) — the same honest unconfigured-state
  pattern as the existing Phase 2 slots. The primary network entry
  (4663) is unchanged, so nothing about the live reference network moved.
- **Display:** the Developers view's generated config table gained two
  rows from the entry ("RTBNXH testnet — chain ID 782694 · PROPOSED —
  not yet deployed" and "Testnet parent / gas — Arbitrum Sepolia …
  becomes real only when createRollup executes"); the Network view shows
  a "RTBNXH testnet — Chain ID 782694 — PROPOSED, not yet deployed
  (parent: Arbitrum Sepolia, 421614)" stat in both its live-monitor and
  data-layer branches. The mainnet row still reads "Not yet assigned" —
  the testnet proposal is never presented as a live network or as the
  mainnet identity.
- **Evidence:** harness extended with 3 checks (testnet config
  structure/URLs-empty, Developers display, Network display) in
  `platform/test-harness.cjs`. Baseline re-run before the fix: **142
  passed, 0 failed**. After the fix: **145 passed, 0 failed, run twice,
  stable**, zero page script errors.

**§4 status after these fixes:** #1 FIXED · #2 open (integration fix,
needs the indexer) · #3 open (production storage decision) · #4 open
(owner ratification of code defaults) · #5 FIXED.

---

## FINAL STATE — 2026-12-01 evening

This addendum supersedes the in-flight inventory in §3 and the status
summary in §7. Every workstream that was COLLECTED-PENDING, PENDING, or
IN FLIGHT at the time of the original report has since DELIVERED, and
the Phase 5/6 follow-on work has landed. The §5 owner gates are
unchanged. The canonical readiness verdicts now live in
`docs/phase5/production-readiness.md` (the M9 capstone); this section
records the final per-workstream state with its evidence.

### Workstreams — all DELIVERED

| Workstream | Headline result | Evidence |
|---|---|---|
| Reference indexer — live verification | Live Robinhood Chain (4663) verification completed: crosscheck **135/135 strict fields, 0 unexplained owner mismatches** against Ordihood's production indexer | `indexer/README.md`; `docs/phase5/indexer-hardening.md` §0 |
| Reference indexer — hardening (Phase 5 M7) | Suites: sanity **34/34**, namespaces **35/35**, content-headers **11/11**, local-chain end-to-end vs the real market contract **30/30**, reorg + crash recovery **15/15** (SIGKILL mid-scan recovered field-for-field). Cap constant corrected to the spec's 65,536. **RTBNXH catalog reconciliation 20/20 MATCH** | `docs/phase5/indexer-hardening.md` |
| Platform | Harness **186/186** (142 → 145 → 146 → 186 across the alignment, indexer, and Phase 6 passes); **live platform↔indexer integration proof 12/12** against the indexer serving the verified 4663 DB | `platform/test-harness.cjs`; `platform/test-live-indexer.cjs`; `docs/phase5/indexer-hardening.md` §3 |
| Contract fuzz + invariants (Phase 5 M4) | **No contract bugs found.** 25 fuzz tests at 10,000 runs each; 8 invariants (token 128×64 = 8,192 calls; market 256×500 = 128,000 calls, 0 reverts) | `docs/phase5/contract-fuzz-report.md` |
| Application registry (Phase 6 WS3) | Hardhat suite **18/18**; deployed on the local chain; the real activation inscription registered with creator-match and content-hash-match PASS | `contracts/registry/DEPLOYMENT-LOCAL.md` |
| End-to-end journey (Phase 6 WS10) | **PASS on two consecutive runs**, identical verdicts: inscribe → index → register → app-bound token (9/9 §9.2 checks; both negative controls void) → list → buy (split to the wei) → indexer owner == buyer | `docs/phase6/e2e-integration-test.md` |
| Ops center v2 (Phase 5 M2/M12) | Verification **22/22** live; incident→task-assignment records; recovery-action registry (7 AUTO-SAFE / 10 OWNER-GATED / 5 NEVER-AUTO); no-execution invariant test-proven; costs panel reads "unavailable — no billing source connected" | `docs/phase5/ops-center-v2.md` |
| Disaster-recovery drills (Phase 5 M8) | **D1–D4 all PASS** with observed evidence: RPC outage incident in 719 ms, recovery ≈1.1 s; corrupted DB detected and restored checksum-identical from the preserved backup; invalid configs rejected pre-start; dead parent RPC reported honestly (no fabricated data) | `docs/phase5/disaster-recovery-drills.md` |
| Security findings | **F-01 CLOSED** (debug namespace removed, incl. HA overlay instance), **F-03 CLOSED** (indexer content-serving sandbox headers, 11/11), **F-04 CLOSED** (tx-monitor loopback bind, live retest), **F-05 CLOSED** (faucet fail-closed + body cap, refusal proven against Arbitrum Sepolia), **F-06 CLOSED** (compose redis nesting; base + merged overlay validate). **F-02 OPEN** (Hardhat toolchain dependency advisories — gates the testnet *release tag*, not the deployment) | `docs/security-scans-phase4.md` §9; `docs/phase5/indexer-hardening.md` |
| SDK mint-address fix (Phase 6 follow-on) | Per-chain mint address now derived per spec §2 (decimal-digit form); unit **23/23**, integration **9/9**; tree-wide audit — the SDK was the only defective instance | `docs/phase6/sdk-mint-address-fix.md` |
| Performance baselines (Phase 5 M5) | Delivered, labeled LOCAL SIMULATION: RPC p50 ≈1 ms; sustained 117.7 tx/s (client-bound; node burst 409/s); 65,536 B inscription = exactly 2,642,440 gas; state-file recovery 1.7 s | `benchmarks/BASELINES.md` |
| CI / release automation (Phase 5 M10) | Workflows delivered (ci, security, lint, containers, release); every job's core commands executed locally as proof; release bundle v0.1.0 built clean with exclusion audit. GitHub-side execution still awaits publication | `docs/phase5/ci-cd.md`; `.github/workflows/` |
| Ecosystem architecture (Phase 6 WS1) | Complete: architecture + standards + `ecosystem-manifest.json` (the manifest §1/§3 recorded as absent has since landed) | `docs/phase6/ecosystem-architecture.md`; `docs/phase6/standards.md`; `docs/phase6/ecosystem-manifest.json` |
| Creator layer + command center (Phase 6 WS4/WS6/WS7) | Creator pages derived from the data layer; licensing-vs-ownership addendum (spec v1 text untouched); read-only command center collecting all 9 owner decisions; royalty earnings honestly "not derivable from available data" | `docs/phase6/creator-command-center.md`; `protocol/RTBNXH-CREATOR-METADATA-ADDENDUM.md` |
| Application factory (Phase 6 WS2) | Pipeline proven end-to-end incl. negative tests (oversize halts at BUILD, `eval(` halts at SECURITY). Sample **RTBNXH Pocket Drums: 14,370 B, status READY_FOR_OWNER_APPROVAL** — inscription/registration await the owner | `factory/`; `factory/samples/pocket-drums/release/manifest.json` |
| Local network preservation (Phase 7.1 §2) | Snapshot at block 756 + checksummed backup set; recovery test **7/7 PASS** on a separate instance. The local node is **not currently running** — it is a preserved snapshot, not a live service | `docs/phase5/production-readiness.md` §1; backup manifest in the build area |

### Tier verdicts (from the M9 capstone, `docs/phase5/production-readiness.md`)

- **Local: PROVEN** — everything executable without containers or
  funds has been executed and verified.
- **Testnet: READY, gated only on the owner** — Gate A funding
  (deployer balance 0; 1.5 Sepolia ETH shortfall), a Docker host, and
  the owner's go. Deployer key verified by derivation (MATCH);
  rollup address deterministically predicted.
- **Production: NOT READY** — 13 blockers enumerated in the capstone
  (PB-1 independent third-party audit … PB-13), five of them pure
  owner decisions. Internal scans + fuzzing are not an audit; this
  verdict is not softened.

### Conflicts register — FINAL

- **#1 FIXED** — testnet template aligned to the SDK-generated config
  (alignment addendum above).
- **#2 FIXED** — platform default indexer base is now
  `http://localhost:8463` with a response-mapping layer matching the
  indexer's actual routes; proven live (12/12) against the indexer
  serving the verified 4663 database (`docs/phase5/indexer-hardening.md`
  §3). The mismatch was deeper than the URL — the payload contract
  differed too — and both layers are now aligned.
- **#3 OPEN — owner/architecture decision** — indexer production
  storage: SQLite (shipped reference) vs the Postgres provisioned in
  the infrastructure stack. Undecided in code; recorded as capstone
  blocker PB-8.
- **#4 OPEN — owner decision** — code defaults that become real if
  deployed as-is: `FOUNDER_BPS = 100` and `PROTOCOL_FEE_BPS = 200` +
  market treasury. Ratification is the owner's; the constants were
  deliberately not touched.
- **#5 FIXED** — platform gained the proposed-testnet entry (782694,
  labeled PROPOSED — not yet deployed), alignment addendum above.

### Owner gates (§5) — unchanged

Funding and the Docker host block the testnet; the GitHub App
repository selection blocks publication; ADR-001 ratification, founder
allocation, market fee/treasury, and production key management block
production only. Nothing in this addendum moves a gate.

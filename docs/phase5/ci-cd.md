# RTBNXH — CI/CD and Release Automation (Phase 5, Mission 10)

Status as of 2026-12-01. GitHub publication is still blocked (the Muse
GitHub App lacks repository access to `RTBNXH-Chain`; owner action
pending), so **no workflow in this repository has run on GitHub yet**.
Every job below was authored against the real tree and its core
commands were executed locally as proof; the results table in §3 is
the honest local record, including the checks that fail today and why.

The name is RTBNXH. Nothing in this document invents a chain ID,
address, or deployment state.

## 1. What runs where

### `.github/workflows/ci.yml` (pre-existing — unchanged)
| Job | Contents |
|---|---|
| `contracts` | Hardhat suite + Foundry suite for the governance token |
| `market-contracts` | Hardhat suite for marketplace + AMM |
| `platform` | jsdom harness for the platform site |
| `indexer` | Reference indexer sanity suite |

### `.github/workflows/security.yml` (new)
| Job | Gate | Notes |
|---|---|---|
| `secret-scan` | **Blocking** | gitleaks-action v2.3.9, full-history checkout; weekly scheduled run in addition to push/PR |
| `dependency-audit` | **Blocking on critical** | Matrix over the 6 lockfile packages (contracts, contracts/market, platform, developers, chain/devnet, chain/testnet); per-package JSON + summary uploaded as artifacts; high/moderate are reported, triaged via Dependabot |
| `indexer-zero-deps` | **Blocking** | The indexer is zero-dependency by design (no lockfile exists to audit); the job fails if it ever gains a dependency silently |
| `slither-governance` | **Blocking on High** | crytic/slither-action v0.4.0, Slither 0.11.6 pinned, SARIF uploaded to code scanning |
| `slither-market` | Advisory | Same wiring, `fail-on: none` + `continue-on-error` — see the local baseline in §3; promote to blocking once the Phase 5 security register records triage of the V2-design findings |
| `codeql` | **Blocking** (GitHub default) | javascript-typescript, `security-extended` queries; covers developers/sdk, indexer, services/tx-monitor, services/ops-center, bridge/tracker, chain/testnet |

### `.github/workflows/lint.yml` (new)
| Job | Gate | Notes |
|---|---|---|
| `node-syntax` | **Blocking** | `node --check` over every JS source in services, bridge/tracker, indexer/src, developers/sdk, developers/faucet, chain/testnet, chain/devnet/scripts (23 files today) |
| `forge-fmt` | Advisory | `forge fmt --check` for contracts/ and contracts/market/; currently reports diffs (see §3). Remove `continue-on-error` after a one-time `forge fmt` pass |
| — | — | No solhint job: the repo has no `.solhintrc`, and a config was not invented just to have the job |

### `.github/workflows/containers.yml` (new)
| Job | Gate | Notes |
|---|---|---|
| `hadolint` | Blocking when Dockerfiles exist | Dynamic discovery; today the repo has **zero Dockerfiles** (the stack runs published images via Compose), so the job passes with a notice and starts linting automatically when one lands |
| `compose-config` | **Blocking** | `docker compose config` against infrastructure/docker-compose.yml, with CI-dummy values supplied for exactly the `${VAR:?}`-guarded variables. **Currently red for a real defect** — see §3 |

### `.github/workflows/release.yml` (new)
Tag-triggered (`v*`) or manual (`workflow_dispatch` with a version
input). Steps: install suite prerequisites → run `tests/run-all.sh`
(release fails if any suite that ran failed) → build the bundle →
upload artifacts → create a **draft** GitHub release (a human
publishes it; the workflow never does).

Bundle contents: the source tree with exclusions mirroring
`.gitignore` (node_modules, artifacts, cache, forge-out, forge-cache,
indexer runtime data, logs) plus release-hygiene extras: `*.bak-*`
local backups, real `.env` files (only the three `.env.example`
templates ship), `chain/local-activation` scratch build + chain
state, `benchmarks/state-*`, any `anvil-state.json`, and ops-center
runtime data. Assets: `rtbnxh-<version>.tar.gz`,
`rtbnxh-<version>.tar.gz.sha256`, `RELEASE-MANIFEST.json`
(version, commit SHA, build time, per-suite results).

### Versioning scheme
Semantic versioning. While RTBNXH is testnet-only, releases stay on
the **0.x line** (`v0.1.0`, `v0.2.0`, …): minor bumps for feature
milestones, patch bumps for fixes. The workflow warns on any tag
outside `v0.*.*`. **1.0.0 is reserved** for a release backed by the
production-readiness assessment and must not be cut by automation
alone.

### Supply-chain hygiene
Every third-party action in the new workflows is pinned to a full
commit SHA (resolved live from the GitHub API on 2026-12-01, with the
version in a trailing comment). Top-level `permissions:` are
`contents: read`; `security-events: write` is granted only to the
Slither/CodeQL jobs that upload SARIF, and `contents: write` only to
the release job. Dependabot (`.github/dependabot.yml`, pre-existing)
already watches github-actions + all npm packages weekly and will
propose pin bumps as PRs.

## 2. Branch protection recommendations (owner enables after publication)

Required status checks on `main` — use the exact job names:

- `Governance token contracts (Hardhat + Foundry)` (ci.yml)
- `Market ecosystem contracts (marketplace + AMM)` (ci.yml)
- `Platform (jsdom harness)` (ci.yml)
- `Reference indexer (sanity)` (ci.yml)
- `Secret scanning (gitleaks)` (security.yml)
- `Dependency audit (contracts)` and the other five matrix legs (security.yml)
- `Indexer dependency posture (zero-dependency by design)` (security.yml)
- `Slither (governance token contracts — blocking on High)` (security.yml)
- `CodeQL (JavaScript services)` (security.yml)
- `Node syntax check (services + SDK + indexer + tooling)` (lint.yml)
- `docker compose config (infrastructure)` (containers.yml) — enable
  after the redis healthcheck fix (§3) lands, or enable now and let
  it hold merges until the fix; it is red today for a real defect.

Deliberately NOT required until promoted: `forge fmt --check`
(advisory), `Slither (market + AMM contracts — advisory until
triage)`, `hadolint` (no Dockerfiles yet).

Also recommended: require pull requests with at least one review
before merging to `main`, dismiss stale approvals on new pushes,
require branches to be up to date before merging, and disable force
pushes to `main`. Release tags: protect `v*` tags from deletion.

## 3. Local proof results (executed 2026-12-01 in this workspace)

| Check | Local result | Detail |
|---|---|---|
| Workflow YAML validity | ✅ PASS | All 5 workflow files + dependabot.yml parse as YAML; job inventories match this document |
| Full test battery (`tests/run-all.sh`) | ✅ PASS | Exit 0; **5/5 suites PASS** — contracts (Hardhat), contracts (Foundry), contracts/market (Hardhat), platform (jsdom harness), indexer (sanity, 20/20) |
| `node --check` (lint job core) | ✅ PASS | All 23 JS files in scope parse clean |
| Slither — governance contracts | ✅ RAN, gate would PASS | Slither 0.11.6 (pip venv) on a scratch copy with dependencies: 34 contracts, 102 detectors → **0 High**, 1 Medium (`incorrect-equality`, VestingVault.release cliff comparison), 2 Low (`timestamp`, inherent to vesting), 2 Informational |
| Slither — market contracts | ✅ RAN, advisory as wired | 4 High / 7 Medium / 23 Low / 11 Informational / 1 Optimization. The Highs are the upstream-V2 design profile: 3× `arbitrary-send-eth` (router ETH-out functions send to the caller-specified `to`, by design) and 1× `weak-prng` (block.timestamp in the pair's TWAP `_update`). Triage belongs to the Phase 5 security findings register; the CI job reports + uploads SARIF without blocking until then |
| Secret scanning | ⚠️ FALLBACK RAN | gitleaks binary could not be installed locally (GitHub release downloads return empty through this VM's egress proxy) → the gitleaks job is **CI-only**. Fallback grep scan over the tree: no hits outside the vendored forge-std library's API definitions and labeled dev/test material; only `.env.example` files exist — no real `.env`, keystore, or seed material in the tree |
| npm audit gates | ⚠️ CI-ONLY | npm's audit endpoint is refused by this VM's egress proxy (`403 policy_denied` on `/-/npm/v1/security/audits/quick`) for all 6 lockfile packages — no local numbers exist and none are claimed. The gate logic (`npm audit --audit-level=critical`) is standard and runs on GitHub runners, which are not behind this proxy. Indexer verified separately: 0 dependencies, nothing to audit |
| `forge fmt --check` | ❌ DIFFS (advisory as wired) | 1 file under contracts/ (`test-foundry/RTBNXH.t.sol`), 8 files under contracts/market/src. A one-time `forge fmt` pass by the contract owners clears it; then promote the job to blocking |
| `docker compose config` | ❌ FAILS — real defect found | `services.redis.healthcheck additional properties 'environment' not allowed`. Cause: an `environment:` block (REDIS_PASSWORD) misplaced inside the healthcheck at infrastructure/docker-compose.yml **lines 287–288**. Fix: move that entry to the `redis:` service level (the healthcheck's `$$REDIS_PASSWORD` is evaluated inside the container, so the service environment is where it belongs). Proof the job is correct: a scratch copy with the block removed validates cleanly (`PATCHED COMPOSE CONFIG VALID`). The fix itself was NOT applied here — it belongs to the infrastructure owners |
| hadolint | ⚠️ CI-ONLY / no-op today | Binary not installable locally (same proxy block as gitleaks) and the tree contains zero Dockerfiles; the job's discovery step was verified by the same `find` it runs |
| CodeQL | ⚠️ CI-ONLY | Code scanning only runs on GitHub; no local equivalent was attempted or claimed |
| Release bundle build | ✅ PASS | Built exactly per release.yml with version `v0.1.0`: 297 files, 849,748 bytes; `sha256sum -c` verifies; exclusion audit of the tarball listing — node_modules 0, `*.bak-*` 0, anvil-state 0, indexer/data 0, local-activation build 0, real `.env` 0, `.env.example` templates 3 (shipped deliberately), all 5 workflow files + manifest included. The manifest records the 5/5 PASS battery above. First build caught a real leak (benchmark `anvil-state.json` files written by a parallel agent); the exclusion was added to release.yml and the rebuild is clean |

## 4. What remains CI-only until GitHub access lands

1. **First real runs of every workflow** — YAML is parse-validated and
   every locally-runnable command was executed, but GitHub-hosted
   execution (runner images, action downloads, SARIF upload to code
   scanning, draft-release creation) can only be proven on GitHub.
2. **gitleaks, hadolint, CodeQL, npm audit gates** — blocked locally
   by this VM's egress proxy (binary downloads emptied; npm audit API
   403), all standard on GitHub runners.
3. **Branch protection** — cannot be enabled until the repository is
   published and the workflows have run at least once (GitHub only
   offers checks it has seen). §2 is the checklist for that moment.
4. **Dependabot PRs** — configured already; they will only start
   arriving after publication.

## 5. Known follow-ups (owned elsewhere, recorded here)

- infrastructure: move the redis `environment:` entry (compose
  lines 287–288) to service level → un-reds `compose-config`.
- contracts owners: one-time `forge fmt` pass (9 files) → promote
  `forge-fmt` to blocking.
- security register (Phase 5 Mission 4): triage the market Slither
  profile → promote `slither-market` to `fail-on: high`.
- owner: add `RTBNXH-Chain` to the Muse GitHub App's repository
  selection → unblocks publication, first CI runs, and §2.

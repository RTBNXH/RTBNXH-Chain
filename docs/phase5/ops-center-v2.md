# RTBNXH — Phase 5 M2/M12: Ops Center v2

**Date:** 2026-12-01 · **Scope:** `services/ops-center/` (extended in
place; v1 files backed up as `*.bak-20261201-opsv2`) · **Companion
record:** `docs/phase5/disaster-recovery-drills.md` (Mission M8)

v2 adds three capabilities to the ops center — specialist task
assignments, a recovery-action registry, and owner dashboard panels —
under the v1 architecture rule, unchanged and re-proven:

> **The ops center executes no infrastructure action of any class,
> including AUTO-SAFE.** It detects, assigns, recommends, and
> notifies. Every write it makes is to its own data directory.

---

## 1. Incident → specialist task assignment (M2)

When an incident opens, the service now creates a structured
**task-assignment record** in `data/assignments.jsonl` (append-only,
replayed at startup with the same discipline as the incident log):

| Field | Content |
|---|---|
| `id` | `TASK-YYYYMMDD-NNNN` |
| `incidentId` / `detectorId` / `detectorName` | the incident it belongs to |
| `severity` | mirrors the incident, including WARN → CRIT escalations |
| `recommendedRunbook` | the incident's runbook path |
| `assignedRole` | specialist role from the registry's detector mapping |
| `recoveryAction` | `{ id, action, class }` from the registry |
| `authorizationNote` | class-specific wording (see §2) |
| `status` | `assigned` → `acknowledged` → `completed`, driven by the incident lifecycle (auto-resolve and manual ack/resolve both update it) |

Role mapping (all nine detectors): `rpc_reachability`, `chain_id`,
`block_stall`, `finality_lag`, `tx_monitor_link`, `disk_pressure` →
**node-ops**; `indexer_lag` → **indexer-ops**; `tx_failure_rate` →
**security**; `explorer_health` → **platform-ops**.

Assignments are exposed at `GET /api/assignments` (`?state=open`
filters to uncompleted), cross-linked from the incident record
(`assignmentId`), rendered in the UI's Task assignments section, and
listed in the daily report. An assignment is a work order for a
human: it is never dispatched anywhere, and acknowledging it records
awareness only — the same semantics v1 established for incidents.

## 2. Recovery-action registry (M12)

**File:** `services/ops-center/recovery-actions.json` — version 1,
dated 2026-12-01. It classifies **every recovery action referenced
by the seven runbooks** in `infrastructure/runbooks/` (plus the HA
failover action and the NEVER-AUTO governance set) into exactly one
class — **22 actions: 7 AUTO-SAFE · 10 OWNER-GATED · 5 NEVER-AUTO**.

- **AUTO-SAFE** (reversible, no financial/consensus effect):
  restart a read-only service, HA RPC failover, indexer restart,
  indexer catch-up resync, indexer full resync (deterministic replay
  of a derived cache; runbook precondition: back up the current DB
  first), scheduled backups, read-only diagnosis.
- **OWNER-GATED** (explicit owner authorization first): sequencer
  restart, chain-node recovery restart, batch-poster wallet refund,
  configuration changes, disk-space freeing (deletion), database
  restore, database drop/recreate, chain-data volume deletion,
  operator key rotation, backup pruning.
- **NEVER-AUTO** (never automated under any circumstance, per the
  Phase 5 directive): change consensus parameters, transfer
  rollup/contract ownership, mint or alter token supply, change
  financial permissions (market fee, treasury, bridge permissions,
  vesting beneficiaries), change the validator set.

Each entry carries the action, its class, a rationale grounded in
the runbook that references it, and the runbook link. The file also
carries the detector → (action, role) mapping used by §1, and a
`policy` statement: **classification governs what an operator — or a
future, separately authorized automation layer — may do; it grants
the ops center nothing.**

The service reads the registry at startup (`REGISTRY_FILE`,
default `./recovery-actions.json`) and annotates: incident records
gain a `recoveryAction` field; the UI shows the class chip on both
incidents and assignments; the daily report prints the classified
action + rationale under each open recommendation. If the registry
cannot be loaded, incidents still open normally with no
classification and the service logs why — degraded annotation, never
a fabricated one. `GET /api/registry` serves the full registry.

**No-execution proof.** `test/no-exec.test.js` statically scans every
JavaScript file in the service (server + tools) for subprocess/exec/
spawn/eval/vm primitives and fails on any hit; it also asserts the
server binds `127.0.0.1` only, lists every filesystem write call site
(exactly 3, all to the service's own data files: incident log,
assignment log, report files), and asserts the registry carries all
three classes with the full NEVER-AUTO set. **Result: PASS** (22
actions: AUTO-SAFE=7, OWNER-GATED=10, NEVER-AUTO=5).

## 3. Owner dashboard panels (M12)

Panels are curated JSON generated **from the project's own
documents** by `tools/build-panels.js` into `services/ops-center/
panels/`, and served verbatim (plus `servedAt` and a staleness flag,
`PANEL_STALE_HOURS` default 48) at `GET /api/panels` and
`GET /api/panels/:name`. Every panel cites its sources and its
generation timestamp; a missing/unparsable panel file is served as
UNAVAILABLE with the reason.

| Panel | Source documents | Content served |
|---|---|---|
| `security` | `docs/security-scans-phase4.md` (§8 register + §9 fixes), `docs/phase5/contract-fuzz-report.md` | 15 findings: **11 open / 4 closed** (High 1 closed; Medium 2 open / 2 closed; Low 6 open / 1 closed; Info 3 open) + fuzz verdict: "No contract bugs found", 7 suites (7/7, 4/4, 5/5, 6/6, 3/3, 8/8, regression 32/32) |
| `deployments` | `chain/local-activation/ACTIVATION-REPORT.md`, `chain/testnet/DEPLOYMENT-MANIFEST.md` | Local simulation: 10 contract deployments with addresses, tx hashes, blocks; supply exactly 21,000,000; restart test PASS. Public testnet: **not deployed — funding gate** (chain 782694 PROPOSED, deployer balance 0, shortfall 1.5 Sepolia ETH, Gate A the only gate) |
| `agents` | `docs/release-readiness.md` §7, reconciled against deliverable artifacts present in the tree | 28 workstreams. At first generation: 21 delivered · 6 gated · 1 in flight — the in-flight one being this v2 task itself. With this document landed and the panels regenerated, the served panel reads **22 delivered · 6 gated · 0 in flight** |
| `costs` | — none exists — | **UNAVAILABLE — "unavailable — no billing source connected."** No billing account, invoice feed, or cost API is connected and no paid hosting is running; research estimates are explicitly not presented as figures |

The daily report gained a matching "Owner panels (summary)" section,
and the UI renders all four panels with source citations and STALE
badges in a new Owner dashboard section.

## 4. Verification — v1 behavior re-run end-to-end (v2 build)

**Method:** `tools/verify-v2.js` (pure-HTTP driver; starts nothing)
against a scratch stack — Anvil (chain 31337, 1 s blocks) on :8583,
tx-monitor on :8584, ops-center on :8585 with a scratch `DATA_DIR`,
`POLL_MS=500`, v1's verification thresholds. **22/22 assertions
passed** (2026-12-01T23:49:08–23:49:26Z):

- Healthy: overall OK, head advancing (10 → 12); status payload
  carries registry v1, assignment counts, and panel states.
- Stall induced via the node's mining-control RPC (head frozen at
  13): `INC-20261201-0001` opened (WARN 23:49:13.072Z), carrying
  `recoveryAction = restart-sequencer-node / OWNER-GATED`.
- `TASK-20261201-0001` created with it: role **node-ops**, status
  `assigned`, cross-linked both ways (`incident.assignmentId`).
- Escalation to CRIT at 23:49:14.574Z; the assignment's severity
  tracked it. Acknowledged via API → assignment `acknowledged`.
- Mining resumed → incident auto-resolved 23:49:17.077Z ("Detector
  recovered to OK") → assignment `completed`. The persisted
  `assignments.jsonl` shows the full four-record arc
  (assigned/WARN → assigned/CRIT → acknowledged → completed).
- Registry endpoint: 22 actions, class counts 7/10/5. Panels: all
  four served; costs UNAVAILABLE with the exact honesty message;
  security counts match the source register (11 open / 4 closed);
  deployments shows the testnet funding gate; every panel cites a
  source or states why not. Report contains the Task assignments and
  Owner panels sections; the UI serves both new sections.

Everything v1 verified (collectors, hysteresis, lifecycle,
persistence, reports) is exercised by the same arc — the stall path
is v1's own exercise, now with the v2 records attached. One
local-simulation artifact, noted for honesty: Anvil answers the
`finalized` tag with block 0, so on a long-running Anvil-backed
deployment the finality detector would eventually WARN on lag alone;
on the production Nitro topology the tag is a real signal (v1's
Hardhat devnet tracked head). This is a property of the stand-in
node, not a v2 change.

## 5. Files changed / added

- `services/ops-center/server.js` — registry loading + annotation,
  assignment store + lifecycle hooks, panels serving, report
  sections, `/api/assignments` + `/api/registry` + `/api/panels*`
  routes, status-payload additions. (Backup: `server.js.bak-20261201-opsv2`.)
- `services/ops-center/index.html` — Task assignments + Owner
  dashboard sections, registry class chips. (Backup alongside.)
- `services/ops-center/README.md` — v2 documentation. (Backup alongside.)
- `services/ops-center/recovery-actions.json` — **new**, registry v1.
- `services/ops-center/panels/{security,deployments,agents,costs}.json` — **new**, generated.
- `services/ops-center/tools/build-panels.js` — **new**, panel generator.
- `services/ops-center/tools/verify-v2.js` — **new**, verification driver.
- `services/ops-center/test/no-exec.test.js` — **new**, no-execution proof.

## 6. Honest limits

- Panel data is only as fresh as the last `build-panels.js` run;
  staleness is flagged, not hidden, and regeneration is a manual
  step after source documents change.
- The agents panel's statuses derive from the release-readiness
  report plus artifact existence — a workstream whose document
  exists but whose content regressed would still read "delivered"
  until the readiness report is re-executed.
- The registry's classifications are policy as of 2026-12-01; adding
  a runbook action without a registry entry leaves that action
  unclassified (annotation absent), which the UI/report show as such
  rather than guessing a class.
- As in v1: RPC-observable signals only; no sequencer-internal
  metrics exist in this environment.

# RTBNXH — Phase 5 M8: Disaster-Recovery Drills

**Date:** 2026-12-01 · **Environment:** local simulation only. Every
drill ran on scratch instances and scratch ports (8583–8596 range and
drill-specific 8591–8596); the local-activation node on :8547 was
never touched (it was not answering at drill time and was left
exactly as found — drills used their own nodes). No drill is marked
PASS without the observed behavior quoted below.

| Drill | Verdict |
|---|---|
| D1 — RPC outage | ✅ **PASS** |
| D2 — Database failure | ✅ **PASS** |
| D3 — Invalid config rejection | ✅ **PASS** |
| D4 — Parent RPC failure | ✅ **PASS** |

---

## D1 — RPC outage

**Procedure.** Scratch stack: Anvil (chain 31337, 1 s blocks, state
file with 1 s dump interval) on :8591, tx-monitor on :8593,
ops-center on :8592 (scratch data dir, 500 ms polls). Three real
1 ETH transfers were sent between the node's unlocked accounts
(txs `0x7d4c13ed…aea87`, `0xdfdd1155…f33e5b3`, `0x40cb7033…7a53373`),
the ops center reached overall OK at head 8, and the node was then
killed with SIGKILL mid-operation. Recovery = relaunch the node from
its state file, per the manifest's restore procedure.

**Observed.**
- Kill at **23:49:59.876Z** → `INC-20261201-0001`
  (**rpc_reachability, CRIT**) opened at **23:50:00.595Z** —
  **detection latency 719 ms**. Runbook attached:
  `infrastructure/runbooks/restart-services.md`; banner "OWNER
  AUTHORIZATION REQUIRED — not executed".
- Task assignment `TASK-20261201-0001` created with the incident:
  role **node-ops**, action `restart-chain-node-recovery`, class
  **OWNER-GATED**, status `assigned`.
- While the RPC was down, the dependent detectors reported
  **UNKNOWN** with honest messages ("Chain ID cannot be checked
  while the RPC is unreachable", "Block production cannot be
  observed while the RPC is unreachable") — no fabricated readings.
- Relaunch from the state file at 23:50:00.990Z restored head **8**
  (the exact pre-kill height; the 1 s state-dump interval had the
  kill-height state). Incident auto-resolved at **23:50:02.117Z**.
- **Time-to-healthy: 1,127 ms** from relaunch to incident resolution;
  head advancing afterwards (13 by drill end).

**Verdict: PASS.** Detection, honest degradation, assignment
creation, and state-file recovery all behaved as designed.

## D2 — Database failure

**Procedure.** Work on copies only: the Phase 7.1 backup set's
`indexer.db` (`~/workspace/rtbnxh-chain-build/backups/
local-network-20261201/`) was copied to a scratch dir; one copy was
corrupted (512 bytes XOR-flipped at four offsets: the schema page at
offset 100 and interior pages at 500,000 / 2,000,000 / 4,500,000);
detection = SQLite `PRAGMA integrity_check` + a real read; recovery =
fresh copy from the backup set; verification = SHA-256 against the
backup manifest + integrity check + row counts.

**Observed.**
- The backup artifact itself hashes to
  `9c13bc16a00b633fd18dce3dfc695a0d15425464ee67ab74b2e969caa50dae94`
  — exactly the BACKUP-MANIFEST.md value.
- Pristine copy: `integrity_check` = **ok**; counts — observations
  **25,906**, ranges 1, inscriptions 0, transfers 0, content 0,
  duplicates 0, rejected 0 — identical to the counts recorded in the
  backup manifest (a mid-scan snapshot, as the manifest states).
- Corrupted copy: `integrity_check` fails with `Error: in prepare,
  database disk image is malformed (11)`; a plain
  `SELECT count(*) FROM observations` fails the same way.
  **Corruption is detected by both the integrity path and ordinary
  reads — the indexer cannot silently run on this database.**
- Restored copy (fresh from the backup set): SHA-256 identical to
  the manifest value, `integrity_check` = **ok**, all seven table
  counts identical to the pristine copy.
- The backup-set original was re-hashed after the drill: unchanged.

**Verdict: PASS.** Detection, restore, and verification all proven
against the real backup set; the original was never modified.

## D3 — Invalid config rejection

**Procedure.** `docker compose config` (Docker 29.1.3, Compose
2.40.3 — reinstalled for this drill via the persisted minimal apt
setup) against `infrastructure/docker-compose.yml`. Three broken
variants, plus a control. Dummy env values only; no daemon was
running at any point, so nothing could have started even if
validation had passed.

**Observed.**
- **Control** (valid file + env containing all 9 required
  `${VAR:?}` variables): exit **0** — the shipped config is valid.
- **Broken A — schema error** (an invalid `not_a_real_compose_key`
  attribute injected into the `nitro-node` service of a scratch
  copy): exit **1**, message: `validating …/broken-schema.yml:
  services.nitro-node additional properties 'not_a_real_compose_key'
  not allowed`.
- **Broken B — missing required secret** (valid file, env with
  `REDIS_PASSWORD` removed): exit **1**, message: `error while
  interpolating services.redis.command.[]: required variable
  REDIS_PASSWORD is missing a value: set REDIS_PASSWORD in .env` —
  the fail-closed `${VAR:?}` guard fires and names the variable.
- **Broken C — both faults together**: exit **1** (the interpolation
  guard fires first).
- `docker ps` confirms no daemon is even running: validation is
  entirely pre-start, so a rejected config can never partially start
  the stack.

**Verdict: PASS.** Both fault classes are rejected before any
service starts, with messages that name the exact fault.

## D4 — Parent RPC failure

**Procedure.** A scratch tx-monitor on :8595 was pointed at a dead
parent RPC (`http://127.0.0.1:8596`, nothing listening) and left to
poll for ~3.5 s. An Anvil (chain 31337, 1 s blocks) was then started
on :8596 — the endpoint "returns" — and recovery was timed.

**Observed.**
- While the parent was down, `GET /api/status` reported:
  `chainId: null`, `headBlock: null`, `rpcHeadBlock: 0`,
  `trackedTxs: 0`, `lastError: "connect ECONNREFUSED
  127.0.0.1:8596"`. `GET /api/txs` returned zero transactions.
  **No fabricated chain data of any kind** — the consumer surfaces
  the dependency failure itself, with nulls where data would go.
- Parent started at 23:50:38.592Z; the monitor recovered
  (chainId 31337, headBlock 1, `lastError` cleared to null) in
  **1,646 ms**; the head kept advancing afterwards (rpcHead 3 by
  drill end).

**Verdict: PASS.** Honest down-state, clean recovery, no stale or
invented values in between.

---

## Notes

- Drill harnesses and raw outputs were kept out of the repo tree
  (scratch space); the figures above are transcribed from their
  recorded outputs, and the D1 incident/assignment records are in the
  drill's own ops-center data dir using the production record format.
- D1's 719 ms detection and 1.1 s recovery are local-simulation
  numbers (500 ms polling, in-process node); on the production
  topology the same sequence is bounded by the configured poll
  interval and the Nitro node's real restart time, which the
  restart-services runbook budgets in minutes.
- The drills exercise the recovery *paths the runbooks prescribe*
  (state-file relaunch, backup restore, config validation, consumer
  honesty). They do not exercise a Nitro node's own recovery — no
  container can execute in this VM (proven in Phase 3), so that
  remains a Docker-host acceptance item, as recorded in the
  production-readiness backlog.

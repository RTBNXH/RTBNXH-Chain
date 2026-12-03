# RTBNXH — Network Operations Center

Phase 2 §9 deliverable. An AI-assisted operations center for the RTBNXH
network that **detects, analyzes, recommends, and notifies** — and
nothing more.

## The hard architecture rule

Read-only diagnostics are separated from privileged infrastructure
actions. This service:

- polls **read-only** endpoints (chain RPC, the transaction monitor's
  API, the indexer's API, an explorer health URL, local disk stats);
- runs detectors with hysteresis over those signals;
- opens **incidents** with plain-language explanations;
- attaches a **documented recommendation** (a runbook from
  `infrastructure/runbooks/`) to every incident;
- generates status reports.

It **never executes an infrastructure action**. It has no code path
that restarts a service, resyncs an indexer, restores a database,
sends a transaction, or touches a wallet. Privileged recommendations
are displayed with an **"OWNER AUTHORIZATION REQUIRED — not
executed"** banner. The only files it writes are its own incident log
and generated reports under its data directory. Acknowledging or
resolving an incident from the UI changes only the incident record —
acknowledgement explicitly means "a human has seen this", not "an
action was taken".

## Files

- `server.js` — the whole service (Node ≥ 18, built-in modules only).
- `index.html` — the UI, served at `/` (status tiles, detector list,
  incident feed with recommendations, report viewer).
- `data/incidents.jsonl` — append-only incident log (created at
  runtime; replayed on startup, so incidents survive restarts).
- `data/reports/report-YYYY-MM-DD.md` — daily report files (written
  on startup, on the configured interval, and on demand).
- `VERIFICATION.md` — the recorded live verification exercise
  (2026-12-01): healthy operation, stall and RPC-down incidents with
  runbook recommendations, acknowledgement, and recovery.

### v2 additions (Phase 5 M2/M12)

- `recovery-actions.json` — the versioned recovery-action registry
  (see below).
- `data/assignments.jsonl` — append-only task-assignment log (same
  replay discipline as incidents).
- `panels/*.json` — curated owner-dashboard panel data, generated
  from the project's own documents by `tools/build-panels.js`.
- `tools/build-panels.js` — the panel generator (run it after the
  source documents change; every panel records its source + the
  generation timestamp).
- `tools/verify-v2.js` — pure-HTTP live verification driver for the
  v2 behavior (healthy → stall → incident + assignment → ack →
  resolve, plus registry/panel/report assertions).
- `test/no-exec.test.js` — static proof that no execution primitive
  (subprocess/exec/spawn/eval/vm) exists anywhere in this service's
  code, and that the registry carries all three action classes with
  the full NEVER-AUTO set. Run: `node test/no-exec.test.js`.

## Task assignments (v2)

When an incident opens, the service creates a structured
**task-assignment record**: incident ID, detector, severity, the
recommended runbook, the assigned specialist **role** (from the
registry's detector mapping — `node-ops`, `indexer-ops`, `security`,
`platform-ops`), the classified recovery action, and a status that
follows the incident lifecycle (`assigned` → `acknowledged` →
`completed`; severity tracks escalations). Assignments are records
the owner/operator acts on. They are never dispatched anywhere, and
creating one changes nothing outside the assignment log.

## Recovery-action registry (v2)

`recovery-actions.json` classifies every recovery action referenced
by `infrastructure/runbooks/` into exactly one class:

- **AUTO-SAFE** — reversible, no financial/consensus effect (restart
  a read-only service, HA RPC failover, indexer resync, backups,
  read-only diagnosis). 7 actions.
- **OWNER-GATED** — requires explicit owner authorization (sequencer
  restart, config changes, poster-wallet refund, key rotation,
  database restore, volume deletion). 10 actions.
- **NEVER-AUTO** — consensus parameters, ownership, token supply,
  financial permissions, validator set. Never automated under any
  circumstance. 5 actions.

The ops center **reads** the registry to annotate incident
recommendations and assignments ("this recommendation is OWNER-GATED
— not executed"). Classification grants the service nothing: it
executes **no** action of any class, including AUTO-SAFE.

## Owner dashboard panels (v2)

`GET /api/panels` (or `/api/panels/:name`) serves four panels, each
labeled with its source documents and generation date, with a
staleness flag when the data is older than `PANEL_STALE_HOURS`:

- **security** — the findings register from
  `docs/security-scans-phase4.md` (open/closed per finding, fixes
  from its §9) plus the contract fuzz verdict summary.
- **deployments** — local-activation deployment history (contracts,
  tx hashes, blocks) and the public testnet's status: *not deployed
  — funding gate*.
- **agents** — the phase workstream inventory (delivered / in flight
  / gated) from `docs/release-readiness.md`, reconciled against the
  deliverable artifacts present in the tree.
- **costs** — **unavailable — no billing source connected.** No
  billing source exists, so the panel says so and shows no numbers.

A missing or unparsable panel file is served as UNAVAILABLE with the
reason — never as invented data.

## Run

```sh
node server.js            # defaults: devnet RPC :8545, monitor :8788, UI/API on :8790
```

Open `http://127.0.0.1:8790/`.

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8790` | HTTP port for UI + API |
| `RPC_URL` | `http://127.0.0.1:8545` | Chain JSON-RPC endpoint (read-only use) |
| `EXPECTED_CHAIN_ID` | *(unset)* | If set, the chain-ID detector compares against it. If unset, the first observed chain ID becomes the reference and any later change is a mismatch. |
| `TX_MONITOR_URL` | `http://127.0.0.1:8788` | Transaction monitor base URL (`/api/status`, `/api/txs`) |
| `INDEXER_URL` | *(unset)* | Indexer base URL (`/stats`). Unset = indexer detector reports NOT CONFIGURED, honestly. |
| `EXPLORER_URL` | *(unset)* | Explorer health-check URL. Unset = not monitored. |
| `CHAIN_LABEL` | `RTBNXH local devnet` | Display label |
| `POLL_MS` | `2000` | Collector poll interval |
| `CONFIRM_POLLS` | `2` | Hysteresis: consecutive polls that must agree before a detector state changes |
| `STALL_WARN_POLLS` / `STALL_CRIT_POLLS` | `3` / `6` | Polls with an unchanged head before stall WARN / CRIT |
| `INDEXER_LAG_WARN` / `INDEXER_LAG_CRIT` | `50` / `500` | Indexer lag thresholds (blocks) |
| `TX_FAIL_WARN_PCT` / `TX_FAIL_CRIT_PCT` / `TX_FAIL_MIN_SAMPLE` | `10` / `25` / `10` | Tx failure-rate thresholds and minimum settled-tx sample |
| `FINALITY_LAG_WARN` / `FINALITY_LAG_CRIT` | `100` / `1000` | Finalized-behind-head thresholds (blocks) |
| `DISK_WARN_PCT` / `DISK_CRIT_PCT` | `80` / `92` | Data-volume usage thresholds |
| `REPORT_INTERVAL_MS` | `86400000` | Daily-report rewrite interval |
| `DATA_DIR` | `./data` | Incident log + reports directory |
| `PANELS_DIR` | `./panels` | Curated panel JSON files (v2) |
| `REGISTRY_FILE` | `./recovery-actions.json` | Recovery-action registry path (v2) |
| `PANEL_STALE_HOURS` | `48` | Panel data older than this is flagged STALE (v2) |

## Detectors

| Detector | Signal | Runbook attached |
|---|---|---|
| RPC endpoint | `eth_chainId` / `eth_blockNumber` reachability + latency | `restart-services.md` |
| Chain ID | observed vs expected/learned chain ID | `restart-services.md` |
| Block production (stall) | head unchanged for N polls (RPC reachable) | `sequencer-outage.md` |
| Finality / batch posting | `finalized` block lagging head | `batch-poster-failure.md` |
| Indexer synchronization | indexer head (from `/stats` ranges) vs chain head | `resync-indexer.md` |
| Transaction monitor link | monitor API reachability (observability, not chain health) | `restart-services.md` |
| Transaction failure rate | reverted share of settled txs in the monitor window | `restart-services.md` (read-only diagnosis) |
| Disk pressure | usage of the data volume (`fs.statfs`) | `restart-services.md` |
| Block explorer endpoint | HTTP health of `EXPLORER_URL` | `restart-services.md` |

States are `OK` / `WARN` / `CRIT` / `UNKNOWN`. `UNKNOWN` is used
honestly: when the RPC is down, dependent detectors say "cannot be
observed" instead of guessing, and unconfigured sources say so.

## Incidents

An incident opens when a detector enters WARN/CRIT, escalates in
place on WARN → CRIT, and auto-resolves when the detector returns to
OK. Operators can `POST /api/incidents/:id/ack` (awareness only) or
`POST /api/incidents/:id/resolve` (manual close with a note). Every
transition is appended to `data/incidents.jsonl` and replayed at
startup.

## API

- `GET /api/status` — overall level, chain snapshot, collector
  health, detector states, incident counts.
- `GET /api/detectors` — detector list only.
- `GET /api/incidents` — all incidents, newest first (`?state=open`
  for unresolved only).
- `POST /api/incidents/:id/ack` — body `{ "by": "name" }`.
- `POST /api/incidents/:id/resolve` — body `{ "note": "…" }`.
- `GET /api/report` — markdown network status report (current state,
  detector table, incidents in the last 24h, open recommendations).
  `?format=json` wraps it as `{ "markdown": "…" }`.
- `POST /api/report/write` — writes today's report file and returns
  its path.
- `GET /api/assignments` — task assignments, newest first
  (`?state=open` for uncompleted only). *(v2)*
- `GET /api/registry` — the recovery-action registry (version,
  classes, all actions, detector mapping). *(v2)*
- `GET /api/panels` / `GET /api/panels/:name` — owner dashboard
  panels (`security`, `deployments`, `agents`, `costs`), each with
  source citations, generation date, and staleness flag. *(v2)*

## Honest limits

- **RPC-observable signals only.** There are no sequencer-internal
  metrics in this environment (no Nitro node is running): queue
  depth, batch-poster wallet balance, and validator/assertion state
  are not visible to any RPC consumer. Detectors infer sequencer and
  poster health from head and finality progression, and say so.
- The indexer and explorer collectors are implemented but were
  verified in their unconfigured state during the recorded exercise
  (no indexer API or explorer was running); their detectors report
  NOT CONFIGURED rather than pretending coverage.
- Notifications are the UI, the API, and the report files. No
  external alerting channel (email/webhook) is wired up.

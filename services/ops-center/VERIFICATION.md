# Ops Center — Verification Record (2026-12-01)

Live exercise of `services/ops-center` against the real local stack.
All timestamps UTC. All incident IDs, states, and timestamps below are
from the ops center's own API and its persisted incident log
(`data/incidents.jsonl`, 9 incidents recorded during the exercise) —
not reconstructed by hand.

## Configuration used

- Devnet: Hardhat node, chain ID 31337, `http://127.0.0.1:8545`
  (from `chain/devnet`, the build tree copy with dependencies
  installed; the chain is in-memory and resets on restart).
- Transaction monitor: `services/tx-monitor`, `PORT=8788`.
- Ops center: `POLL_MS=1000`, `STALL_WARN_POLLS=3`,
  `STALL_CRIT_POLLS=6`, `CONFIRM_POLLS=2` (default hysteresis),
  `INDEXER_URL` / `EXPLORER_URL` unset (detectors must report NOT
  CONFIGURED honestly).
- A feeder script sent one small ETH transfer every ~1.2 s so the
  on-demand-mining devnet's head advanced — the local stand-in for
  sequencer block production.

## Timeline

**22:40:20Z — startup transient (full lifecycle #1).** The ops center
started seconds before the feeder's first transaction landed, so the
head genuinely sat at block 0. The stall detector fired for real:
`INC-20261201-0001` opened WARN at 22:40:25 ("Head unchanged for 4
consecutive polls"), escalated to CRIT at 22:40:28 (7 polls), and
**auto-resolved at 22:40:37** when blocks began to flow. Runbook
attached: `infrastructure/runbooks/sequencer-outage.md`, privileged,
banner "OWNER AUTHORIZATION REQUIRED — not executed".

**22:40:38Z — healthy state.** `GET /api/status`: overall **OK**,
head advancing, chain ID 31337 learned as reference, finalized block
tracking head, monitor answering, disk 7.1%, indexer/explorer
detectors UNKNOWN with "not configured" explanations.

**~22:40:44Z — node killed (harness accident, recorded honestly).**
A `pkill` matched the launching shell's own command line and tore
down the devnet's process tree. The ops center observed it
correctly: `INC-20261201-0002` (block_stall WARN, head frozen) then
`INC-20261201-0003` (**rpc_reachability CRIT**, runbook
`restart-services.md`). While the RPC was down, the chain-ID, stall,
and finality detectors reported **UNKNOWN — "cannot be observed"**,
not false readings.

**Parser fix found by the exercise.** The monitor's `/api/txs`
returns `{ "txs": [...] }`, not a bare array; the ops center now
normalizes both shapes. After the fix the failure-rate detector
evaluated real data (7 settled txs, later **18 settled, 0 reverted,
0%**).

**Persistence + recovery.** The ops center was restarted to deploy
the fix and logged **"incidents loaded: 3"** — the JSONL log replays.
The devnet was restarted at ~22:41:30Z; `INC-20261201-0002` and
`INC-20261201-0003` **auto-resolved at 22:41:27–22:41:32** as the
detectors recovered.

**A real stall, caught.** The restarted Hardhat rejected feeder
transactions that omit an explicit gas limit (node default 30M gas
exceeds the EIP-7825 per-tx cap of 2²⁴), so the head froze at block
7 and the stall detector fired again (`INC-20261201-0004`,
`INC-20261201-0005`). The detector was right; the harness was wrong.
Feeder fixed with `gas: 0x5208`; by **22:42:26Z overall OK, head 15,
0 open incidents**.

**Clean stall arc + acknowledgement (INC-20261201-0009).** Feeder
stopped with the node alive: incident opened WARN **22:43:05**
(block 8, sequencer-outage runbook), escalated CRIT **22:43:08**,
**acknowledged via `POST /api/incidents/:id/ack` at 22:43:14**
(state `acknowledged`; the history entry records that acknowledgement
is human awareness only). Feeder resumed; incident **auto-resolved
22:43:27**.

**Second RPC-down arc.** `INC-20261201-0007` rpc_reachability CRIT
opened 22:42:33, resolved 22:42:49 on node recovery — same correct
runbook (`restart-services.md`) and authorization banner.

**Reports.** At **22:43:36Z** (overall OK, head 17, 9 incidents
total, 0 open): `GET /api/report` returned the markdown report
(current state, detector table, last-24h incidents, open
recommendations section); `POST /api/report/write` wrote
`data/reports/report-2026-12-01.md`. The UI at `/` served with title
"RTBNXH — Network Operations Center".

**Shutdown.** All processes stopped (devnet, feeder, tx-monitor,
ops-center); ports 8545 / 8788 / 8790 confirmed silent.

## Environment note

The sandbox reaped background process trees several times during the
exercise (devnet instances were replaced twice; one duplicate launch
was refused with EADDRINUSE because a node was in fact still
listening). Every such event appears above as the detectors actually
observed it — the incident log is the record, gaps and all.

## What was proven

- Collectors read the chain RPC, the tx-monitor API, and local disk;
  unconfigured sources (indexer, explorer) report NOT CONFIGURED.
- Stall and RPC-down detectors fire with correct plain-language
  explanations and the correct runbooks (sequencer-outage /
  restart-services), each privileged recommendation carrying the
  "OWNER AUTHORIZATION REQUIRED — not executed" banner.
- Hysteresis: single-poll blips do not open incidents; state changes
  need 2 consecutive agreeing polls (plus the stall detector's own
  poll-count thresholds).
- Incident lifecycle end-to-end: open → escalate → acknowledge →
  auto-resolve on recovery, persisted in JSONL and replayed across a
  service restart.
- Report generation (API + daily file) reflects live state and the
  incident record.
- The service executed no infrastructure action at any point: the
  only writes were its own incident log and report files.

## Honest limits

- Signals are RPC-observable only. No real Nitro sequencer exists in
  this environment, so there are no sequencer queue metrics,
  batch-poster wallet readings, or validator states to collect; the
  finality detector infers poster health from the `finalized` tag.
- Indexer-lag and explorer-health detectors were verified only in
  their unconfigured state (no indexer API or explorer was running);
  the indexer collector derives head from `/stats` ranges and was
  code-reviewed against `indexer/src/stats.js`, not live-tested.
- The chain-ID detector's mismatch path (endpoint serving a
  different chain) was not exercised live; it is implemented as a
  comparison against the configured/learned ID.
- Alerting is UI/API/report files only — no external notification
  channel is wired up.

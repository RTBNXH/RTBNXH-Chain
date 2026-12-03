# Phase 5 · Mission 3 — High Availability: Summary

**Date:** 2026-12-01 · **Rule applied:** nothing is claimed as HA
unless it was demonstrated in this task or already existed in the base
stack. Everything else is labeled DESIGN-ONLY.

## Tested vs design-only

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | RPC failover proxy (`infrastructure/ha/rpc-failover-proxy.js`) — health-checked routing across 2 EVM RPCs, per-method passthrough incl. `eth_sendRawTransaction`, anti-flap failback | **TESTED LOCALLY** | `infrastructure/ha/FAILOVER-TEST.md`: two Anvil nodes (31337), primary killed twice; client-visible failover ≤ 0.08 s (mid-request fallthrough, zero failed client requests), health-loop switch ≈ 0.10 s @ 500 ms probes; raw txs landed on both sides (0.005 ETH primary / 0.007 ETH secondary, balances exact); failback 1.5–1.9 s after 3 consecutive OK probes |
| 2 | HA design (`ha-design.md`) — replicas, sequencer recovery, validator split, parent RPC redundancy, RTO/RPO targets | **DESIGN-ONLY** (document) | Targets are explicitly *to be verified at host rehearsal* |
| 3 | Compose HA overlay (`ha/docker-compose.ha.yml`) — `nitro-rpc-2`, `rpc-lb` (HAProxy, `ha/haproxy.cfg`), `parent-rpc-proxy`, `backup-cron` (`ha/backup-cron.sh`), +2 volumes | **CONFIG-VALIDATED, NEVER RUN** | `docker compose config` on the merged stack (base + overlay, profiles `rpc-node`+`ha`) → VALID, 14 services. No container can execute in this VM (Phase 3 readiness finding), so no runtime claim is made |
| 4 | Backup automation design + restore drill (`ha/backup-restore.md`) | **DESIGN-ONLY**, with one real v1 proof point | The local chain's state-file restart (Phase 3 activation report, Step 4: PASS — state resumed, 21M supply/votes/inscription intact) proves the persist→restart→verify pattern. Postgres/Nitro-volume restores are unproven until the drill runs on a Docker host |
| 5 | Sequencer HA | **NOT CLAIMED** | Orbit's sequencer is single-writer. The design offers in-place restart + manual warm-standby promotion (RTO target ≤ 30 min) — a recovery procedure, not active-active HA, and the document says so |

**Tally: 1 component tested locally (the failover proxy, incl. its
measured failover/failback times), 1 v1 proof point inherited from
Phase 3 (state-file restart), 3 design-only artifacts (design doc,
compose overlay, backup/restore), 1 explicit non-claim (sequencer
active-active).**

## Measured headline numbers (from the tested proxy)

| Metric | Value |
|---|---|
| Failover, client-visible | ≤ 0.08 s (77 ms at 100 ms poll granularity) |
| Failover, health-loop switch | ≈ 0.10 s observed; ≤ probe interval (500 ms in test; 2 s in the overlay's production config → budget 2–4 s) |
| Failback after upstream restart | 1.5–1.9 s (3 consecutive OK probes + node startup) |

## Findings

1. **Pre-existing base-stack defect (blocks any host boot):**
   `infrastructure/docker-compose.yml` fails `docker compose config`
   standalone — the `redis` service nests `environment` inside
   `healthcheck`, which the Compose schema rejects. One-line fix
   (move the block to service level); the overlay was validated
   against a scratch copy with that fix. The base file itself was
   **not** edited here (another workstream's file) — it must be fixed
   before the stack can start anywhere.
2. **WS failover is connection-level only**, in both the proxy (out of
   scope by design — subscriptions are per-node state) and HAProxy
   (new connections only; clients must reconnect + re-subscribe).
   Documented in both places rather than implied away.
3. **Replica lag is not detected by either balancer** (TCP check /
   `eth_blockNumber` responsiveness both pass a lagging-but-live
   node). Mitigation is operational (ops-center lag alerts, manual
   drain) and is stated as such in the design.

## Files delivered

- `infrastructure/ha/ha-design.md`
- `infrastructure/ha/docker-compose.ha.yml` (+ `haproxy.cfg`, `backup-cron.sh`)
- `infrastructure/ha/rpc-failover-proxy.js` (zero-dependency, Node ≥ 18)
- `infrastructure/ha/FAILOVER-TEST.md`
- `infrastructure/ha/backup-restore.md`
- `docs/phase5/ha-summary.md` (this file)

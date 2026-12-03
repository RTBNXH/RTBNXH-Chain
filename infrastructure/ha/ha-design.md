# RTBNXH — High-Availability Design (Phase 5, Mission 3)

**Status key:** **[TESTED]** = demonstrated locally in this phase ·
**[DESIGN-ONLY]** = written and config-validated, runnable only on a
Docker host that does not exist yet · **[EXISTING]** = already in the
base stack (`infrastructure/docker-compose.yml`).

**The one-sentence truth:** HA in this design covers the **read path**
(RPC, WebSocket, explorer, indexer) and **parent-chain connectivity**.
It does **not** make the sequencer highly available in the
active-active sense, because an Arbitrum Orbit sequencer is a
single-writer role — §3 says exactly what sequencer HA means instead.
Nothing in this document claims decentralization: RTBNXH runs one
operator, one sequencer, one validator set of one, until the owner
decides otherwise.

---

## 1. Topology at a glance

```
                         ┌──────────────────────────────┐
   parent chain ────────►│ parent-rpc-proxy [TESTED sw] │ primary + fallback
   (ETH / Arb One)       │  (failover proxy, §5)        │ RPC providers
                         └──────────────┬───────────────┘
                                        │ PARENT_CHAIN_RPC_URL
        ┌───────────────────────────────▼───────────────────────────────┐
        │ SEQUENCER HOST (single writer — §3)                            │
        │ nitro-node: sequencer + batch poster + staker [EXISTING]       │
        │ feed output :9642 (localhost / private net only)               │
        └───────────────┬───────────────────────────────┬───────────────┘
                 feed   │                               │  feed
        ┌───────────────▼──────────────┐ ┌──────────────▼───────────────┐
        │ RPC REPLICA 1 [EXISTING      │ │ RPC REPLICA 2 [DESIGN-ONLY]  │
        │ profile: nitro-rpc]          │ │ nitro-rpc-2 (ha overlay)     │
        └───────────────┬──────────────┘ └──────────────┬───────────────┘
                        └───────────┬───────────────────┘
                              ┌─────▼─────┐   HAProxy [DESIGN-ONLY]
            public RPC/WS ───►│   rpc-lb  │   health-checked, anti-flap
                              └─────┬─────┘
        Blockscout / indexer read from a replica, never the sequencer
        (already the base stack's guidance; HA mode makes it structural)
```

## 2. Independent RPC nodes (read replicas) — [EXISTING] + [DESIGN-ONLY]

- Nitro full nodes follow the sequencer via its feed; each replica
  keeps its own chain-data volume and syncs independently. The base
  stack already defines replica 1 (`nitro-rpc`, profile `rpc-node`,
  volume `nitro-rpc-data`); the overlay adds replica 2 (`nitro-rpc-2`,
  volume `nitro-rpc2-data`) flag-for-flag identical. Replicas never
  talk to each other — either can be destroyed and rebuilt from the
  feed without the other noticing.
- Placement rule: replicas belong on a **different host** from the
  sequencer (the base compose header already prescribes this split;
  the overlay runs both profiles on one host only as a rehearsal
  topology — two containers on one host share the host's fate, which
  is redundancy against *process* failure, not *host* failure, and
  must not be sold as more).
- Replica lag: a replica that is alive but behind will answer RPCs
  with stale state. Neither HAProxy TCP checks nor the tested Node
  proxy's `eth_blockNumber` probe detect lag. Mitigation is
  operational: the ops center already watches head lag; the production
  rule is *alert at >10 blocks behind, page at >60*, and a lagging
  replica is drained manually at the balancer. Automating lag-based
  draining is future work, not claimed here.

## 3. Sequencer recovery — the honest section — [DESIGN-ONLY]

The Orbit sequencer is **one writer**. There is no supported
active-active sequencer pair in Nitro; two sequencers on one chain
would fork the transaction ordering. "Sequencer HA" therefore means:

1. **Fast restart in place.** `restart: unless-stopped` [EXISTING] +
   persistent volume: a crashed sequencer process restarts and resumes
   from its local state. Expected interruption: process restart +
   resync of any parent-chain progress — minutes, not seconds.
2. **Warm standby procedure.** A second host holds a synced copy of
   the sequencer's data volume (nightly snapshot restore, §6) and the
   same chain config, sequencer **stopped**. Promotion is a manual,
   runbook-driven act (stop old → confirm stopped → start standby):
   promoting while the old sequencer might still live risks two
   writers, so promotion is deliberately **not automated**.
   `runbooks/sequencer-outage.md` [EXISTING] is the entry point; the
   standby drill is part of the host rehearsal, untested until then.
3. **What users see during an outage:** the replicas keep serving
   reads of the last sequenced state; new transactions queue at
   clients (there is no public mempool to fall back to). Batch posting
   resumes from the sequencer's backlog after recovery — batches not
   yet posted when it died are delayed, not lost, provided the
   sequencer volume survives; if the volume is lost, unposted
   transactions are gone and must be resubmitted (the tx-monitor's
   documented behavior already states this).

**RTO target (sequencer): ≤ 30 min manual promotion; RPO: 0 for
parent-posted batches, up to the unposted backlog for sequencer-only
transactions.** These are targets for the rehearsal to verify, not
measurements.

## 4. Validator infrastructure — [EXISTING] role, [DESIGN-ONLY] split

- At launch the staker runs inside the sequencer process [EXISTING].
  The HA posture splits it onto its **own host** (same flag-selected
  binary, `--node.sequencer=false`, staker enabled): the validator
  must survive the sequencer host dying, or nothing watches the parent
  chain for bad assertions while the sequencer is down.
- A single validator is watchtower-grade: it can defend by staking on
  correct assertions, but one staker is an availability single point
  for *defense*, and this design says so. Adding independent stakers
  is an owner/governance decision, out of scope here.
- **RTO (validator): ≤ 1 h (restart on its own host); RPO: n/a**
  (assertions are reconstructible from parent-chain state).

## 5. Parent-chain RPC redundancy — software [TESTED], wiring [DESIGN-ONLY]

- Nitro takes exactly one parent RPC URL. Redundancy is therefore
  inserted *below* Nitro: the tested failover proxy
  (`rpc-failover-proxy.js`, evidence in `FAILOVER-TEST.md`) runs with
  `RPC_UPSTREAMS=<provider A>,<provider B>` and Nitro points at the
  proxy (`PARENT_CHAIN_RPC_URL=http://parent-rpc-proxy:8550` in HA
  mode). Two providers must be genuinely independent (different
  companies/infrastructure — two endpoints of one provider is one
  point of failure wearing a costume).
- Measured behavior of the proxy (Anvil upstreams, 500 ms probes):
  client-visible failover ≤ 0.08 s via mid-request fallthrough,
  health-loop switch ≈ 0.10 s, failback 1.5–1.9 s after 3 consecutive
  OK probes. Production probe interval in the overlay is 2 s, so
  budget **2–4 s detection** there.
- Beacon/blob endpoint (Ethereum-parent L2 mode only): the base stack
  takes one `PARENT_CHAIN_BEACON_URL`; provider redundancy for the
  beacon API is **not** covered by the proxy (it is a REST API, not
  JSON-RPC) and is an accepted gap for launch, recorded here rather
  than papered over. In the recommended L3 topology (Arbitrum One
  parent, ADR-001) there is no beacon dependency.

## 6. Persistence & backups — design in `backup-restore.md`

- Postgres (indexer, Blockscout) and Redis keep their base-stack
  named volumes [EXISTING]; Redis is cache, never the record of truth.
- The overlay's `backup-cron` sidecar [DESIGN-ONLY] automates what
  `runbooks/backup-procedure.md` [EXISTING] prescribes manually:
  daily `pg_dump` of both databases, replica-volume tar, 14-day
  retention, SHA-256 manifest — into a `backup-data` volume that the
  operator must sync **off-host** (same-host copies are not backups).
- The only restore evidence that exists today is the local chain's
  state-file restart (Phase 3 activation: state dumped on exit,
  chain resumed, supply/votes/inscriptions intact) — cited in
  `backup-restore.md` as the v1 proof point, with the Postgres
  restore drill still owed on the Docker host.

## 7. RTO / RPO targets (to be verified at host rehearsal)

| Component | Failure | Mechanism | RTO target | RPO |
|---|---|---|---|---|
| RPC replica | process/host | balancer fails over to the other replica [TESTED proxy / DESIGN-ONLY lb] | ≤ 5 s | 0 (reads) |
| RPC tier | both replicas | rebuild from feed | ≤ 1 h | 0 |
| Sequencer | process | in-place restart [EXISTING] | ≤ 10 min | unposted backlog at risk |
| Sequencer | host | manual warm-standby promotion [DESIGN-ONLY] | ≤ 30 min | unposted backlog lost |
| Validator | host | restart on separate host [DESIGN-ONLY] | ≤ 1 h | n/a |
| Parent RPC | provider | proxy failover [TESTED] | ≤ 4 s | 0 |
| Indexer DB | corruption | restore daily dump + resync [DESIGN-ONLY drill] | ≤ 4 h | ≤ 24 h of index |
| Blockscout DB | corruption | restore daily dump + reindex [DESIGN-ONLY drill] | ≤ 8 h | ≤ 24 h of index |

## 8. Mapping to the existing compose stack

| HA element | Base stack today | Change |
|---|---|---|
| Sequencer + poster + staker | `nitro-node` (all roles, one process) | none at launch; validator split is a flag/host change (§4) |
| Replica 1 | `nitro-rpc` (profile `rpc-node`, off by default) | enable the profile |
| Replica 2 | — | overlay adds `nitro-rpc-2` (profile `ha`) |
| Load balancer | — (ports published directly) | overlay adds `rpc-lb` (HAProxy, `ha/haproxy.cfg`); replicas unpublished in HA mode |
| Parent RPC redundancy | single `PARENT_CHAIN_RPC_URL` | overlay adds `parent-rpc-proxy`; `.env` points the parent URL at it; two new vars `PARENT_CHAIN_RPC_URL_PRIMARY/_FALLBACK` |
| Backups | manual runbook | overlay adds `backup-cron` + `backup-data` volume; off-host sync stays an operator duty |
| Volumes | 7 named volumes | + `nitro-rpc2-data`, `backup-data` |

**Pre-existing defect found while validating (not fixed here — base
file is another workstream's):** `infrastructure/docker-compose.yml`
fails `docker compose config` on its own: the `redis` service nests
an `environment` key inside `healthcheck`, which the Compose schema
rejects ("additional properties 'environment' not allowed"). The fix
is moving that block to service level (one-line move). The HA overlay
was validated against a scratch copy with exactly that fix applied —
see `docs/phase5/ha-summary.md`. The base file should get the same
fix before any host boot, or the stack will not start at all.

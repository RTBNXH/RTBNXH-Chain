# RTBNXH — Backup & Restore Design (HA)

Companion to `runbooks/backup-procedure.md` (the manual procedure,
which remains the fallback). This document covers the **automation**
added by the HA overlay and the **restore drill** that must pass on
the Docker host before any backup is called proven.

## What gets backed up, how, and how long it is kept

| Item | Method | Frequency | Retention | Automated by |
|---|---|---|---|---|
| `.env` + `config/nitro/chain-info.json` + operator keys | Encrypted copy to owner-controlled storage, on change | On change | All versions | **Manual — never the sidecar.** Keys do not ride along with database dumps (see runbook: dumps get copied to more places than keys should go) |
| Indexer DB | `pg_dump` → gzip | Daily 03:15 UTC | 14 days | `backup-cron` sidecar (`backup-cron.sh`) |
| Blockscout DB | `pg_dump` → gzip | Daily 03:15 UTC | 14 days | `backup-cron` sidecar |
| RPC replica chain data (`nitro-rpc2-data`) | tar of the volume (read-only mount) | Daily 03:15 UTC | 14 days | `backup-cron` sidecar — best-effort: a replica re-derives everything from the sequencer feed, so a torn tar costs a resync, never data |
| Sequencer chain data (`nitro-chain-data`) | Host filesystem/volume snapshot, sequencer stopped or fs-snapshotted | Weekly | 4 weeks | **Manual / host tooling** — deliberately not the sidecar: this volume holds not-yet-posted batches, the one dataset that exists nowhere else, and it gets the careful procedure in `runbooks/backup-procedure.md` |
| Redis | Not backed up | — | — | Cache with AOF on its volume; loss = cold cache |
| Prometheus / Grafana | Not backed up / provisioned from repo | — | — | Dashboards live in `config/grafana/` |

Every run writes `SHA256SUMS` over the backup set. Two consecutive
missed daily runs = incident (per the existing runbook's escalation
rule — the restore procedures below assume a ≤ 24 h-old dump exists).

## Off-host rule

The sidecar writes to the `backup-data` volume **on the same host**.
That is a staging area, not a backup. The operator's standing job is
syncing `/backups` off-host (rclone/rsync to owner-controlled storage)
and verifying checksums after sync. Retention pruning in the sidecar
must never run against a broken off-host sync — if the sync is down,
fix the sync before letting pruning delete the only good copies (same
rule as the manual runbook).

## Restore drill (must be rehearsed on the Docker host)

Run monthly, and once before any production-readiness claim:

1. **Indexer DB.** Spin up a throwaway Postgres, restore the latest
   `indexer-db-*.sql.gz` (`gunzip -c … | psql`), point a scratch
   indexer instance at it, and confirm: (a) it reads the dump without
   error, (b) its reported head is within the dump's age of the live
   chain head, (c) it resyncs the gap from a replica RPC and reaches
   head. Record dump age vs. catch-up time — that pair *is* the
   indexer RTO/RPO measurement.
2. **Blockscout DB.** Same shape: restore into a throwaway instance,
   start Blockscout against it + a replica RPC, confirm the explorer
   serves historical blocks and resumes indexing.
3. **Replica volume.** Restore `nitro-rpc-data-*.tar.gz` into a fresh
   volume, start a replica against it, confirm it opens the database
   and reaches head via the feed. If Pebble refuses a torn live tar
   (possible — see the script's comment), the drill result is
   "resync from genesis/feed instead", which is an accepted outcome
   for a replica and must be recorded as such, not retried until it
   looks better.
4. **Sequencer state (the one that matters).** On the rehearsal host
   only: restore the latest sequencer snapshot to the standby host,
   start the sequencer there with the primary **confirmed stopped**,
   and confirm it resumes sequencing and the batch poster picks up
   the backlog. This drill is the warm-standby promotion rehearsal
   from `ha-design.md` §3 — it is manual on purpose.
5. Record every drill (date, dump used, restore duration, result) in
   the ops log. A drill that has never run is a hope, not a recovery
   plan.

## Evidence that exists today (v1 proof point)

The only restore actually demonstrated so far is the **local chain's
state-file restart** (Phase 3, `chain/local-activation/
ACTIVATION-REPORT.md`, Step 4 — verdict PASS): the local node was
stopped at block 141 with its state file dumped on exit, relaunched
against the same `--state` file, and resumed with the token's
21,000,000 supply, vault balances, governance votes, and the
inscription transaction all intact. That proves the *pattern* —
persist state, restart, verify invariants — on the development chain.
It does **not** prove the Postgres or Nitro-volume restores above;
those remain **[DESIGN-ONLY]** until the drill runs on a Docker host,
and this document will be updated with the drill record when it does.

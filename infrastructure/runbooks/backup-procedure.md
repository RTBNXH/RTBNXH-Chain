# Runbook: Backup procedure

**Scope:** everything in the RTBNXH compose stack worth backing up, in
priority order. Backups live OUTSIDE the Docker host (object storage or a
second machine) — a backup on the same disk as the chain is not a backup.

## What matters, in order

1. **Operator keys & config (irreplaceable, tiny).** The host `.env`,
   `config/nitro/chain-info.json`, and this repository. The batch-poster
   and validator private keys exist only where the operator put them —
   if they exist only in `.env` on one host, that host is a single point
   of total failure. Keys belong in a secret manager / offline backup
   under the owner's control; the `.env` copy is a runtime injection, not
   the record.
2. **Indexer DB** (`indexer-db`) — re-derivable from chain data, but a
   recent dump turns a rebuild into a restore + catch-up.
3. **Blockscout DB** (`blockscout-db`) — same logic; reindexing a grown
   chain from scratch is the slow path.
4. **Nitro chain data** (`nitro-chain-data`) — re-derivable from the
   parent chain + feed, EXCEPT the sequencer's not-yet-posted backlog.
   Volume snapshots are a convenience for the RPC node and a safety net
   for the sequencer; they are not a substitute for items 1–3.
5. **Grafana** (`grafana-data`) — dashboards are provisioned from
   `config/grafana/` in this repo, so the volume holds only users/prefs.
   Lowest priority.

## Schedule

| Item | Method | Frequency | Retention |
|---|---|---|---|
| `.env` + chain-info.json | Encrypted copy to owner-controlled storage | On every change | All versions |
| indexer-db | `pg_dump` (below) | Daily | 14 days |
| blockscout-db | `pg_dump` (below) | Daily | 14 days |
| nitro volumes | Filesystem/volume snapshot | Weekly | 4 weeks |
| Prometheus data | Not backed up (metrics are expendable) | — | — |

## Commands

Logical database dumps (run on the host, from `infrastructure/`):

```bash
mkdir -p /backups/rtbnxh
docker compose exec -T indexer-db \
  pg_dump -U rtbnxh_indexer rtbnxh_indexer | gzip > /backups/rtbnxh/indexer-db-$(date +%Y%m%d-%H%M).sql.gz
docker compose exec -T blockscout-db \
  pg_dump -U blockscout blockscout | gzip > /backups/rtbnxh/blockscout-db-$(date +%Y%m%d-%H%M).sql.gz
```

(User/db names from `.env` if changed from defaults.)

Volume snapshot (node stopped or filesystem snapshot at host level —
a tar of a live Pebble DB is a last resort, prefer host snapshots):

```bash
docker compose stop nitro-node
docker run --rm -v rtbnxh-nitro-chain-data:/data -v /backups/rtbnxh:/backups alpine \
  tar czf /backups/rtbnxh/nitro-chain-data-$(date +%Y%m%d-%H%M).tar.gz -C /data .
docker compose start nitro-node
```

Then copy `/backups/rtbnxh/` off-host (rclone/rsync to the owner's
storage) and verify the copy's checksums:

```bash
sha256sum /backups/rtbnxh/* > /backups/rtbnxh/SHA256SUMS
```

## Verify backups (monthly, mandatory)

An untested backup is a hope, not a backup. Monthly: restore the latest
indexer-db dump into a throwaway container and confirm the indexer can
read it (procedure in `restore-database.md`), and confirm one volume
tarball lists cleanly (`tar tzf`). Record the test date in the ops log.

## Stop / escalate

- Two consecutive missed daily dumps = incident: the restore runbooks
  assume a ≤24 h-old dump exists; escalate to the owner rather than
  letting the gap grow silently.
- Backup target full / off-host copy failing: stop the schedule from
  deleting old backups until the copy path is fixed — retention pruning
  against a broken target deletes the only good copies.
- Never place private keys in the same backup set as database dumps
  unless the whole set is encrypted; dumps get copied to more places
  than keys should ever go.

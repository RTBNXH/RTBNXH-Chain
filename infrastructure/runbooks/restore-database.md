# Runbook: Restore a database

**Scope:** `indexer-db` (RTBNXH inscription indexer) and `blockscout-db`
(explorer). Both are PostgreSQL 16 in named volumes. Backups are produced
by `backup-procedure.md`; this runbook consumes them.

## Which restore path

- **Indexer DB:** the indexer derives everything from chain data, so a
  restore is a convenience, not a rescue. If the backup is older than the
  incident, restoring + letting the indexer catch up is fastest; if the DB
  is corrupt, dropping it and running `resync-indexer.md` from scratch is
  equally valid and sometimes simpler. Choose based on chain length.
- **Blockscout DB:** same logic — Blockscout can reindex from the archive
  node. A restore is worthwhile only if the backup is recent; a full
  reindex of a young chain is cheap, of a grown chain is not.

## Procedure (logical restore from a pg_dump file)

1. Stop the writers so nothing writes during the restore:
   ```bash
   # indexer-db case:
   docker compose stop blockscout        # for blockscout-db, stop its app
   # (stop the indexer service itself if it is running from ../indexer)
   ```
2. Drop and recreate the database, then load the dump:
   ```bash
   # indexer-db example — swap names for blockscout-db / blockscout:
   docker compose exec indexer-db psql -U rtbnxh_indexer -d postgres \
     -c "DROP DATABASE rtbnxh_indexer;" -c "CREATE DATABASE rtbnxh_indexer OWNER rtbnxh_indexer;"
   gunzip -c /backups/indexer-db-YYYYMMDD-HHMM.sql.gz | \
     docker compose exec -T indexer-db psql -U rtbnxh_indexer -d rtbnxh_indexer
   ```
   (User/db names come from `.env`: `INDEXER_DB_*` / `BLOCKSCOUT_DB_*`.)
3. Restart the writers and verify:
   ```bash
   docker compose up -d
   docker compose exec indexer-db pg_isready
   ```
   Indexer: its reported indexed head should climb toward the node head.
   Blockscout: `/api/v2/stats` responds and the latest block advances.

## Procedure (volume-level restore)

If the whole volume is gone (host loss), recreate the stack on the new
host, stop the DB service, unpack the volume tarball from
`backup-procedure.md` into the fresh volume, then start the stack:

```bash
docker compose up -d indexer-db
docker compose stop indexer-db
docker run --rm -v rtbnxh-indexer-db-data:/data -v /backups:/backups alpine \
  sh -c "cd /data && tar xzf /backups/indexer-db-volume-YYYYMMDD-HHMM.tar.gz"
docker compose up -d
```

## Stop / escalate

- A dump that errors partway: do **not** start the writers against a
  half-restored DB. Drop, recreate, and load again from the top; SQL dumps
  are not resumable.
- Version mismatch (dump from a different Postgres major): stop — restore
  into a matching-major container first, then `pg_upgrade`/dump-reload.
  Both databases here are pinned to Postgres 16; keep them there.
- If neither the dump nor a volume backup exists: the chain itself is the
  backup. Follow `resync-indexer.md` (indexer) or let Blockscout reindex
  from block 0 against the archive node, and file the missing-backup gap
  as an incident — backups are part of `backup-procedure.md`'s schedule,
  and a restore with no backup means the schedule failed earlier.

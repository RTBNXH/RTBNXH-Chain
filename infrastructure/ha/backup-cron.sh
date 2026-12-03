#!/bin/sh
# RTBNXH — backup sidecar script (HA overlay, DESIGN-ONLY for the
# Docker host). Runs inside the backup-cron service: takes logical
# dumps of both Postgres databases and a tarball of the RPC replica's
# chain-data volume, prunes to retention, and writes a checksum file.
# The sequencer's own volume is NOT tarred from here — it holds
# not-yet-posted batches and its backup follows runbooks/
# backup-procedure.md (host snapshot, sequencer stopped or fs-level).
#
# Env (from .env via compose): INDEXER_DB_USER/PASSWORD/NAME,
# BLOCKSCOUT_DB_USER/PASSWORD/NAME, BACKUP_RETENTION_DAYS (default 14),
# BACKUP_DIR (default /backups).
set -eu
BACKUP_DIR="${BACKUP_DIR:-/backups}"
RETENTION="${BACKUP_RETENTION_DAYS:-14}"
TS="$(date +%Y%m%d-%H%M)"
mkdir -p "$BACKUP_DIR"

export PGPASSWORD="${INDEXER_DB_PASSWORD:?INDEXER_DB_PASSWORD not set}"
pg_dump -h indexer-db -U "${INDEXER_DB_USER:-rtbnxh_indexer}" "${INDEXER_DB_NAME:-rtbnxh_indexer}" \
  | gzip > "$BACKUP_DIR/indexer-db-$TS.sql.gz"

export PGPASSWORD="${BLOCKSCOUT_DB_PASSWORD:?BLOCKSCOUT_DB_PASSWORD not set}"
pg_dump -h blockscout-db -U "${BLOCKSCOUT_DB_USER:-blockscout}" "${BLOCKSCOUT_DB_NAME:-blockscout}" \
  | gzip > "$BACKUP_DIR/blockscout-db-$TS.sql.gz"

# RPC replica chain data: safe to tar live as a convenience copy — a
# replica re-derives everything from the sequencer feed, so a torn
# tarball costs a resync, never data. (Pebble may refuse to open a
# torn copy; the restore drill treats replica tars as best-effort.)
if [ -d /nitro-rpc-data ]; then
  tar czf "$BACKUP_DIR/nitro-rpc-data-$TS.tar.gz" -C /nitro-rpc-data . || \
    echo "WARN: replica volume tar failed (non-fatal; replica resyncs from feed)"
fi

find "$BACKUP_DIR" -type f -mtime +"$RETENTION" -delete
cd "$BACKUP_DIR" && sha256sum ./* > SHA256SUMS.new && mv SHA256SUMS.new SHA256SUMS
echo "[$(date -Is)] backup run complete: $(ls -1 "$BACKUP_DIR" | tr '\n' ' ')"

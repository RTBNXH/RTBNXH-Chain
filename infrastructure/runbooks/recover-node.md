# Runbook: Recover a Nitro node

**Symptoms:** `nitro-node` (or `nitro-rpc`) down, crash-looping, stuck at a
block, or reporting database/state errors after an unclean shutdown (host
power loss, disk full, killed mid-write).

## How Nitro recovery actually works

- The node's chain data lives in the `nitro-chain-data` volume
  (`/home/user/.arbitrum` in the container). State is derived from two
  sources: the **parent chain** (via `PARENT_CHAIN_RPC_URL` + beacon API)
  and the **sequencer feed**. On a normal restart the node replays what it
  needs and catches up by itself — most "stuck" cases are just a long
  catch-up or a dead parent-chain endpoint, not corruption.
- A node that falls far behind re-syncs from the feed/parent; there is no
  separate "fast sync" step for the operator to trigger.

## Checks, in order

1. **Disk first.** A full disk is the most common cause of node DB damage:
   ```bash
   df -h
   docker system df
   ```
   If the volume's filesystem is at 100%, free space (old backups, images)
   before anything else. See the disk-growth budget in
   `../config/blockscout-env-notes.md`.
2. **Parent endpoint alive?**
   ```bash
   docker compose logs --tail=200 nitro-node | grep -i -E "parent|l1|beacon|error"
   ```
   If the parent RPC/beacon endpoint is down or rate-limiting, the node
   cannot progress — fix the endpoint (or fail over to a backup provider
   URL in `.env`, then `docker compose up -d nitro-node`). No local repair
   helps while the parent is unreachable.
3. **Clean restart once:**
   ```bash
   docker compose restart nitro-node
   docker compose logs -f --tail=100 nitro-node
   ```
   Watch for the head block advancing in Grafana.

## If the database is actually corrupt

Log shows explicit DB corruption / "checksum" / failed-to-open errors and
the node will not start after step 3:

1. Stop the node. **Back up the volume before deleting anything**
   (see `backup-procedure.md`, volume snapshot commands).
2. Remove the node's chain data so it rebuilds from the parent chain and
   feed:
   ```bash
   docker compose stop nitro-node
   docker compose rm -f nitro-node
   docker volume rm rtbnxh-nitro-chain-data
   docker compose up -d nitro-node
   ```
3. Expect a long re-sync. For the **sequencer** node this is a chain
   outage until it catches up and resumes sequencing — escalate to the
   owner immediately; do not let a sequencer re-sync run unannounced.
   For `nitro-rpc`, the same steps apply to `rtbnxh-nitro-rpc-data`, and
   Blockscout/indexer lag is the only impact.

## Stop / escalate

- **Never** delete the volume before a backup attempt if the node is the
  sequencer and holds the only copy of recent state — parent-chain data
  makes the chain recoverable, but an un-posted sequencer backlog is not
  on the parent yet.
- If a fresh re-sync also fails, the problem is upstream (parent endpoint,
  chain-info mismatch, wrong `RTBNXH_CHAIN_ID`): stop, preserve logs
  (`docker compose logs nitro-node > /tmp/nitro-failure.log`), escalate
  with the log attached.
- If corruption followed a disk-full event on the sequencer host, treat
  the host as suspect: plan migration to a new disk/host before returning
  it to full duty.

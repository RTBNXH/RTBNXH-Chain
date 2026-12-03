# Runbook: Resync the inscription indexer

**Scope:** the RTBNXH inscription indexer (service in `../indexer`,
database `indexer-db` in this stack) needs to rebuild or catch up:
after a DB restore, a long outage, a protocol-rule fix, or suspected
index drift.

## How the indexer works (why resync is safe)

Inscription state is **derived deterministically from transaction
calldata** by the published RTBNXH protocol rules (spec:
`../../spec/RTBNXH-INSCRIPTION-PROTOCOL-v1.md`). The database is a cache
of that derivation, never the source of truth — the chain is. A resync is
therefore always legitimate: drop the derived state, replay blocks, get
the same answer. This is also what makes the indexer independently
verifiable by third parties.

Keep source-chain records distinct: Robinhood Chain reference data (used
to validate the protocol against the existing RTBNXH inscriptions) lives
in its own dataset/schema and is never merged into RTBNXH's tables.

## Catch-up resync (DB intact, indexer behind)

1. Confirm the node it reads from is at head:
   ```bash
   curl -s -X POST http://localhost:8545 -H 'content-type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}'
   ```
   The indexer must read from an **archive** node; a node still syncing
   itself will feed it gaps.
2. Restart the indexer (from `../indexer`) and watch its indexed-head
   metric/log climb to the node head. No DB action needed — it resumes
   from its stored cursor.

## Full resync (rebuild from block 0 / from a checkpoint)

1. Stop the indexer.
2. Back up the current DB first (`backup-procedure.md`) — even a suspect
   index is evidence if the new build disagrees with it.
3. Clear the derived tables / reset the cursor per the indexer's own
   reset command (see `../indexer` README), or drop and recreate the
   database (`restore-database.md`, minus the dump load).
4. Start the indexer and let it replay. On a young chain this is minutes;
   budget time linearly with chain length and watch disk — the index
   regrows to full size.
5. **Reconcile before declaring done:**
   - Indexer head == node head.
   - Inscription count and a spot-check of ownership records match an
     independent source: Blockscout transaction data for sampled
     inscriptions, or a second indexer run.
   - For the reference dataset: the known RTBNXH inscriptions on
     Robinhood Chain must reconstruct to their known ownership history.

## Stop / escalate

- Reconciliation mismatch after a clean replay means a **protocol-rule
  bug**, not data corruption — stop, preserve both datasets, and escalate
  with the mismatching inscription IDs. Do not "fix" the DB by hand;
  hand-edited ownership records destroy the indexer's verifiability.
- If replay stalls at a specific block, capture the block number and the
  indexer log around it before restarting anything; a deterministic stall
  will recur at the same block and is a bug report, not an outage.

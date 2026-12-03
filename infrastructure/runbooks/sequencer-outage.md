# Runbook: Sequencer outage

**Symptoms:** `eth_blockNumber` stops advancing; new transactions are not
confirmed; the live-transactions feed goes quiet. On this topology the
sequencer is a **single point of failure by design** (one operator, FCFS
ordering — the same model Robinhood Chain runs). An outage is a chain
halt until the sequencer is back; there is no failover to trigger at
launch size.

## What users experience (be precise in status messages)

- There is **no public mempool** on a sequencer chain. Submitted
  transactions sit in the sequencer's bounded, private, in-memory queue
  (default 1024 entries, ~12 s per-transaction deadline). During an
  outage, queued transactions **expire and are dropped** — wallets will
  show them as failed/dropped, and users must resubmit after recovery.
  Do not tell users their transactions are "pending in the mempool";
  they are not.
- Already-sequenced blocks are safe: anything in a produced block is in
  the node database and, once batch-posted, on the parent chain.

## Checks, in order

1. **Is the process alive?**
   ```bash
   docker compose ps nitro-node
   docker compose logs --tail=300 nitro-node
   ```
   Crash loop / OOM / panic → note the error, then step 3.
2. **Host health:** disk full and memory exhaustion kill sequencers.
   ```bash
   df -h; free -h; docker stats --no-stream
   ```
   Disk at 100% → free space first (see `recover-node.md`); a node that
   crashed on a full disk may need that runbook, not just a restart.
3. **Parent chain reachable?** A sequencer that cannot reach its parent
   endpoint will stall:
   ```bash
   docker compose logs --tail=300 nitro-node | grep -i -E "parent|beacon|dial|timeout"
   ```
4. **Restart once:**
   ```bash
   docker compose restart nitro-node
   docker compose logs -f --tail=100 nitro-node
   ```
   On startup the node re-derives state from the parent, then resumes
   sequencing. Verify: two `eth_blockNumber` calls 10 s apart differ, and
   a test transaction confirms.

## After recovery

- Announce that transactions submitted during the outage window were
  dropped by design (queue deadline) and must be resubmitted.
- Check the batch poster next (`batch-poster-failure.md`): it has a
  backlog to drain, and its wallet spent nothing during the outage.
- File the outage duration and root cause in the ops log — sequencer
  uptime is the chain's headline reliability number.

## Stop / escalate

- Node will not resume sequencing after one clean restart + parent/disk
  checks: stop restarting. Preserve logs and follow `recover-node.md`;
  if that points at DB corruption on the sequencer, escalate to the
  owner **before** any volume deletion — the sequencer's un-posted
  backlog exists only in that database.
- Outages recurring more than once in a week: escalate as an architecture
  item (host quality, HA sequencer pair, or RaaS evaluation) — repeated
  restarts are not an operations strategy.

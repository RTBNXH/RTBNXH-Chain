# Runbook: Batch poster failure

**Symptoms:** L2 blocks keep being produced, but batches stop landing on
the parent chain — parent-chain finality stalls, withdrawals cannot
progress, and (if it goes on long enough) the sequencer's un-posted
backlog grows. Users see a "live" chain whose parent-chain footprint is
frozen.

## How batch posting actually works

The batch poster is a role inside the Nitro node
(`--node.batch-poster.enable=true` in the compose command). It assembles
sequenced transactions into batches and posts them to the rollup's
SequencerInbox contract on the **parent chain**, paying parent-chain gas
from the **batch poster wallet** (`BATCH_POSTER_PRIVATE_KEY`). Failure
modes are therefore mostly parent-side: empty wallet, dead parent RPC,
parent congestion/fee spikes, or a rejected batch.

## Checks, in order

1. **Wallet balance (the usual suspect).** Get the batch poster address
   from the deployment records and check its parent-chain balance on the
   parent's explorer/RPC. An empty wallet is a hard stop: batches cannot
   post, full stop.
   - **Refunding requires OWNER APPROVAL** (amounts and source wallet are
     the owner's call — see `.env.example`). Escalate with the current
     balance and the burn rate (gas per batch × batches per hour from the
     parent explorer) so the owner can size the top-up.
2. **Parent endpoint healthy?**
   ```bash
   docker compose logs --tail=300 nitro-node | grep -i -E "batch|poster|sequencer inbox"
   ```
   RPC errors/timeouts against `PARENT_CHAIN_RPC_URL` → fail over to a
   backup parent endpoint in `.env` and `docker compose up -d nitro-node`.
3. **Fee market:** if the parent chain is congested, the poster may be
   under-pricing. Nitro retries and re-prices on its own; only intervene
   if logs show persistent "replacement transaction underpriced" /
   stuck-nonce errors for >1 hour.
4. **Node-side stall:** confirm the sequencer is still producing blocks
   (`eth_blockNumber` advancing). If blocks also stopped, this is not a
   batch-poster problem — go to `sequencer-outage.md`.

## Recovery

Once the cause is fixed (wallet funded / endpoint restored), the poster
resumes and works through the backlog automatically — batches post in
order; watch the parent explorer for the SequencerInbox transactions and
the backlog draining. No manual batch surgery exists or should be
attempted.

## Stop / escalate

- **Never** rotate the batch poster key or edit poster config mid-incident
  to "try something" — a second poster identity against the same inbox
  creates nonce conflicts that are worse than the original stall.
- Backlog older than the parent chain's challenge-window assumptions is a
  chain-integrity event: escalate to the owner immediately with the age
  of the oldest un-posted batch.
- Repeated wallet drains faster than the modelled burn rate: escalate —
  either traffic grew (good problem, re-budget) or something is posting
  abnormally (bad problem, investigate before refunding again).

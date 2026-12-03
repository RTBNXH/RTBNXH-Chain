# RTBNXH — Transaction Monitoring Service

Section E deliverable. A small, dependency-free Node service that
watches an EVM chain's block stream and reports transaction status
**honestly** for a sequencer-based chain.

## The honesty model (read first)

RTBNXH runs on Arbitrum Orbit / Nitro: a single sequencer orders
transactions. **There is no public Ethereum-style mempool.** Anything
claiming to show you "pending transactions" network-wide on such a
chain is showing you a private queue or inventing data. This monitor
distinguishes exactly four states:

| Status | Meaning |
|---|---|
| `submitted` | Relayed through **this service's** `/api/relay` and not yet in a block. Only relayed transactions can ever be in this state. |
| `sequenced` | Observed in a block produced by the chain. |
| `confirmed` | Buried at least `CONFIRM_DEPTH` blocks deep (default 12, configurable). |
| `finalized` | If the RPC answers the `finalized` block tag, that block height is used and `/api/status` says `finalizedSource: "rpc"`. Otherwise the finalized head is **estimated** as `head − FINALITY_LAG_BLOCKS` and every affected record carries `finalizedIsEstimate: true` (the UI renders "FINALIZED est."). True finality on an Orbit chain depends on the batch being posted to and finalized on the parent chain; an L2 RPC alone cannot prove it, so the monitor never claims otherwise. |

Fees are shown only after a receipt exists (fee = gasUsed ×
effectiveGasPrice). A transaction without a receipt shows no fee —
never a guessed one.

## Files

- `server.js` — the whole service (Node ≥ 18, built-in modules only).
- `index.html` — the UI, served at `/`. Also usable standalone:
  open it and add `?api=http://host:port` to point at a monitor.
- `VERIFICATION.md` — the recorded verification runs (2026-12-01).

## Run

```sh
node server.js            # defaults: local RTBNXH devnet on :8545, UI on :8787
```

Open `http://127.0.0.1:8787/`.

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `RPC_URL` | `http://127.0.0.1:8545` | Chain JSON-RPC endpoint to watch |
| `CHAIN_LABEL` | `RTBNXH local devnet` | Display label |
| `HOST` | `127.0.0.1` | Bind address. Localhost by default (F-04 fix): `POST /api/relay` is unauthenticated, so set `0.0.0.0` only behind access control |
| `PORT` | `8787` | HTTP port for API + UI |
| `CONFIRM_DEPTH` | `12` | Blocks deep before a tx counts as `confirmed` |
| `FINALITY_LAG_BLOCKS` | `25` | Estimate-mode finality lag (only when the RPC has no `finalized` tag) |
| `POLL_MS` | `1000` | Block-stream poll interval |
| `MAX_TXS` | `200` | Rolling window of tracked transactions |

## API

- `GET /api/status` — chain label, RPC URL, chain ID, processed head,
  RPC head, lag in blocks, finalized block + its source
  (`rpc` | `estimate`), confirm depth, tracked/pending counts, last
  RPC error if any.
- `GET /api/txs?limit=50` — pending relayed transactions first, then
  the rolling window of sequenced transactions: hash, from, to, value
  (wei + ETH), gas price, effective gas price, fee (wei + ETH, once a
  receipt exists), block number/timestamp, status, confirmations,
  success (from receipt status), and whether it arrived via relay.
- `POST /api/relay` — body `{ "rawTx": "0x…" }` (a transaction signed
  elsewhere; this service never sees a private key). Submits via
  `eth_sendRawTransaction` and tracks the returned hash through
  submitted → sequenced → confirmed → finalized.

Behavior notes: on startup the monitor begins at the current head —
it does not backfill history; the window fills from that point. It
catches up at most 50 blocks per poll tick.

## Pointing it at other chains

Nothing in the code is devnet-specific:

- **Robinhood Chain (4663), read-only sequenced feed:**
  `RPC_URL=https://rpc.mainnet.chain.robinhood.com CHAIN_LABEL="Robinhood Chain 4663 (reference)" node server.js`
  The gallery of sequenced transactions works unchanged. `/api/relay`
  would forward signed transactions to that RPC as well — only relay
  transactions you intend to send on that chain; run a separate
  instance if you want a strictly read-only deployment.
- **The future RTBNXH RPC:** set `RPC_URL` (and `CHAIN_LABEL`) to the
  RTBNXH endpoint when it exists. No code change.

## Branding

RTBNXH red / black / white, per the ecosystem identity. The network's
name is **RTBNXH** — the word "Chain" is never appended to it — in all
UI text, docs, and config labels.

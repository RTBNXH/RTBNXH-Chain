# RTBNXH — Transaction Monitor: Verification Record

Date: 2026-12-01. Environment: local RTBNXH devnet (Hardhat stand-in,
chain ID 31337, `http://127.0.0.1:8545`) — see `../../chain/devnet/`.
All accounts are Hardhat's publicly known DEV-ONLY deterministic
accounts. Nothing here touches a live network or real funds.

Two runs were executed against the real monitor code (`server.js`).

---

## Run 1 — relay + sequenced feed, RPC-reported finality

Monitor config: `RPC_URL=http://127.0.0.1:8545`,
`CHAIN_LABEL="RTBNXH local devnet"`, `CONFIRM_DEPTH=3`,
`FINALITY_LAG_BLOCKS=4`, `PORT=8787`.

- `/api/status` before: chainId **31337**, head block **0**, lag 0,
  `finalizedSource: "rpc"` (Hardhat answers the `finalized` tag).
- **Relay tx1** — signed locally with ethers (Hardhat account #0 key),
  0.01 ETH to account #1. POST `/api/relay` returned
  hash `0x1ff2cc8bc16f0cca1e4bdd1f8101372ad7d001ab020434c373a75b08bd55fd3e`,
  status `submitted`. The returned hash equals the locally computed
  transaction hash (asserted in the driver). Tight polling of
  `/api/txs` observed `submitted` five times before inclusion.
  Final monitor record: block **1**, 9 confirmations, success `true`,
  fee `0.000039375` ETH (21,000 gas × 1.875 gwei) — matches the chain
  receipt (block 1, status 1, gasUsed 21000) fetched independently.
- **Relay tx2** — 0.02 ETH, same flow. Hash
  `0xba3ebbd44c00f0bc68a4b2b29e240d2d5c10523dbc5face93f5560772b65e3d9`,
  block **2**, 8 confirmations, fee `0.000037081340625` ETH,
  receipt cross-checked (block 2, status 1, gasUsed 21000).
- **Direct (non-relayed) tx** — sent via the node's unlocked account #2
  with `eth_sendTransaction`, hash
  `0xd2551fe4bc22415d5b2059cf81ba2eaed653ec4b12bc4bbf3412130f2d507673`.
  The monitor picked it up from the block stream alone, listing it with
  `relayed: false`, block **3**, value 0.005 ETH, correct fee — proving
  the sequenced feed does not depend on the relay.
- After 6 filler transactions: head block **9**, lag 0, 9 tracked txs,
  0 pending relayed.

Observation (honest): on this devnet the RPC's `finalized` tag equals
the head block (Hardhat treats every mined block as finalized), so
relayed txs moved `submitted → finalized` without a visible dwell in
`sequenced`/`confirmed`. That is the RPC's semantics, reported as-is.
Run 2 exercises those stages.

Note: the first devnet process was reaped by the sandbox between runs
and restarted fresh (chain state reset to block 0). Run 1's hashes and
block numbers above are from the original instance and were captured
in full before the restart; they are not reproducible on the new
instance, which is expected for an ephemeral devnet.

## Run 2 — full lifecycle incl. FINALIZED-as-estimate

A test-only RPC shim (forwards everything, rejects only the
`finalized` block tag) simulated an RPC without finalized-tag support,
forcing the monitor's estimate path. Monitor config:
`RPC_URL=http://127.0.0.1:8546` (shim → devnet), `CONFIRM_DEPTH=3`,
`FINALITY_LAG_BLOCKS=4`, `PORT=8788`. `/api/status` confirmed
`finalizedSource: "estimate"`.

- **Relay tx3** — 0.03 ETH, hash
  `0x4317c963a71b30ca68fd7bae08a726673f2a70c89a42694572cf8412ff099c16`.
- Observed transitions in `/api/txs`, in order:
  1. `submitted` — block null, 0 confirmations
  2. `sequenced` — block **1**, 1 confirmation
  3. `confirmed` — block 1, 3 confirmations (= CONFIRM_DEPTH)
  4. `finalized` — block 1, 5 confirmations, `finalizedIsEstimate: true`
     (finalized estimate = head 5 − lag 4 = block 1)
- Final record: success `true`, fee `0.000039375` ETH, `relayed: true`.

## UI check

`GET /` on the monitor serves `index.html` (title
"RTBNXH — Transaction Monitor") containing the no-public-mempool
explainer; the page polls `/api/status` and `/api/txs` every 2 s.

## What was NOT proven

- Behavior against a real Arbitrum Nitro sequencer feed (no Nitro node
  is available in this environment — see `../../chain/README.md`).
  Against Robinhood Chain (4663) the monitor is read-only by design;
  its sequenced feed should work unchanged, but that specific pairing
  was not run here.
- True L1-posted finality: no parent chain exists for the local
  devnet, so FINALIZED was proven only as (a) the RPC-reported tag on
  Hardhat and (b) the labeled estimate fallback.
- Reverted-transaction display (receipt status 0 → REVERTED chip) is
  implemented but was not exercised in these runs.
- All processes (devnet, both monitor instances, shim) were stopped
  after verification.

---

## Addendum — 2026-12-01, F-04 security fix retest

Fix (finding F-04 in `../../docs/security-scans-phase4.md`): the server
previously bound all interfaces while its startup log claimed
127.0.0.1. `server.js` now binds `HOST` (env, default `127.0.0.1`,
`server.js:49,349`) and the log line prints the actual bind
(`server.js:350`). README documents the variable and the rule: set
`0.0.0.0` only behind access control, because `POST /api/relay` is
unauthenticated.

Retest (same day, after the fix): Anvil (chain ID 31337) on
127.0.0.1:8555, monitor started with `RPC_URL=http://127.0.0.1:8555
PORT=8799`, no `HOST` set.

- Startup log: `RTBNXH tx-monitor listening on http://127.0.0.1:8799` —
  matches the real bind.
- `GET http://127.0.0.1:8799/api/status` → 200, `chainId: 31337`,
  head tracking live (lag 0).
- `GET http://<external-interface-IP>:8799/api/status` → unreachable.
  The service answers on loopback only.
- Monitor stopped after the test; no processes left running.

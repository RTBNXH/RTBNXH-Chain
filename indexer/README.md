# RTBNXH Reference Indexer

A working reference indexer for the EVM inscription protocol RTBNXH is
adopting, built and **proven against live Robinhood Chain (chain ID 4663)
data** — the chain where ~14,051 Ordihood inscriptions already exist,
including the RTBNXH catalog.

The indexer speaks **two rule namespaces**, selected per chain
(`src/chains.js`):

| Namespace | Chains | Rules |
|---|---|---|
| `ordihood` | 4663 (reference) | The Ordihood rule set exactly as proven below: `ordihood_protocol_Transfer` event, mint address `0x0000…4663`, **no size cap** (measurement mode). Results on 4663 are byte-identical to the original build. |
| `rtbnxh` | 31337 (local), 782694 (testnet), any other chain by default | The protocol spec (`protocol/RTBNXH-INSCRIPTION-PROTOCOL-v1.md`) as written: `rtbnxh_protocol_Transfer` event (§4.3 — the event `InscriptionMarket` emits), the **65,536-byte cap enforced on the decoded payload** (§3.5), the §3.6 MIME allowlist, §3.2's base64 requirement for binary payloads, the §4.1 mint-address exception for creations *and* transfers. Mint address follows the §2 pattern — the chain ID's **decimal** digits in the zero address (`4663 → 0x…4663`, `31337 → 0x…31337`). |

This split closes standards divergence **D1**: each chain is indexed
under its own transfer-event name, never a blended rule set. A database
is stamped with its chain + namespace and refuses to serve another.

- **Zero npm dependencies.** Node.js ≥ 22 only: `fetch` for JSON-RPC,
  `node:sqlite` for storage, `node:http` for the API, `node:crypto` for
  SHA-256, and a small bundled pure-JS Keccak-256 (`src/keccak.js`,
  validated against published test vectors and against a real on-chain
  `ordihood_protocol_Transfer` log).
- Storage: **SQLite** (via `node:sqlite`) — chosen because it works in
  this VM with no native builds. Content bytes are stored alongside the
  index so `/content/:n` can serve inscriptions back.

## Protocol rules implemented (exactly the Ordihood set)

| Rule | Implementation |
|---|---|
| Create | Successful tx, `to != null`, calldata is a UTF-8 data URI. Id = creating tx hash. |
| First owner | `tx.to` — except sends to the mint address `0x0000000000000000000000000000000000004663`, owned by `tx.from`. |
| Numbering | From #0, ascending (block, then tx index). |
| Uniqueness | SHA-256 of the exact calldata bytes; first wins; byte-identical duplicates recorded as invalid. |
| Transfer (EOA) | Tx from the current owner whose calldata is exactly the 32-byte inscription id (the creating tx hash); up to 64 ids concatenated for bulk. Ids not owned by the sender are ignored. |
| Transfer (contract) | `ordihood_protocol_Transfer(address,bytes32)` event, honored only when the emitter is the current owner (the escrow-market path). Topic `0x46ec616d5e28529db8d5caf99aa53f62401cb29f69dfadf36a8936c7ff9946e8`, confirmed present in real sale receipts on-chain. |
| Metadata | In-band data-URI params (`;name=`, `;parent=`, `;traits=`) and JSON ops (`{"p":"ordihood",...}`) are parsed and stored. Collection/rhc-20 ledgers are **not** maintained (out of scope for the reference build). |
| Size | Our own protocol caps inscriptions at 65 KB. Against Robinhood Chain the indexer runs in **measurement mode**: everything is indexed, sizes are reported, nothing is rejected for size. |

Two size figures are tracked per inscription: **calldata bytes** (what the
chain stores; this is the figure Ordihood's API reports as `size`, verified
against inscriptions #0 and #1) and **decoded content bytes**.

## Run it

```bash
cd ~/workspace/rtbnxh-chain-build/indexer

# 1. (Sampled windows only) resolve the canonical starting number:
node src/anchor.js --from 53882900

# 2. Scan a block range (chronological order across runs):
node src/cli.js scan --from 50179580 --to 50312500 --start-number 0 --note "genesis"
node src/cli.js scan --from 53882900 --to 53886500 --start-number 6967 --note "cluster"
node src/cli.js scan --from 73715500 --to 73720000 --start-number 13798 --note "RTBNXH window"

# 3. Serve the API:
node src/cli.js serve --port 8463
#   GET /inscriptions?offset=0&limit=50
#   GET /inscription/:n
#   GET /address/:addr/inscriptions
#   GET /stats
#   GET /content/:n        (bonus: raw bytes with the stored MIME type)

# 4. Checks:
node src/cli.js stats          # aggregate statistics (JSON)
node test/sanity.js            # unit tests + count reconciliation + ownership replay
node test/crosscheck.js        # field-by-field comparison vs Ordihood's public API
node test/namespaces.js        # per-chain profiles, event topics, spec-validity boundaries
node test/server-headers.js    # F-03 containment headers on /content/:n
node test/local-chain.js       # end-to-end on Anvil: both namespaces + a real market sale
node test/reorg-crash.js       # reorg rollback/replay + SIGKILL crash recovery

# Other chains: --chain selects the chain (and its rule namespace);
# --rules ordihood|rtbnxh forces a namespace; --rpc / --db override
# endpoints. Defaults: 31337 -> http://127.0.0.1:8545, DB
# data/indexer-31337.db; 782694 has no default RPC yet (pass --rpc).
node src/cli.js scan --chain 31337 --from 0 --to 200 --start-number 0 --note "local"
```

Env: `INDEXER_CHAIN`, `INDEXER_RULES`, `INDEXER_RPC` (or legacy
`RHC_RPC`; default `https://rpc.mainnet.chain.robinhood.com` for 4663 —
verified live, chain id `0x1237` = 4663), `INDEXER_DB` (default
`data/indexer.db` for 4663, `data/indexer-<chainId>.db` otherwise),
`INDEXER_CONFIRMATIONS`, `INDEXER_WINDOW`.

## Hardening (Phase 5 M7)

- **Reorg handling.** Every processed block's hash is recorded
  (`blocks` table). Before each scan, recorded hashes are compared
  against the chain; on a mismatch the indexer walks to the common
  ancestor, rolls back all state derived above it (inscriptions,
  transfers, duplicates, rejected candidates, observations — surviving
  owners recomputed by replay), and rescans. The same parent-hash
  linkage is verified per block during a scan; a mid-scan reorg aborts
  the window, rolls back, and retries the range once.
- **Confirmation buffer.** Scans are capped at `tip - confirmations`
  (default 2 — spec §2 `FINALITY_DEPTH`; `--confirmations` overrides).
  Historical ranges far below the tip are unaffected.
- **Crash recovery.** A range row is written `complete = 0` and flipped
  to 1 only when the range finishes. A scan that finds an incomplete
  range rolls it back to its first block − 1 before rescanning, so a
  killed scan never double-counts. Proven by `test/reorg-crash.js`
  (SIGKILL after 800 committed blocks; recovered state equals the
  uninterrupted control scan field-for-field).
- **F-03 content containment.** `GET /content/:n` serves the inscribed
  bytes under their inscribed MIME type with
  `Content-Security-Policy: default-src 'none'; sandbox`,
  `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`
  — inscription content cannot act as a document on the API's origin.

## RTBNXH catalog reconciliation (2026-12-01)

Every Ordihood piece in the asset registry (batch 1) was independently
re-derived from raw chain data (anchor-seeded ±30-block create windows
plus ±5-block windows around each transfer) and compared against
Ordihood's API field-for-field — number, block, tx index, MIME, size,
creator, initial owner, SHA-256, and current owner after replaying the
piece's transfers: **20/20 MATCH** (14 pieces with one applied transfer
each; 6 never transferred). The registry's quarantined entry `1379`
("My Killah Vocals: Killah Vocal Session") was reported as flagged and
not resolved, per the registry's own note. Full table:
`docs/phase5/indexer-hardening.md`.

## Verification against live Robinhood Chain data (2026-12-01)

Three ranges were scanned into one database — **141,023 blocks and
2,451,097 transactions in total** — yielding **135 inscriptions, all valid:
0 duplicates, 0 malformed, 0 rejected.** Counts reconcile in every range
(candidates = valid + duplicates + rejected; `test/sanity.js`, 34/34
checks pass, including an independent ownership replay).

| Run | Blocks | Txs | Found |
|---|---|---|---|
| A — protocol genesis 50,179,580 → 50,312,500 (no seed) | 132,921 | 2,371,617 | exactly **2** candidates in the whole span: #0 and #1 |
| B — dense cluster 53,882,900 → 53,886,500 (seed #6967) | 3,601 | 50,299 | 132 inscriptions, #6967–#7098 |
| C — RTBNXH window 73,715,500 → 73,720,000 (seed #13798) | 4,501 | 29,181 | 1 inscription + 1 applied transfer |

**Run A is the strongest proof:** starting cold from the protocol genesis
block with no seed, the indexer found *nothing at all* for 131,303 blocks
and then exactly inscriptions #0 and #1 — independently reproducing
Ordihood's canonical numbering from raw chain data alone.

**Cross-check vs Ordihood's production indexer** (`test/crosscheck.js`):
all **135/135 inscriptions match field-for-field** — id, block, tx index,
MIME type, size, creator, initial owner, and SHA-256. Owners show **0
unexplained mismatches**: 6 match outright (including #13798 below); the
other 129 each have at least one transfer event in Ordihood's record that
falls outside the sampled windows, so their current owners legitimately
differ from window-end state.

**The mint-address exception is the normal mint path, not an edge case.**
Re-fetching all 135 creating transactions showed **every one was sent to
`0x0000000000000000000000000000000000004663`** — so every first owner comes
from the exception (owner = sender), and the indexer's recorded initial
owner matched the raw transaction in **135/135** cases. Without the
exception, every first owner in the system would be wrong.

**Transfers:** 1 EOA transfer was applied — #13798's, at block 73,718,217,
matching Ordihood's event record exactly (same block, from, to). No
contract-event transfers fell inside the windows; the event topic itself
was verified against a real sale receipt outside them (inscription #0's
sale, tx `0xefaf812a…`). Bare 32-byte-multiple calldata is common
infrastructure noise on this chain (packed structs, sequenced data posts —
~89k id references across the runs, plus many reverted batches near chain
launch); the indexer logs those as observations/ignored and never applies
them, which the cross-check confirms is correct.

### Example inscriptions (as indexed)

| # | Type | Calldata | Content | Creator → owner at window end |
|---|---|---|---|---|
| 0 | image/webp | 28,407 B | 21,288 B | 0x4cabf913… → same (later transfers outside Run A) |
| 1 | application/json, `{"p":"ordihood","op":"meta",…}` naming #0 "Ordihood Zero" | 159 B | 137 B | 0x4cabf913… |
| 6967 | image/webp, in-band name "Peverel the Roped" | 652 B | 240 B | 0x0a03e62e… |
| 6999 | image/webp, in-band name "Gilbert the Reaper" | 691 B | 252 B | 0x0a03e62e… |
| **13798** | **text/html — "RTBNXH × Robinhood Chain: Instruments On-Chain" (an RTBNXH piece)** | **74,879 B** | **56,090 B** | 0x2bb5d479… → 0xd805c8c1… (transfer at block 73,718,217) |

### Content types and sizes (135 inscriptions, 4 distinct owners)

- Kinds: image 133 (132 WebP + 1 PNG), JSON 1, HTML 1. Run B is a
  two-creator batch mint of small named WebP images.
- Calldata size: min 159 B · median 668 B · p90 711 B · p99 38,743 B ·
  max 74,879 B · mean 2,262 B.
- Decoded content size: median 248 B · max 56,090 B.
- **Over the 65,536-byte cap: exactly 1 inscription by calldata**
  (#13798, 74,879 B) — but its decoded content is 56,090 B, *under* the
  cap. The spec has since decided the question: §3.5 measures the cap
  on the **decoded payload**, so #13798 would be valid on an RTBNXH
  chain. This build reports both numbers for every inscription, and
  the `rtbnxh` namespace enforces the cap on the decoded payload. (An
  earlier build's cap constant read `65 * 1024` = 66,560; corrected to
  the spec value 65,536 — the counts above are unchanged, as no
  inscription in the dataset falls between the two values.)

### Known limitations observed in the data

- Names assigned by a separate `op:"meta"` inscription (e.g. #0's name
  "Ordihood Zero", set by #1) are stored on the meta inscription itself;
  applying meta ops to their targets belongs to the collection layer,
  which is out of scope here.
- No duplicate-content creates occurred anywhere in the 2.45M scanned
  transactions, so the first-wins dedupe rule is covered by unit tests
  rather than by a live duplicate.
- The `transfers_ignored` counter lumps two cases together (ids inside
  reverted transactions, and genuine wrong-owner attempts). A production
  build should split that counter.

## Assumptions & limits (honest list)

- **Numbering seeds for sampled windows come from Ordihood's API**
  (`src/anchor.js`, binary search on `/api/inscriptions/:n`). The API is
  used *only* to seed the counter and to cross-check results — every
  inscription, owner, and transfer in the DB is derived from raw chain
  data via RPC. Run A needs no seed: it starts at the protocol genesis
  block 50,179,580 with #0.
- **Confirmation depth:** Ordihood treats numbers as final after 2
  confirmations. All proof ranges are millions of blocks deep in history,
  so no reorg handling was exercised by the 4663 verification itself;
  reorg detection/rollback and the 2-block confirmation buffer have
  since been implemented and are exercised on local chains
  (`test/reorg-crash.js`) — see the Hardening section above.
- **Failed / receipt-less candidates** (data-URI calldata in a reverted
  tx, or sent to `to = null`) are recorded in `rejected` with a reason —
  they are not inscriptions and consume no number.
- **Transfer-shaped txs naming inscriptions the DB doesn't know** (created
  outside the scanned ranges) are logged in `observations`, never applied.
- **The mint-address exception** is implemented; whether it actually
  occurred inside the scanned ranges is reported in the results above.
- The public RPC is rate-limited; the scanner batches 100 blocks/request
  at concurrency 4 with backoff (≈35 blocks/s observed on this VM,
  ~19 txs/block on this chain).

# Indexer Hardening — Phase 5 M7 + Phase 2 §5 + Security F-03

Date: 2026-12-01. Scope: the reference indexer (`indexer/`), one platform
edit (`platform/rtbnxh-inscriptions.html`), and the RTBNXH catalog
reconciliation. All test counts below are from actual runs in this
session; commands are given so every number can be reproduced.

## STEP 0 — Sync of the verified build into the publication tree

The repo copy of the indexer was stale (it predated the live 4663
verification). The build copy's code, tests, README, and `package.json`
were copied into `repo/indexer/` — code only; `repo/indexer/data/`
still contains only `.gitkeep`, and no `.db` file exists anywhere in
the repo indexer tree. Before any change, the synced copy passed the
sanity suite against a scratch copy of the verified 4663 database:
**34 passed, 0 failed**. After all changes below, the same suite still
passes **34/34**, and the live cross-check against Ordihood's API still
reports **strict fields 135/135 match, 0 unexplained owner mismatches**
— the 4663 behavior is byte-identical.

## 1. Chain namespaces (fixes the CLI chain-ID lock; closes D1)

**What existed:** the CLI threw on any chain ID other than 4663
(`unexpected chain id`), the transfer-event topic, mint address, and
measurement-mode size behavior were hardcoded to the Ordihood rule set,
and the RTBNXH spec's `rtbnxh_protocol_Transfer` event (spec §4.3) was
not honored anywhere (standards divergence D1).

**What was added** (`src/chains.js`, `src/cli.js`, `src/indexer.js`,
`src/db.js`):

- Chain selection via `--chain <id>` / `INDEXER_CHAIN`, namespace via
  `--rules ordihood|rtbnxh` (default: 4663 → `ordihood`, anything else
  → `rtbnxh`), RPC via `--rpc` / `INDEXER_RPC` / legacy `RHC_RPC` with
  per-chain defaults (4663 → public Robinhood RPC; 31337 →
  `http://127.0.0.1:8545`; 782694 → none until deployment, CLI refuses
  without `--rpc`). The RPC's actual chain ID is verified against the
  selection. Per-chain default DB paths keep datasets apart, and a
  `meta` table stamps each DB with its chain + namespace — opening a
  DB under another chain's profile throws (proven in test).
- **4663 (`ordihood`)**: the shipped rule set, unchanged — Ordihood
  event topic, mint address `0x…4663`, no size cap (measurement mode,
  divergence D3 stands as a deliberate reference-network exception).
- **RTBNXH chains (31337, 782694)**: the spec as written —
  `rtbnxh_protocol_Transfer` for contract transfers; the 65,536-byte
  cap **enforced on the decoded payload** (§3.5), with over-cap creates
  recorded in `rejected` with the reason
  `oversize: decoded payload N bytes exceeds 65536-byte cap (§3.5)`,
  never silently dropped; the §3.6 MIME allowlist (violations recorded
  with reason); §3.2's base64 requirement for binary payloads; the
  §4.1 mint-address exception applied to transfers as well as
  creations; spec numbering/dedupe/transfer rules otherwise shared
  with the reference engine. Rejection counters (`oversize`,
  `disallowed`) were added to the range record.

**Evidence** (`node test/namespaces.js` — **35 passed, 0 failed**;
`node test/local-chain.js` — **30 passed, 0 failed**):

- Profile derivation per chain; the RTBNXH topic equals
  `keccak256("rtbnxh_protocol_Transfer(address,bytes32)")` computed
  from the event **as declared in the InscriptionMarket ABI**
  (`contracts/market/artifacts/…/InscriptionMarket.json`) — the
  indexer and the contract agree on the topic by construction.
- Validity boundaries: a decoded payload of exactly 65,536 bytes is
  valid, 65,537 is rejected; a base64 payload whose *calldata* exceeds
  the cap but decodes to exactly 65,536 is valid (the cap binds the
  decoded payload); `audio/x-wav` is accepted and normalized.
- End-to-end on Anvil 31337 with the **real InscriptionMarket
  contract**: create via the mint exception → §4.2 deposit → `list` →
  `buy` → the market's `rtbnxh_protocol_Transfer` delivery is applied
  by the indexer through the event path (owner ends with the buyer;
  transfer ledger shows `eoa` then `event`). Oversize, allowlist, and
  base64 violations are each rejected with their spec reason; a
  byte-identical duplicate is recorded as a duplicate of #0.
- Contrast run on Anvil chain-id 4663 with the same activity shape:
  the 70,000-byte create **is indexed** (measurement mode), and the
  market's rtbnxh-named event is **not** honored — the app stays with
  the market. Each namespace applies its own event name only (D1).

## 2. F-03 — Content-serving containment headers

**What existed:** `GET /content/:n` served inscribed bytes under the
inscribed MIME type from the API's own origin with no
`Content-Security-Policy`, no `X-Content-Type-Options`, and no
`Referrer-Policy` — a stored-XSS/phishing surface once public
(security scan F-03).

**Fix** (`src/server.js`): `/content/:n` now sends
`Content-Security-Policy: default-src 'none'; sandbox`,
`X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`,
alongside the preserved inscribed MIME type and
`x-inscription-number`. JSON responses also carry `nosniff`.

**Evidence** (`node test/server-headers.js` — **11 passed, 0
failed**): a seeded `text/html` inscription containing a script is
served with status 200, `content-type: text/html` preserved, all three
containment headers exact, and the body byte-identical to the
inscribed bytes; unknown numbers still 404; JSON routes unaffected.
The same headers were observed live via `curl -D -` against the
server during the §3 integration proof.

## 3. Platform ↔ indexer integration (audit P0-8; closes D5)

**What existed:** the platform defaulted to
`http://localhost:8739/api`; the indexer serves bare routes on 8463 —
the platform could never reach it with shipped defaults. The mismatch
was deeper than the base URL: the platform's live loader also expected
a **bare JSON array of items carrying `dataUri` fields**, while the
indexer returns `{ total, offset, limit, items }` with metadata only
(content is served separately at `/content/:n`). D5's note that "route
shapes are identical" was true of the paths but not of the payload
contract.

**Fix** (platform side only; backup
`platform/rtbnxh-inscriptions.html.bak-20261201-indexer`):

- `CHAIN_CONFIG.indexerApiUrl` default is now `http://localhost:8463`.
- `loadData()` consumes the indexer's actual response: it maps each
  record onto the platform item shape (`mapIndexerItem`) — number →
  `id`, tx hash → `tx`, indexer `size` preserved as the item size
  (calldata bytes; the loader no longer overwrites it with a data-URI
  length), in-band `name` → title with an honest fallback, `parent` →
  collection, `;edition=x/N` parsed from `params_raw` — and rebuilds
  each item's data URI from the exact bytes at `/content/:n`
  (base64 form), so previews and the sandboxed app viewer run the real
  content. The indexer's record shape gained one additive field,
  `params_raw`, so the edition stamp is readable.
- Sample-data fallback is untouched: with no indexer reachable, the
  platform behaves exactly as before.

**Evidence:**

- Platform harness (`node test-harness.cjs`): **146 passed, 0 failed**
  (baseline 145 + 1 new check asserting the default base is
  `http://localhost:8463`).
- Live proof (`platform/test-live-indexer.cjs`, indexer serving a
  copy of the verified 4663 DB on :8463, platform in jsdom with real
  fetch): **12 passed, 0 failed** — `state.live === true`, demo banner
  hidden, **all 135 inscriptions rendered as gallery cards from live
  indexer responses**, and inscription #13798 spot-checked
  field-for-field: owner `0xd805c8c1…`, creator `0x2bb5d479…`, size
  74,879 (the indexer figure), tx id, and a data URI rebuilt from
  `/content/13798`; the detail view renders the live owner. Zero page
  script errors.

## 4. Reorg + crash recovery (M7)

**What existed:** nothing. No block hashes were stored, no reorg could
be detected, and the README said so plainly, recommending a 2-block
confirmation buffer for production. Scans committed per 400-block
window (atomic), but a killed scan left a partial range
indistinguishable from a complete one, and rescanning it would have
mis-numbered/duplicated state.

**What was added** (`src/db.js`, `src/indexer.js`):

- `blocks` table: the hash (and parent hash) of every processed block.
- **Detection + rollback + replay:** before each scan, recorded hashes
  are compared against the chain (`findCommonAncestor`); on mismatch
  the indexer rolls back all state derived above the common ancestor
  (`rollbackToHeight`: inscriptions + content, transfers, duplicates,
  rejected, observations, block records, and range rows reaching above
  the height; surviving inscriptions touched by removed transfers get
  owner/transfer-count recomputed by replay). During a scan, parent
  hash linkage is verified per block; a break throws `ReorgError`,
  the window rolls back, and `scanRange` rolls back to the ancestor
  and retries the range once.
- **Confirmation buffer:** scans are capped at `tip − confirmations`,
  default 2 (spec §2 `FINALITY_DEPTH`); historical ranges far below
  the tip are unaffected (the 4663 proof ranges are millions of blocks
  deep, so the verified results are untouched).
- **Crash recovery:** range rows carry `complete` (inserted 0, flipped
  to 1 at the end; pre-existing DBs migrate to 1 — their ranges were
  finished scans). A scan that finds an incomplete range first rolls
  it back to its first block − 1, then rescans cleanly.

**Evidence** (`node test/reorg-crash.js` — **15 passed, 0 failed**,
real Anvil chains):

- *Reorg:* history A (2 creates + 1 transfer) indexed; the same DB
  pointed at a second chain presenting a different history at the same
  heights (1 different create, no transfer, same tip height 7). The
  next scan detected the hash mismatch, rolled back, and replayed:
  final state equals a fresh control scan of history B **field for
  field**, history A's inscription and its transfer are gone.
- *Crash:* a scan over 20,020 blocks was SIGKILLed with **800 blocks
  already committed**; it left exactly one incomplete range. Restart
  recovered and completed: final state equals the uninterrupted
  control scan field for field, exactly 20 inscriptions (no
  double-counting), no incomplete ranges remain.

## 5. RTBNXH reconciliation — registry vs Ordihood vs this indexer

Method: for each registry batch-1 piece, Ordihood's API was used
**only** to locate its number/address context (the established anchor
binary search). A ±30-block create window seeded with the anchor
number, plus a ±5-block window around each API-listed transfer event,
was scanned from raw chain data via the public RPC into a per-piece
database, and the derived record compared field-for-field with the
API's: number, block, tx index, MIME, size (calldata bytes), creator,
initial owner, SHA-256 of calldata, and current owner after replay.

All 20 pieces: creator `0x2bb5d4790042300ebe41814600d470c68dc73823`,
MIME `text/html`.

| # | Piece (registry name) | Create block | Transfers applied | Verdict |
|---|---|---|---|---|
| 13654 | DMT Drum Machine | 71,025,273 | 1 | **MATCH** |
| 13655 | Got Beats Step Sequencer | 71,026,933 | 1 | **MATCH** |
| 13656 | Killah Tone Modular Analog | 71,033,618 | 1 | **MATCH** |
| 13657 | Grape synth | 71,035,952 | 1 | **MATCH** |
| 13658 | Strawberry synth | 71,037,037 | 1 | **MATCH** |
| 13660 | DMT: DeWayn Music Tools (Drum Machine) | 71,053,124 | 1 | **MATCH** |
| 13719 | R8 step sequencer | 71,761,599 | 1 | **MATCH** |
| 13770 | Killah Audio Studio Synth | 72,836,911 | 1 | **MATCH** |
| 13771 | Killah Dj Tools | 72,837,650 | 1 | **MATCH** |
| 13772 | Killah Loop Session | 72,838,344 | 1 | **MATCH** |
| 13788 | DMT: Drum Machine 1 | 73,502,427 | 1 | **MATCH** |
| 13790 | My Killah Vocals: EC2 | 73,607,942 | 0 | **MATCH** |
| 13791 | My Killah Vocals: EQ | 73,608,931 | 0 | **MATCH** |
| 13792 | My Killah Vocals: Crunch Time | 73,609,625 | 0 | **MATCH** |
| 13794 | Beat Looper Pro (Step sequencer) | 73,612,871 | 0 | **MATCH** |
| 13795 | SourApple synth | 73,614,916 | 0 | **MATCH** |
| 13796 | Coconut synth | 73,615,922 | 0 | **MATCH** |
| 13798 | RTBNXH × Robinhood Chain: Instruments On-Chain | 73,716,597 | 1 | **MATCH** |
| 13799 | MKV: KILLAH VOCALS · MULTIBAND VOCAL ENHANCER | 74,052,599 | 1 | **MATCH** |
| 14017 | DMT SYNTH \| RobinHood Edition | 84,206,883 | 1 | **MATCH** |

**20/20 MATCH — zero diffs.** Every transferred piece's current owner
was reproduced by replaying its transfer in the transfer window
(14 pieces now held by the transfer recipient — 12 at `0xa4a8e327…`,
#13798 and #14017 at `0xd805c8c1…` — exactly as the API reports); the
6 untransferred vocal/synth pieces remain with the creator, as the
API reports.

Quarantined registry entries, reported as flagged and **not**
resolved, per the registry's own notes: **#1379** ("My Killah Vocals:
Killah Vocal Session" — 4-digit ID in a 5-digit sequence; the registry
suspects 13793 but leaves the ruling to Ivan) — excluded from the
table above; the Fractal ID `0f3d567c…` appearing under two names and
the Litecoin ID `9740deda…` pair are likewise flagged in the registry
and are outside this reconciliation's (Robinhood Chain) scope.

## Spec conflicts and catches found along the way

1. **Cap constant was wrong (fixed).** `protocol.js` carried
   `OUR_SIZE_CAP = 65 * 1024` = 66,560 and `stats.js` used the same
   wrong threshold for its `over_65kb` figure; the spec's cap is
   **65,536** (§3.5). Both corrected. No verified 4663 result changes:
   no inscription in the dataset falls between the two values (the
   only over-cap-by-calldata piece is #13798 at 74,879 B, and its
   decoded payload, 56,090 B, is under either threshold).
2. **The §2 mint-address pattern is decimal, not hex (fixed).** The
   first cut of `mintAddressFor` rendered the chain ID in hex
   (4663 → `0x…1237`); the §2 example only works in decimal digits
   (4663 → `0x…4663`). The namespace unit tests caught it. Any other
   component deriving a mint address from a chain ID should be checked
   for the same trap (the platform hardcodes the correct 4663 value;
   the SDK takes the address as an option, per D4).
3. **§3.2 base64 scope (interpretation, recorded).** "For non-text
   MIME types, ;base64 is REQUIRED" is implemented as binding the
   binary classes (image, audio). `text/html` percent-encoded must
   stay valid — it is the form the platform's own inscribe wizard
   produces (`buildPasteDataUri` percent-encodes HTML). If the spec
   intends HTML to require base64 too, §3.2 needs a clarifying edit;
   the indexer's reading is the one consistent with the rest of the
   system.
4. **D5 understated the platform mismatch (now closed).** Beyond the
   base URL, the platform's live loader expected a different payload
   contract (bare array + `dataUri`) than the indexer serves
   (`{items}` + `/content/:n`). Fixed platform-side in §3 above; the
   standards register can mark D1 and D5 closed by this work.

## Files changed

- `indexer/src/chains.js` — **new**: chain profiles, topics, cap,
  allowlist, mint-address derivation, spec-validity checks.
- `indexer/src/cli.js` — chain/RPC/DB selection, generalized chain
  verification, confirmations/window flags.
- `indexer/src/indexer.js` — profile-driven rules, block-hash
  recording, reorg detection/rollback/replay, confirmation buffer,
  crash recovery, oversize/disallowed counters.
- `indexer/src/db.js` — additive migrations (`ranges.complete`,
  `oversize`, `disallowed`; `blocks`; `meta`), chain-meta guard,
  `rollbackToHeight`.
- `indexer/src/protocol.js` — cap constant corrected to 65,536; topic
  re-exported from `chains.js`.
- `indexer/src/stats.js` — `over_65kb` threshold corrected to 65,536.
- `indexer/src/server.js` — F-03 headers; `params_raw` exposed;
  optional chain meta in the startup line.
- `indexer/test/namespaces.js`, `indexer/test/server-headers.js`,
  `indexer/test/local-chain.js`, `indexer/test/reorg-crash.js`,
  `indexer/test/crash-scan.mjs` — **new** suites (35 + 11 + 30 + 15
  checks).
- `indexer/README.md` — namespaces, hardening, reconciliation,
  cap-decision updates.
- `platform/rtbnxh-inscriptions.html` — indexer base default +
  live-response mapping (backup `.bak-20261201-indexer`).
- `platform/test-harness.cjs` — +1 check (default base).
- `platform/test-live-indexer.cjs` — **new**: the live integration
  proof (12 checks, requires a server on :8463).

Not touched: contracts, the build copy (`~/workspace/rtbnxh-chain-build/indexer/`),
and the local-activation node on :8547 (never probed — all local-chain
work ran on dedicated Anvil instances on ports 8571–8575).

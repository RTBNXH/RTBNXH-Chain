# Phase 6 WS10 — End-to-End Integration Test: The Full Canonical Journey

**Label: LOCAL SIMULATION.** Everything in this record ran on a scratch
Anvil instance started by the test script itself (chain ID 31337, a
placeholder) with the publicly known Anvil/Hardhat dev accounts. No real
network, no real funds. The local-activation node on :8547 was not
touched (read-only probes were not even needed — the test is fully
self-contained).

**Verdict: PASS — all six steps verified, on two consecutive runs.**

- Rerun script: `developers/examples/07-e2e-journey.js`
  (`cd developers && node examples/07-e2e-journey.js`; it starts its own
  Anvil on :8597 and its own indexer API on :8473, both killed on exit;
  `E2E_OUT=<path>` writes the machine-readable results JSON).
- Run 1 (the record below): 2026-12-01T23:45:40Z → 23:45:44Z, step
  durations 436 / 416 / 552 / 236 / 167 / 729 / 668 ms.
- Run 2: PASS again. Every inscription ID, verdict, split amount, and
  assertion reproduced exactly. Only the market `list`/`buy` transaction
  hashes differ between runs — ethers populates their fee fields from
  the node's live base fee, so those two hashes are timing-dependent;
  nothing they effect differs.

## Environment

| Item | Value |
|---|---|
| Chain | Anvil, chain ID 31337 (LOCAL SIMULATION placeholder), automine |
| Indexer | Reference indexer (`indexer/`), **RTBNXH namespace** for 31337, fresh SQLite DB in a temp dir, API served by the indexer's own CLI |
| InscriptionMarket | `0x5FbDB2315678afecb367f032d93F642f64180aa3` (deploy tx `0x4d96f4ff7b707d79dc7b8eb3958d94cf5d4ebf4c6d5ad55a4012ed27a69a2925`), treasury = account #2 |
| AppRegistry | `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` (deploy tx `0xd32adb21838e37b8b6917efd90ce56ea19d8251f4e51662af956c613d4250545`) |
| Creator / seller / deployer / registrant | account #1 `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` |
| Buyer / foreign-app creator | account #0 `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` |
| Treasury / royalty recipient | account #2 `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` / account #3 `0x90F79bf6EB2c4f870365E785982E1f101E93b906` |
| Mint address (chain 31337, §2 pattern) | `0x0000000000000000000000000000000000031337` |
| App under test | "Pocket Metronome" — an original single-file HTML utility written for this test (Web Audio metronome, inline CSS/JS, no external assets), **1,272 bytes** decoded (cap 65,536) |

## Step 1 — Inscribe an app

| Tx | Hash | Block |
|---|---|---|
| Inscribe app | `0xafbb37c61b6a3a46122ebca2cc2e89f46dde5b90c7f680254c3d69b2284a61c8` | 3 |
| Inscribe foreign app (negative-control target, owned by account #0) | `0xe21d44f61a01f47f8143120b8575fcdb226f720b5ec89c2753a019b8ed6001fb` | 4 |

Sent via `RtbnxhClient.inscribe` to the mint address, so the sender is
the first owner (§4.1). Three empty blocks were mined on top so the
indexer's 2-block confirmation buffer (spec §2) admits them.

## Step 2 — Index it

Scan 1 (blocks 0→5 after the confirmation cap): **valid = 2, duplicates
= 0, rejected = 0, next number = 2.** Against the served API:

- ✅ App is inscription **#0**, ID = its creating tx hash (§3.3)
- ✅ Creator recorded = account #1; owner = account #1 (mint-address
  exception applied)
- ✅ MIME `text/html`; `content_size` = **1,272** (exactly the source
  size); calldata size 1,805
- ✅ `GET /content/0` returned bytes **byte-identical** to the source HTML
- ✅ Foreign app is #1, owned by account #0

## Step 3 — Register it (indexer leg RUNNING)

Content hash computed from chain data only (creating tx fetched,
calldata parsed with the SDK's reference parser, SHA-256 over the
decoded payload): **`0xbd5249c629e13158c1be798d82ddba12bc87e237613320ed36f13c706cf88d73`**.

| Tx | Hash | Block |
|---|---|---|
| `registerApp` (by the creator) | `0x520c216286ec15c39b55732c08b9bdbb1ed44dc7174a295ee9fc26c97b883dcf` | 8 |

`RegistryClient.verifyApp` with a live `IndexerClient` — **all four
checks PASS, none skipped** (this is the run example 06 could not do,
because no indexer instance existed for its chain):

- `registry-record` PASS — "Pocket Metronome" (text/html), v1.0.0, hash as above
- `creator-match` PASS — tx.from (§3.3) == registrant
- `content-hash-match` PASS — recomputed hash == registered hash
- `indexer-record` PASS — indexer creator matches registrant; indexer-served content hashes to the registered hash
- `verified: true`, warnings: 0

## Step 4 — Deploy an app-bound token (§9) + negative controls

Deploy payload built by `inscriptions.buildDeploy` — tick `pocketmetro`,
max 21,000,000, lim 1,000, dec 18, `app` = the app inscription ID, data
URI carrying `;parent=<app ID>`.

| Tx | Hash | Block |
|---|---|---|
| Inscribe deploy | `0x4e31f7b853d03f5c05290a038377c1e35fe11d3ec7a31154e1d7d968aaa38276` | 9 |
| Inscribe negative deploy (tick `foreignbind`) | `0x259a6649d478231f85eda3ea8dc26a6d2183564ddec8ee21205885bd1838d512` | 10 |

- ✅ **Valid deploy: 9/9 §9.2 checks pass** (namespace, op, tick §9.1,
  amounts §9.5, app field, parent binding §9.2.4, app exists §9.2.1,
  app is text/html §9.2.2, deployer owns app §9.2.3).
- ❌ **Negative control 1 — bound to an app the deployer doesn't own:**
  REJECTED as void. The only failing check is §9.2.3 (app owner =
  account #0 ≠ deployer account #1); all eight other checks pass, so the
  rejection is attributable to the ownership rule alone. The payload was
  inscribed anyway (tx above) — it exists on-chain as an inscription,
  and the validation verdict is what makes it void.
- ❌ **Negative control 2 — unbound deploy** (same JSON, no `;parent=`):
  REJECTED, failing check §9.2.4 (parent binding). Client-side only, not
  inscribed.

## Step 5 — List + buy

| Tx | Hash | Block |
|---|---|---|
| Deposit (§4.2 transfer to the market) | `0x4bcb9fea45a050bd46dfd9bda84f86a7f2ae1b478194085c6716e9c71a6d6b74` | 11 |
| List (listing #1, price 1 ETH, declared royalty 1000 bps) | `0x5bcd9c39cb1e59b3aa51566f1a998130cc90617bd546df99e36cea555280e616` | 12 |
| Buy (account #0, exact price) | `0x6374adedd34e784d33cfe21fde937744b9e8d1af2b8d7fc19c7a02996483fe3b` | 13 |

- ✅ Deposit fallback recorded the seller as custodian
- ✅ **Settlement split to the wei**, read back from `pendingWithdrawals`
  on-chain and matched against the `Sold` event: price 1 ETH →
  seller **880,000,000,000,000,000 wei**, royalty
  **100,000,000,000,000,000 wei**, protocol fee
  **20,000,000,000,000,000 wei** (2% `PROTOCOL_FEE_BPS`)
- ✅ Custody released by the buy

## Step 6 — Ownership verified (final assertion set)

Scan 2 (incremental, blocks 6→14 after the confirmation cap): valid = 2
(the two deploys, now inscriptions **#2** and **#3**, `json_op` parsed
with ticks `pocketmetro` / `foreignbind`), **EOA transfers applied = 1**
(the deposit), **event transfers applied = 1** (the market delivery via
`rtbnxh_protocol_Transfer`).

- ✅ **Indexer owner of #0 == buyer** (account #0). Transfer history
  reads exactly: `eoa: creator → market`, then `event: market → buyer`.
- ✅ **Token deploy valid at its canonical position (§9.2/§11.1):** the
  app's owner at the deploy's block (9), reconstructed from the
  indexer's own transfer history, was the creator; re-validating the
  on-chain deploy payload against that position passes 9/9.
- ✅ **Negative deploy still void** under the same re-validation (§9.2.3).
- ✅ **Registry record consistent:** registeredBy = creator, latest
  version hash = the chain-computed hash.
- ✅ **Post-sale `verifyApp`: `verified: true`** with exactly one
  warning — the documented registry/inscription divergence (the record
  stayed with the registrant; the inscription moved to the buyer; record
  transfers and inscription transfers are independent by design).

## SDK / integration gaps found

1. **`RtbnxhClient` mint address does not follow the chain.**
   `DEFAULT_MINT_ADDRESS` (`developers/sdk/constants.js`) is the 4663
   placeholder; the client never derives the §2 pattern address for the
   connected chain the way the indexer does (`indexer/src/chains.js`).
   This test had to pass `mintAddress: 0x…31337` explicitly. Without the
   override on chain 31337, an inscription would be created *to* the
   4663-pattern address and the indexer would record that address — not
   the sender — as first owner. Recommendation: derive the mint address
   from the connected chain ID (same rule as the indexer) and keep the
   constant only as an explicit override.
2. **No rtbnxh-20 token ledger exists in the indexer.** Deploy payloads
   are indexed as inscriptions with their `json_op` stored, but token
   validity (§9.2) is evaluated only by the SDK's client-side
   `validateDeployBinding`. The verdicts in Step 4/6 are therefore
   validator verdicts at the deploy's canonical position — exactly what
   the SDK documents — not an indexer token-state read. A conforming
   token ledger remains future work (the indexer README already lists
   collection/token ledgers as out of scope for the reference build).
3. **Address casing differs across surfaces.** The indexer API returns
   lowercase addresses; the SDK examples carry EIP-55 checksummed ones.
   Any consumer comparing them must normalize case (this test's first
   run failed on exactly that, in the test harness — not in any shipped
   component). Worth one line in the SDK's IndexerClient docs.
4. **Fee-field nondeterminism in market writes.** `MarketClient`
   (ethers) populates fee fields from the node's live base fee, so
   `list`/`buy` tx hashes are not reproducible across runs even on an
   identical fresh chain. All state outcomes are identical; only the
   hashes move. Noted for anyone diffing E2E records.

No contract, indexer, or SDK source was modified for this test. The only
files added are this report and `developers/examples/07-e2e-journey.js`.

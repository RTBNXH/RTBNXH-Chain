# Examples — Verified Run Record

Every output below is **real**: captured from an actual run of the code
in this directory against the local devnet, on 2026-12-01. Nothing is
mocked or reconstructed.

## Environment

- Node v24.22.1, ethers 6.16.0 (developers workspace install)
- Devnet: `chain/devnet` (Hardhat 2.28.6), chain ID **31337** (placeholder),
  started fresh (block 0) immediately before example 01
- Signing accounts: Hardhat dev accounts #0 / #1 — publicly known, DEV-ONLY
- Examples ran in order 01 → 05 against the same node, so account #0's
  nonce (and therefore several tx hashes) reflect that sequence.

## Bugs found by this run (and fixed)

Running the examples end-to-end caught a real defect the unit-level work
had missed: **the second send from an account failed `NONCE_EXPIRED`**
whenever two SDK objects shared the account. Root cause: ethers v6's
JsonRpcProvider resolves the `latest` block tag against its own polled
block-number cache, which lags on a fast automining node, so nonce and
balance reads came back stale. Fixes, all verified by the clean re-run
below: the SDK pins an explicit nonce on every send, read via a raw
`eth_getTransactionCount` (`sdk/rpc.js`); post-send balances in example
01 are read at the receipt's block; and example 05's custody assertion
was corrected to the contract's actual semantics (`custodianOf` records
the *depositor*, not the market address).


## Example 01 — connect, balances, send ETH

```
$ node examples/01-connect-and-balance.js
connected: chainId=31337 rpc=http://127.0.0.1:8545
block number: 0
account #0 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266: 10000.0 ETH
account #1 0x70997970C51812dc3A010C7d01b50e0d17dc79C8: 10000.0 ETH
estimateGas for a plain ETH transfer: 21001
sent 0.01 ETH, tx: 0x9dbdf107419d8b60ec79a1229f2ecc70952e6085ddeb08c086e9ef1d4a2bdc14
mined in block 1, status 1
account #1 after: 10000.01 ETH (delta 0.01 ETH)
```

## Example 02 — inscribe an HTML app

```
$ node examples/02-inscribe-hello.js
chainId: 31337 (local devnet placeholder)
inscription tx:  0xb98bfb8ab977ca00f6b0c531a71d6113946644f992ab5d566de6784c1626d5e2
inscription ID:  0xb98bfb8ab977ca00f6b0c531a71d6113946644f992ab5d566de6784c1626d5e2  (== tx hash, §3.3)
mined in block:  2, status 1
payload bytes:   273 of 65536 max (§3.5)
data URI:        data:text/html;name=Hello%20RTBNXH,%3C!doctype%20html%3E%3Cmeta%20charset%3D%22utf-8%22%3E%3Ctitle%3EHello%20R…
read back:       mime=text/html kind=html name="Hello RTBNXH" content=273 bytes
content matches: true
cap check:       oversized payload rejected — rtbnxh-sdk: payload is 65537 bytes — over the 65536-byte cap (§3.5). No exceptions in v1.
```

## Example 03 — transfer an inscription (§4.2)

```
$ node examples/03-transfer-inscription.js
created inscription: 0x0c8da922f8253d46ccd46255404305ab2b0d5e61148ee8fc80b9bbfc838fe423 (block 3)
first owner:         0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 (sent to the mint address, so §4.1 makes the sender the owner)
transfer tx:         0x2b0cab0b85f126e6b710136c7f392fcfebf331b086ea762c7e04d3033677a270 (block 4, status 1)
transfer calldata:   0x0c8da922f8253d46ccd46255404305ab2b0d5e61148ee8fc80b9bbfc838fe423
calldata is exactly the 32-byte ID: true
recipient (tx.to):   0x70997970C51812dc3A010C7d01b50e0d17dc79C8 == account #1: true
ownership after this tx is indexer state: a conforming indexer now
records 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 as the owner of 0x0c8da922f8253d46ccd46255404305ab2b0d5e61148ee8fc80b9bbfc838fe423.
```

## Example 04 — deploy an app-bound rtbnxh-20 token (§9.2)

```
$ node examples/04-deploy-app-token.js
app inscription:  0xd5e1685f84993faa3b41fae35d25c3efde1e129544641fb7ccaf273e32691c1e (block 5)
deploy JSON:      {"p":"rtbnxh-20","op":"deploy","tick":"minipad","max":"21000000","lim":"1000","dec":18,"app":"0xd5e1685f84993faa3b41fae35d25c3efde1e129544641fb7ccaf273e32691c1e"}
deploy data URI:  data:application/json;parent=0xd5e1685f84993faa3b41fae35d25c3efde1e129544641fb7ccaf273e32691c1e,%7B%22p%22%3A%22rtbnxh-20%22%2C%22…
  [ok] namespace — p must be "rtbnxh-20", got "rtbnxh-20"
  [ok] op — op must be "deploy", got "deploy"
  [ok] tick (§9.1) — tick must be canonical lowercase matching /^[a-z0-9_]{1,32}$/, got "minipad"
  [ok] amounts (§9.5) — max/lim are valid decimal strings (§9.5)
  [ok] app field (§9.2) — app must be an inscription ID, got "0xd5e1685f84993faa3b41fae35d25c3efde1e129544641fb7ccaf273e32691c1e"
  [ok] parent binding (§9.2.4) — data URI ;parent= must equal the app ID; parent="0xd5e1685f84993faa3b41fae35d25c3efde1e129544641fb7ccaf273e32691c1e", app="0xd5e1685f84993faa3b41fae35d25c3efde1e129544641fb7ccaf273e32691c1e"
  [ok] app exists (§9.2.1) — indexer record 0xd5e1685f84993faa3b41fae35d25c3efde1e129544641fb7ccaf273e32691c1e vs deploy app 0xd5e1685f84993faa3b41fae35d25c3efde1e129544641fb7ccaf273e32691c1e
  [ok] app is text/html (§9.2.2) — app MIME is text/html
  [ok] deployer owns app (§9.2.3) — app owner 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 vs deployer 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 (evaluated by indexers at the deploy's canonical position)
binding valid:    true
deploy inscribed: 0xe86ce2c3074af87d8b58ea3cc64e8ee586cdf9e9ac9f42cc3093491da1d6821f (block 6)
A conforming indexer now defines token "minipad", permanently bound
to app 0xd5e1685f84993faa3b41fae35d25c3efde1e129544641fb7ccaf273e32691c1e. Mint with buildMint({ tick: "minipad", amt: "1000" }).
unbound deploy valid: false (expected false — missing ;parent= binding)
```

## Example 05 — marketplace: deposit → list → buy → withdraw

```
$ node examples/05-market-list-and-buy.js
market deployed:  0x0165878A594ca255338adfa4d48449f69242Eb8F (treasury 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC)
protocol fee:     200 bps
inscription:      0xd0bef7f859ca9b13e734e3a65c0cc85d292d6f966d564b14716ad920608f07e7 (block 8)
deposit tx:       0x0e27841a59b621590744859b0a4145bc19c3afd21b82cb71295fae42e8e62b92
custodianOf:      0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 — the depositor of record (== seller: true); the market holds the inscription while this is set
list tx:          0x760e33fde617ef8d5c682a3acf2b2208ba6fec77266588c67fe2b65ddfa696e5 → listing #1
buy tx:           0x21efce5229b61bb1a3ec1017ac6bb83ef05497cc4d8843b8f3ab20417f6f140b
sale split:       price 1.0 ETH = royalty 0.1 + fee 0.02 + seller 0.88
pending seller:   0.88 ETH
pending royalty:  0.1 ETH
pending treasury: 0.02 ETH
custody released: true (the §4.3 event in the buy tx delivered the inscription to the buyer)
withdraw tx:      0x2d517e9e56bd3c3b89c9fec83ae856117fc1b177cfb3790f195117ff7f3c928f
pending seller after withdraw: 0.0 ETH
```

## Faucet proof

Faucet started against the same devnet (defaults: 0.5 ETH drip, 24 h
per-address + per-IP cooldowns, 100/day cap). The balance delta for the
recipient is exactly 0.5 ETH (0x21e0c34e1e8a0ad8e5e → 0x21e13253d42745f8e5e wei).

```

$ curl -s localhost:8790/status
{
  "service": "rtbnxh-faucet",
  "warning": "LOCAL/TESTNET ONLY — the default faucet key is a publicly known dev account. Never fund it with real assets.",
  "rpcUrl": "http://127.0.0.1:8545",
  "chainId": 31337,
  "faucetAddress": "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "faucetBalanceEth": "10000.863018123595072401",
  "dripEth": "0.5",
  "cooldownMs": 86400000,
  "dripsToday": 0,
  "dailyCapDrips": 100,
  "dayUtc": "2026-12-01"
}
$ eth_getBalance ACCOUNT_1 (before drip)
{"jsonrpc":"2.0","id":1,"result":"0x21e0c34e1e8a0ad8e5e"}
$ POST /faucet {address: ACCOUNT_1} — first request
{
  "ok": true,
  "address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  "amountEth": "0.5",
  "txHash": "0x1e993ba643256add17966abfa8361c092c561c9c2d2b7a176fa8f91516807d12",
  "blockNumber": 15,
  "dripsToday": 1,
  "nextAllowedAt": "2026-12-02T22:44:53.107Z"
}
HTTP 200
$ POST /faucet {address: ACCOUNT_1} — second request (must be rate-limited)
{
  "ok": false,
  "error": "address rate-limited",
  "retryAfterSeconds": 86400
}
HTTP 429
$ POST /faucet {address: ACCOUNT_2} — different address, same IP (must be IP rate-limited)
{
  "ok": false,
  "error": "IP rate-limited",
  "retryAfterSeconds": 86400
}
HTTP 429
$ eth_getBalance ACCOUNT_1 (after drip)
{"jsonrpc":"2.0","id":2,"result":"0x21e13253d42745f8e5e"}
```

## Template verification

```
$ cd templates/foundry-template && forge build && forge test -v
Compiling 2 files with Solc 0.8.28 — Compiler run successful!
[PASS] testApproveAndTransferFrom() (gas: 351650)
[PASS] testOverspendReverts() (gas: 29270)
[PASS] testSupplyMintedOnceToDeployer() (gas: 15022)
[PASS] testTransferMovesBalance() (gas: 67301)
Suite result: ok. 4 passed; 0 failed; 0 skipped  (forge 1.10.1)

$ cd templates/hardhat-template && npm install && npx hardhat test
  ExampleToken (RTBNXH hardhat template)
    ✔ mints the whole supply once, to the deployer
    ✔ transfers and enforces balances
    ✔ supports approve + transferFrom
  3 passing
```

(Two template defects were caught and fixed during verification: the
Hardhat config initially omitted the hardhat-ethers plugin require, and
the `revertedWith` assertion needs hardhat-chai-matchers — both are in
the shipped template now.)

## RPC capture

The request/response pairs quoted in README.md's JSON-RPC reference were
captured in the same session against this devnet (eth_chainId →
0x7a69; the inscription receipt → status 0x1, gasUsed 0x94e8 = 38,120;
`PROTOCOL_FEE_BPS()` eth_call → 0xc8 = 200; a WebSocket `newHeads`
subscription delivered block 14).

## Honest limits of this record

- All of it is the **local devnet**: a plain Hardhat EVM standing in for
  the Orbit/Nitro network. It proves application-layer behavior —
  payload formats, SDK correctness, contract flows — and nothing about
  rollup security, sequencer behavior, or L1 posting costs.
- Ownership statements in examples 03–05 rest on the protocol's rules
  applied to the shown transactions; the reference indexer was not part
  of this run (it maintains the same state by replaying these txs).
- The market contracts used in example 05 are **not independently
  audited**; public trading stays gated on that review.

# RTBNXH — Developer Portal

Everything a developer needs to build on **RTBNXH**, the Arbitrum Orbit
inscription network (ETH gas): a JavaScript SDK, runnable examples,
project templates, a testnet faucet, and the network's API references.

> **Network status, stated plainly.** RTBNXH's production chain ID and
> RPC domain are **not final** — they are launch decisions, and this
> documentation never invents them. Every runnable example here targets
> the **local devnet** (`chain/devnet`, chain ID **31337** — Hardhat's
> standard local ID, used as a labeled placeholder). Wherever you see
> `YOUR_CHAIN_ID` / `YOUR_RPC_URL`, substitute the real network's values
> when one exists.

## Quickstart

```bash
# 1. Start the local devnet (chain ID 31337, http://127.0.0.1:8545)
cd chain/devnet && npm install && npm run node

# 2. Install the SDK workspace and run the examples
cd developers && npm install
node examples/01-connect-and-balance.js
node examples/02-inscribe-hello.js        # your first inscription
node examples/03-transfer-inscription.js
node examples/04-deploy-app-token.js      # inscribe app → deploy bound token
node examples/05-market-list-and-buy.js   # escrow marketplace flow

# 3. Need devnet ETH on a fresh address? Run the faucet
node faucet/faucet.js                     # POST :8790/faucet { "address": "0x…" }
```

All five examples were executed against the devnet; their real outputs
(tx hashes, block numbers) are recorded in
[EXAMPLES-VERIFIED.md](EXAMPLES-VERIFIED.md). The guided walkthrough is
[tutorial-first-inscription.md](tutorial-first-inscription.md).

## Network configuration

| Setting | Local devnet (verified) | Real network |
|---|---|---|
| Chain ID | `31337` (`0x7a69`) — placeholder | `YOUR_CHAIN_ID` (TBD at launch) |
| RPC (HTTP) | `http://127.0.0.1:8545` | `YOUR_RPC_URL` |
| RPC (WebSocket) | `ws://127.0.0.1:8545` | same host, `wss://` |
| Native currency | ETH (18 decimals) | ETH |
| Explorer | none locally | Blockscout (URL is a launch decision) |
| Indexer API | `http://localhost:8463` (see below) | deployment-specific |

Adding the local network to MetaMask (or any EIP-3085 wallet): chain ID
31337, RPC `http://127.0.0.1:8545`, currency ETH. The devnet accounts are
Hardhat's publicly known dev accounts — **compromised by design,
DEV-ONLY, never fund them**.

## JavaScript SDK (`sdk/`)

A single CommonJS package on ethers v6. Entry point: `sdk/index.js`.

```js
const { RtbnxhClient, IndexerClient, MarketClient, inscriptions } = require('./sdk');

const client = new RtbnxhClient({ rpcUrl: 'http://127.0.0.1:8545', privateKey: DEV_KEY });
const { inscriptionId } = await client.inscribe('<h1>hi</h1>', { mime: 'text/html' });
```

| Module | What it does |
|---|---|
| `RtbnxhClient` (`sdk/client.js`) | Connect, balances, blocks/txs/receipts, `sendEth`, `inscribe`, `inscribePayload`, `transferInscription`. |
| `inscriptions` (`sdk/inscriptions.js`) | Pure payload builders/parsers: data URIs with the 65,536-byte cap (§3.5) and MIME allowlist (§3.6) enforced, §4.2 transfer calldata, §6.1 collection keys, §9 rtbnxh-20 deploy/mint/transfer-note payloads, and `validateDeployBinding` — client-side §9.2 app-binding checks. `parseDataUri` mirrors the reference indexer's parser. |
| `IndexerClient` (`sdk/indexer.js`) | Typed wrappers for the indexer API below; failures throw `IndexerError` with status + server message. |
| `MarketClient` (`sdk/market.js`) | Deposit / list / buy / cancel / reclaim / withdraw against `InscriptionMarket`, plus a `deploy` helper for local networks. ABI + bytecode: `sdk/abi/InscriptionMarket.json` (exported from the compiled `contracts/market` project). |

Protocol constants (cap, burn address, allowlist, tick pattern) live in
`sdk/constants.js`, each cited to its spec section. One caution encoded
there: the spec marks the RTBNXH **mint address TBD at launch** (§2); the
SDK default is the value the shipped reference indexer and platform use
today, and it is a constructor option, not a constant of the network.

**A note on nonces.** The SDK pins an explicit nonce on every send, read
via a raw `eth_getTransactionCount` at `latest` (`sdk/rpc.js`). ethers
v6's provider resolves `latest` against a polled block cache that lags
on fast automining dev nodes; without the pin, a second send from the
same account can fail `NONCE_EXPIRED`. This was found by running the
examples, and the fix is verified in EXAMPLES-VERIFIED.md.

## JSON-RPC reference

RTBNXH is standard EVM (Arbitrum Nitro): the full Ethereum JSON-RPC
surface applies. The pairs below were **captured live from the local
devnet** during the verification run (values trimmed where noted).

### `eth_chainId`
```json
--> {"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}
<-- {"jsonrpc":"2.0","id":1,"result":"0x7a69"}
```
`0x7a69` = 31337, the devnet placeholder.

### `eth_blockNumber`
```json
--> {"jsonrpc":"2.0","id":2,"method":"eth_blockNumber","params":[]}
<-- {"jsonrpc":"2.0","id":2,"result":"0xc"}
```

### `eth_getBlockByNumber`
```json
--> {"jsonrpc":"2.0","id":3,"method":"eth_getBlockByNumber","params":["0xc",false]}
<-- {"jsonrpc":"2.0","id":3,"result":{"number":"0xc",
     "hash":"0xb8f9aa19f7a3660c6bd83c04a36aa942cbd704f0d0ffc4cf98fab7b6e76078a5",
     "parentHash":"0x43ecc24aec72b9e549bc8b3bed935416ebb9e391b3515bfb25253c4c253c5037",
     "timestamp":"0x6b0f4dbc","gasUsed":"0x7dc6","gasLimit":"0x1c9c380",
     "baseFeePerGas":"0xc2c2e85",
     "transactions":["0x2d517e9e56bd3c3b89c9fec83ae856117fc1b177cfb3790f195117ff7f3c928f"], … }}
```

### `eth_getTransactionByHash` — an inscription transaction
Note `to` = the mint address (§4.1) and `input` = the UTF-8 data URI, hex-encoded.
```json
--> {"jsonrpc":"2.0","id":4,"method":"eth_getTransactionByHash",
     "params":["0xb98bfb8ab977ca00f6b0c531a71d6113946644f992ab5d566de6784c1626d5e2"]}
<-- {"jsonrpc":"2.0","id":4,"result":{"hash":"0xb98bfb…d5e2","blockNumber":"0x2",
     "from":"0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
     "to":"0x0000000000000000000000000000000000004663","value":"0x0",
     "input":"0x646174613a746578742f68746d6c…(data:text/html;name=Hello%20RTBNXH,…)","…":"…"}}
```

### `eth_getTransactionReceipt`
```json
--> {"jsonrpc":"2.0","id":5,"method":"eth_getTransactionReceipt","params":["0xb98bfb…d5e2"]}
<-- {"jsonrpc":"2.0","id":5,"result":{"transactionHash":"0xb98bfb…d5e2","blockNumber":"0x2",
     "status":"0x1","gasUsed":"0x94e8","cumulativeGasUsed":"0x94e8","logs":[], … }}
```
(`gasUsed` 0x94e8 = 38,120 for this 273-byte inscription on the devnet.
Real Nitro prices calldata by L1 posting cost — devnet gas numbers are
local-dev facts, not fee predictions.)

### `eth_getBalance`
```json
--> {"jsonrpc":"2.0","id":6,"method":"eth_getBalance",
     "params":["0x70997970C51812dc3A010C7d01b50e0d17dc79C8","latest"]}
<-- {"jsonrpc":"2.0","id":6,"result":"0x21e0c231e6f68cd0e5e"}
```
(9,999.0099 ETH — the account had just been the buyer in example 05.)

### `eth_estimateGas`
```json
--> {"jsonrpc":"2.0","id":7,"method":"eth_estimateGas",
     "params":[{"from":"0xf39F…2266","to":"0x7099…79C8","value":"0x2386f26fc10000"}]}
<-- {"jsonrpc":"2.0","id":7,"result":"0x5209"}
```

### `eth_call` — reading the market's protocol fee
```json
--> {"jsonrpc":"2.0","id":8,"method":"eth_call",
     "params":[{"to":"0x0165878A594ca255338adfa4d48449f69242Eb8F","data":"0xbe378228"},"latest"]}
<-- {"jsonrpc":"2.0","id":8,"result":"0x0000…00c8"}
```
`0xbe378228` is the `PROTOCOL_FEE_BPS()` selector; the result 0xc8 = 200 bps.

### `eth_sendRawTransaction`
```json
--> {"jsonrpc":"2.0","id":9,"method":"eth_sendRawTransaction","params":["0x01f86e82…7410"]}
<-- {"jsonrpc":"2.0","id":9,"result":"0x1bcc23cdf37306a4d3fcfd50d7bebf113ee12a409143cabcddf8e89c25172637"}
```

### WebSocket subscriptions
The same endpoint accepts WebSocket connections (`ws://127.0.0.1:8545`
locally). Standard `eth_subscribe` types apply — `newHeads`, `logs`
(filter by address/topics, e.g. to watch the market's `Sold` events or
the §4.3 `rtbnxh_protocol_Transfer` topic), and `newPendingTransactions`
(**note:** on a sequencer chain this reflects the node's own relay view,
not a public mempool — see `services/tx-monitor` for the honest model).
Verified locally: a `newHeads` subscription delivered block 14's head
notification during the capture run.

## Indexer API reference

The reference indexer (`indexer/`) is the protocol's derived-state
source of truth. Run it locally:

```bash
cd indexer && node src/cli.js serve --port 8463   # API base: http://localhost:8463
```

(The platform's `CHAIN_CONFIG.indexerApiUrl` points at its own proxied
base — the routes below are identical; set `IndexerClient`'s base URL to
whichever base you actually run.)

| Route | Response |
|---|---|
| `GET /inscriptions?offset=0&limit=50` | `{ total, offset, limit, items[] }` — records in number order (max limit 200). |
| `GET /inscription/:number` | One record plus `transfers[]` (from/to, block, tx, via). 404 `{ error: "no such inscription" }` if absent. |
| `GET /address/:address/inscriptions` | `{ address, total, items[] }` — everything the address currently owns. |
| `GET /content/:number` | Raw payload bytes with the stored MIME type; `x-inscription-number` header set. |
| `GET /stats` | Aggregate chain/index statistics. |

Record shape: `{ number, id, sha256, block, tx_index, creator,
initial_owner, owner, mime, kind, base64, size, content_size, name,
parent, traits, transfers, json_op }`.

## Transaction / bridge tracking API

Canonical-bridge transfers on an Orbit chain are ordinary L1↔L2
messages; the tracker in this tree is the transaction monitor
(`services/tx-monitor/`), whose model is deliberately honest about
sequencer chains (no public mempool; "submitted" covers only txs relayed
through it):

| Route | Description |
|---|---|
| `GET /api/status` | Chain label, RPC URL, chain ID, processed head, RPC head, lag, finalized block + whether finality is RPC-reported or estimated. |
| `GET /api/txs?limit=50` | Recent transactions with lifecycle state: submitted → sequenced → confirmed → finalized (est. flagged). |
| `POST /api/relay` | Body `{ "rawTx": "0x…" }` — submits a pre-signed tx and tracks it through the lifecycle. The service never sees a private key. |

Bridge contract addresses are **deployment outputs** (they exist only
once a rollup is deployed) — they are recorded in `chain/configs/` at
deployment time, never pre-invented here.

## Faucet API

See `faucet/README.md`. Summary: `POST /faucet { "address": "0x…" }`
drips `DRIP_ETH` (default 0.5) with per-address + per-IP cooldowns
(default 24 h) and a global daily cap (default 100). `GET /status`
reports the faucet account, balance, and counters. **Local/testnet
only** — the default key is a publicly known dev account.

## Templates (`templates/`)

| Template | Stack | Verified |
|---|---|---|
| `templates/foundry-template/` | Foundry, dependency-free ERC-20 + bare-forge tests | `forge build` + `forge test` — 4/4 pass |
| `templates/hardhat-template/` | Hardhat + ethers v6 + chai, same ERC-20 source | `npx hardhat test` — 3/3 pass |

Both templates repeat the project's core discipline (supply minted once,
no mint function) and explain the difference between an ERC-20 contract
and an rtbnxh-20 inscription token.

## Contract verification

Contracts are verified against the network's **Blockscout** instance
once a real network exists (its URL is a launch decision — not invented
here). The commands, when it does:

```bash
# Foundry
forge verify-contract <address> src/YourContract.sol:YourContract \
  --verifier blockscout --verifier-url <BLOCKSCOUT_URL>/api/
# Hardhat (with the Blockscout chain config in hardhat.config.js)
npx hardhat verify --network rtbnxh <address>
```

Locally, the compiled artifacts in `contracts/` and `contracts/market/`
(`artifacts/`, gitignored) plus the SDK's exported
`sdk/abi/InscriptionMarket.json` are the byte-level reference.

## Examples index

| Script | Demonstrates |
|---|---|
| `examples/01-connect-and-balance.js` | Connect, chain ID, balances, `eth_estimateGas`, send ETH. |
| `examples/02-inscribe-hello.js` | Inscribe an HTML app (§3), read it back, the 65 KB cap rejecting an oversized payload. |
| `examples/03-transfer-inscription.js` | §4.2 transfer: calldata = exactly the 32-byte ID. |
| `examples/04-deploy-app-token.js` | §9.2 end-to-end: inscribe app → build deploy → validate binding (9 checks) → inscribe deploy; plus the unbound-deploy negative control. |
| `examples/05-market-list-and-buy.js` | Deploy `InscriptionMarket` locally; deposit → list → buy; the 1 ETH sale splitting 0.88 / 0.10 / 0.02 on-chain; withdraw. |

# RTBNXH — Local Activation Report

**Date:** 2026-12-01 (~22:42–22:45 UTC)
**Label: LOCAL SIMULATION / development network.** This instance is an Anvil
node standing in as the local RTBNXH development chain. It is **NOT** a Nitro
node, **NOT** a public testnet, and **NOT** an independently deployed Orbit
rollup. The Nitro path is assessed separately in
[`docs/deployment-readiness.md`](../../docs/deployment-readiness.md).

## Instance

| Item | Value |
|---|---|
| Software | Anvil 1.10.1 (Foundry) |
| RPC endpoint | `http://127.0.0.1:8547` |
| WebSocket endpoint | `ws://127.0.0.1:8547` |
| Chain ID | **31337 — LOCAL PLACEHOLDER** (the tree's established local value; not a registered/final chain ID) |
| Block time | 1 s |
| State file | `chain/local-activation/state/anvil-state.json` (dump interval 5 s, dump on exit) |
| Start script | `chain/local-activation/start-anvil.sh` |
| Start command (exact) | `anvil --host 127.0.0.1 --port 8547 --chain-id 31337 --block-time 1 --accounts 10 --balance 10000 --state <workdir>/state/anvil-state.json --state-interval 5` |
| Running process | PID 23607 (after the restart test below), launched via `nohup` |

Port 8547 was used deliberately: other agents use 8545 intermittently.

### Step 1 verification

- `eth_chainId` → **31337** ✓
- `eth_blockNumber` advanced **15 → 18** over 3 s (1 s block time) ✓
- WebSocket `eth_subscribe` / `newHeads` delivered blocks **19, 20, 21**
  (script: `ws-test.mjs` in this directory) ✓

## Test wallets (DEV-ONLY)

Anvil's built-in accounts are publicly known and funded only on this local
instance. **DEV-ONLY — never use these keys anywhere else.**

| Wallet | Address | Role in this battery |
|---|---|---|
| #1 | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | Test wallet A (also genesis multisig stand-in) |
| #2 | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` | Test wallet B (also ecosystem beneficiary stand-in) |

Deployer was account #0 (`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`).
Genesis stand-ins mirror `contracts/scripts/deploy.js`: multisig = #1,
beneficiaries ecosystem/treasury/community/grants/founder = #2/#3/#4/#5/#6,
liquidity wallet = #7 (`0x14dC79964da2C08b23698B3D3cc7Ca32193d9955`).

## Step 3 — transaction battery

### 3a. Balance checks
Both wallets: **10,000 ETH** (10000000000000000000000 wei) before the battery. ✓

### 3b. ETH transfer, Wallet #1 → Wallet #2, 0.5 ETH

| Field | Value |
|---|---|
| Tx hash | `0x34ebd03ba07bc1aa1498b0204ed4035d08dcca8c65b5245a7a1bb5c92c86db38` |
| Block | 26 |
| Gas used | 21,000 |
| Status | 1 (success) |
| Balances after | #1: 9,999.499999254546305 ETH · #2: 10,000.5 ETH | ✓ |

### 3c. Governance token genesis rehearsal (full)

**Tooling note:** executed with `forge create` + `cast`, *not* the Hardhat
deploy script, because `contracts/hardhat.config.js` hardcodes the
`rtbnxhLocal` network URL to port 8545 and this instance runs on 8547. The
procedure mirrors `contracts/scripts/deploy.js` exactly — same deployment
order, same vesting schedules, same stand-in assignments, same
predicted-address mechanism — and was run from a scratch copy under
`build/contracts/` so no repo source file was modified. Genesis time anchor:
1796165001.

The token's CREATE address was predicted from deployer nonce (start nonce 0,
token at nonce 5) as `0x5FC8d32690cc91D4c39d9d3abcBD16989F875707`; the five
vesting vaults were deployed pointing at that prediction, and the token
landed **exactly** at the predicted address. ✓

| Contract | Address | Tx hash | Block | Gas used |
|---|---|---|---|---|
| VestingVault (Ecosystem) | `0x5FbDB2315678afecb367f032d93F642f64180aa3` | `0x5faa7121ad39ee9e8bf0c5aa45f172726032c55488f693587867ac6bc646c4f8` | 53 | 431,329 |
| VestingVault (Treasury) | `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` | `0xf61e8e3cb37bf39d6555c14017067580e7fc3440c20aecbb34afeb4caaede34b` | 69 | 431,353 |
| VestingVault (Community) | `0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0` | `0xb6bc470d9ef2b7433dccb9b2890b2dcdcca6a599f9cc8d039eb7d1d5c92784cb` | 80 | 431,329 |
| VestingVault (Grants) | `0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9` | `0x6720a1ec7aee22a9e9a46cef18d324d3f47f5ea08fac4b79efc48efe7c129932` | 81 | 431,341 |
| VestingVault (Founder) | `0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9` | `0xa4a2e8485e013edac42eecfaa3359bae2f1851f4a2c22715bca2889fe1b776fc` | 82 | 431,365 |
| **RTBNXH token** | **`0x5FC8d32690cc91D4c39d9d3abcBD16989F875707`** | `0x3264b0ac3600a87bbd06ba17cd8a5da2baafaa618d3c55379700ada933c10dc0` | 91 | 2,054,031 |

Vesting schedules (cliff / linear, from deploy.js): Ecosystem 180 d / 1095 d ·
Treasury 730 d / 1825 d · Community 90 d / 730 d · Grants 180 d / 1095 d ·
Founder 365 d / 1095 d.

**Allocation — verified on-chain, sums to exactly 21,000,000 RTBNXH:**

| Bucket | Share (code constant) | Balance (RTBNXH) | Holder |
|---|---|---|---|
| Ecosystem | 39% | 8,190,000 | Ecosystem vault |
| Treasury reserve | 30% | 6,300,000 | Treasury vault |
| Community & airdrops | 10% | 2,100,000 | Community vault |
| Liquidity | 10% | 2,100,000 | Liquidity wallet (#7) |
| Grants & partners | 10% | 2,100,000 | Grants vault |
| Founder | 1% (`FOUNDER_BPS = 100`) | 210,000 | Founder vault |
| **Total supply** | **100%** | **21,000,000** | — | ✓ |

### 3d. Market contracts (`contracts/market/`, deploy-local parameters)

Treasury and feeToSetter are the deployer address — the OWNER_DECISION
placeholders used by `deploy-local.js`, not real governance addresses.

| Contract | Address | Tx hash | Block | Gas used |
|---|---|---|---|---|
| InscriptionMarket | `0x0165878A594ca255338adfa4d48449f69242Eb8F` | `0xb6f71c945c40a81073752c7aa7f6249bf207d5e5f26e2d26f02c9c32cbbb83e4` | 100 | 928,332 |
| WETH | `0xa513E6E4b8f2a923D98304ec87F64353C4D5C853` | `0xe87d91e5d5a57daf5478b009b792fafad635c2629dd79d80fa04217d6de865da` | 102 | 561,624 |
| RtbnxhFactory | `0x2279B7A0a67DB372996a5FaB50D91eAA73d2eBe6` | `0x427660eb0cd64d1884740d14c8eeb7debefafb5e56c11b30c0ac5212449bc953` | 105 | 2,242,397 |
| RtbnxhRouter | `0x8A791620dd6260079BF849Dc5567aDC3F2FdC318` | `0xc662548d3d0222d4b765e4db465a24345abd28c6861bbbaf9b0720a19af2d2aa` | 114 | 3,678,284 |

`InscriptionMarket.PROTOCOL_FEE_BPS` reads back **200** (2%). ✓

### 3e. Token interaction + governance votes

| Action | Tx hash | Block | Gas used |
|---|---|---|---|
| Liquidity wallet → Wallet #1: 1,000 RTBNXH | `0x0651d81d8e43a204a79431832f8a5b80e7ec7d5fe53697a21746fcad33310cc7` | 121 | 56,339 |
| Wallet #1 → Wallet #2: 250 RTBNXH | `0xee43504c19985b6fb097699c9634f32dc0b64125411bda0bee74caa57abf24d4` | 122 | 56,327 |
| Wallet #1 `delegate(Wallet #1)` | `0xd937051d8ff98534f0507a9e0af70fd1f027061547d4f2d7c51a4d4b71d5f43c` | 123 | 95,644 |

Resulting balances: #1 = **750**, #2 = **250**, liquidity = **2,099,000**
RTBNXH. `getVotes(#1)` = **750 RTBNXH** — voting power reflects the
delegation exactly. ✓

### 3f. Inscription transaction

Payload: a 218-byte data URI (`data:text/html;base64,…`) of a tiny HTML app —
well under the protocol's 65,536-byte cap — sent as calldata from Wallet #1
to the mint-address pattern. The spec's `MINT_ADDRESS` is **TBD at launch**;
locally it is instantiated by the spec's own pattern (zero address with the
chain ID in its final bytes): chain 31337 = `0x7a69`, so
`0x0000000000000000000000000000000000007a69`.

| Field | Value |
|---|---|
| Tx hash | `0xc7f12113f318cf26eda19992167b98b89dde266964ab45157a53619125778543` |
| Block | 135 |
| Gas used | 29,720 |
| Status | 1 (success) |
| Calldata check | `eth_getTransactionByHash` input = **exactly 218 bytes**, byte-for-byte identical to the submitted payload ✓ |

*Discarded first attempt, recorded for honesty:* tx
`0xcb92542d12b3a39fd2d72472ec8a7404524a1bad096d8858593f90487c8c49f3`
(block 129) carried **empty** calldata — my shell pipeline used `xxd`, which
is not installed on this machine, so the hex encoding silently came out
empty. It is not the inscription; the tx above is.

## Step 4 — state survival across restart

| Check | Before restart | After restart |
|---|---|---|
| Block number | 141 | 145 (resumed and advancing; 162 at report time) |
| `totalSupply()` | 21,000,000 RTBNXH | **21,000,000 RTBNXH** ✓ |
| Founder vault balance | 210,000 | 210,000 ✓ |
| `getVotes(#1)` | 750 | 750 ✓ |
| Inscription tx (block 135) | present | still retrievable ✓ |

Procedure: SIGTERM to the Anvil process (state file dumped on exit,
1,009,268 bytes), relaunched via the same `start-anvil.sh` with the same
`--state` path; the chain resumed from the persisted state. **Verdict: PASS.**

## Node status at delivery

The instance is **left running** (PID 23607, `nohup`, RPC/WS on
127.0.0.1:8547). Honest caveat: it persists only while this VM/session stays
up — background processes here are not guaranteed to survive a VM restart or
session teardown. If it is gone, relaunch with
`chain/local-activation/start-anvil.sh`; the persisted state file resumes
the chain at its last dumped block with all contracts and balances intact.

## Files in this directory

- `ACTIVATION-REPORT.md` — this report
- `start-anvil.sh` — exact start command
- `ws-test.mjs` — WebSocket newHeads verification script
- `deploy-genesis.sh` — the scripted form of the genesis rehearsal (see the
  tooling note in §3c: the on-chain run was completed with the same
  forge/cast commands after the script's output capture failed silently
  under `set -o pipefail`; parameters and order are identical)
- `state/anvil-state.json` — persisted chain state
- `logs/` — anvil logs, genesis log
- `build/` — scratch build copies of `contracts/` (repo sources unmodified)

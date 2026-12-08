# RTBNXH — Public Testnet Deployment Package

Deployment state: **DEPLOYED 2026-12-02** — rollup `0x86e6fd033eF46D515861a1fb1568ca12412F4F70` on Arbitrum Sepolia (chain ID **782694**), createRollup tx `0x8ce7e6f99a804b29fa2e97f06572fd9a8a13bb72c93872355ccdaa27ff2fb84a` at parent block 334,611,965. Config re-scoped for the funded amount (validator base stake 1.0 → 0.01 ETH); deployer balance after deployment 0.106138940309872 ETH. Full record: DEPLOYMENT-MANIFEST.md (2026-12-02 addendum, §A1–A7) and `generated/deployment-output.json`. **The network is not yet running: node bring-up needs a real Docker host (owner-held).** The dry-run transcript below is the pre-deployment funding-gate record.

## Topology (owner-confirmed)

| | |
|---|---|
| Architecture | Arbitrum Orbit **L3** (Rollup mode) |
| Parent chain | **Arbitrum Sepolia** (chain ID 421614) |
| Native gas currency | **ETH** (`nativeToken` = zero address — no custom fee token, no fee pricer) |
| Data availability | **Rollup DA**: `DataAvailabilityCommittee: false` — all transaction data is posted to Arbitrum Sepolia. This is the SDK's standard rollup mode for an L3 on an Arbitrum parent; it is deliberately *not* AnyTrust/DAC (no committee trust assumption, higher posting cost). |
| Sequencer / batch poster / validator | All three roles = the deployer address on testnet (see trust note) |
| Owner | Deployer address on testnet (see trust note) |

**Trust note, stated plainly:** on this testnet one address is the chain
owner, the only sequencer, the only batch poster, and the only validator.
That is a single-operator test network, not a decentralized one — the same
honesty rule ADR-001 applies to the mainnet design. **Production must**
separate these roles (multisig owner, distinct poster/staker keys, an
independent validator) before any mainnet step.

## Proposed chain ID: 782694 (PROPOSED — not yet a real chain ID)

- 782694 is the telephone-keypad spelling of RTBNXH (R=7, T=8, B=2, N=6, X=9, H=4).
- Verified **absent** from the chainid.network registry
  (https://chainid.network/chains.json — 2,913 registered chain IDs) on
  2026-12-01. Registry query script output is reproducible:
  `curl -s https://chainid.network/chains.json` and search for `782694`.
- It becomes a real chain ID only when `createRollup` is executed with it.
  Before any public announcement, the ID should also be registered in the
  ethereum-lists/chains registry so wallets and tooling resolve it.

## Versions (installed and validated 2026-12-01)

| Component | Version |
|---|---|
| @arbitrum/chain-sdk | **0.28.0** (installed in this directory) |
| @arbitrum/nitro-contracts (SDK dependency) | ^3.2.0 → RollupCreator **v3.2** |
| ArbOS | **51** (`InitialArbOSVersion: 51`; wasm module root = consensus release 51.1, from the SDK defaults) |
| viem (SDK-bundled) | 1.21.3 |

## Validated configuration (`generated/`)

Produced by `node build-config.js`, which calls the SDK's own
`prepareChainConfig` + `createRollupPrepareDeploymentParamsConfig` against
the live Arbitrum Sepolia RPC — the config in `generated/deployment-params.json`
is the SDK's output, not a hand transcription:

- `chainConfig.arbitrum`: EnableArbOS true, **DataAvailabilityCommittee false**,
  InitialArbOSVersion 51, InitialChainOwner = deployer, MaxCodeSize 24576.
- `confirmPeriodBlocks` **150**, `challengeGracePeriodBlocks` **14400**,
  `minimumAssertionPeriod` **75**, `validatorAfkBlocks` **201600** — the SDK's
  defaults for the Arbitrum Sepolia parent block time.
- `maxDataSize` **104857** (SDK value for an L2 parent).
- `baseStake` **1 ETH**; `stakeToken` = WETH on Arbitrum Sepolia
  (0x980B62Da83eFf3D4576C647993b0c1D7faf17c73) per SDK defaults.
- `nativeToken` = `0x0000000000000000000000000000000000000000` (ETH gas).

## Funding target: 1.5 Sepolia ETH (ESTIMATE)

Parent gas price observed 2026-12-01: ~0.020 gwei (Arbitrum Sepolia RPC).

| Item | Amount | Basis |
|---|---|---|
| Retryable-ticket call value paid with createRollup | 0.125 ETH | SDK default estimate (`createRollupGetRetryablesFeesWithDefaults`). Its live estimate path requires a funded account, so at zero balance the SDK falls back to this default — recorded as an estimate, not a measurement. |
| createRollup transaction gas | 0.010 ETH | Allowance. At ~0.02 gwei this covers ~500M gas — far above any plausible createRollup consumption on an L2 parent. (Two direct eth_estimateGas attempts failed against the zero-balance account / encoder shape; the allowance replaces a measurement, and is labeled as such.) |
| Validator base stake | 1.000 ETH | `baseStake` from the validated config; denominated in the WETH stake token; locked while the staker is active, recoverable on withdrawal. |
| Batch-poster operating buffer | 0.250 ETH | Ongoing batch posting to Arbitrum Sepolia at testnet gas prices. |
| Sequencer/ops + contingency | 0.115 ETH | Retryable redemptions, config updates, mistakes. |
| **Total** | **1.500 Sepolia ETH** | Fund the deployer to at least this before running `--execute`. |

## Dry-run proof (the gate works)

```
$ node deploy-testnet.js --dry-run
RTBNXH testnet deployment — mode: DRY-RUN (no submission)
✓ config loaded: proposed chain ID 782694, parent 421614
✓ parent RPC reachable: Arbitrum Sepolia, gas price 0.020016 gwei
  deployer 0xf2ccf8C2c715Ad0e147745F9Cc8a36e7dCf836C5
  balance:  0 Sepolia ETH
  required: 1.5 Sepolia ETH (funding target, estimate)
✗ FUNDING GATE: balance is short by 1.5 Sepolia ETH. Refusing to proceed.
(exit code 2)
```

## Remaining prerequisites (in order)

1. **Owner go** for the testnet deployment itself.
2. **Fund the deployer** `0xf2ccf8C2c715Ad0e147745F9Cc8a36e7dCf836C5` with
   **≥ 1.5 Sepolia ETH on Arbitrum Sepolia** (faucet or bridge from Sepolia L1).
3. **A Docker host** to run the Nitro node (this VM has no Docker; the node
   config is generated by the deployment script for that host).
4. The deployer's private key available **in the environment only**
   (`DEPLOYER_PRIVATE_KEY`) at execution time — never in a file or the repo.

## Execution + post-deployment steps (in order)

1. `DEPLOYER_PRIVATE_KEY=… node deploy-testnet.js --execute`
   → captures the createRollup tx hash + core contracts into
   `generated/deployment-output.json` and generates the Nitro node config
   into `generated/node-config/`.
2. Start the Nitro node on the Docker host with that config (sequencer +
   batch poster + staker roles); confirm block production and batch posting
   to Arbitrum Sepolia.
3. Point Blockscout (infrastructure stack) at the node RPC; verify the
   genesis block and the first transactions render.
4. Point the reference indexer at the node under a **new chain namespace**
   (chain ID 782694) — Robinhood Chain reference records stay untouched and
   separate.
5. Point the platform + tx-monitor at the testnet RPC (config values only).
6. Register chain ID 782694 in ethereum-lists/chains; publish the RPC +
   explorer endpoints in the repo README.

## Files

- `build-config.js` — builds + validates the config with SDK helpers (dry-run; submits nothing).
- `deploy-testnet.js` — gated deployment script (dry-run default; `--execute` required to submit; key from env only).
- `generated/chain-config.json`, `generated/deployment-params.json`, `generated/validation-report.json` — SDK-produced configuration + the live parent-chain observations it was built against.

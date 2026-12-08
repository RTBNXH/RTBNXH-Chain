# RTBNXH — Public Testnet Deployment Manifest

**Status: NOT DEPLOYED.** This manifest is the owner-reviewable record of
exactly what will be deployed, in what order, at what expected cost, and
what can and cannot be predicted or undone. Deployment is blocked at one
gate only — Gate A, testnet funding (see §10).

Manifest prepared: **2026-12-01** (America/New_York), against Arbitrum
Sepolia block **334,323,799** and parent gas price **0.02 gwei** observed
live at preparation time.

---

## 1. Network identity

| Item | Value |
|---|---|
| Network name | **RTBNXH** (testnet) |
| Architecture | Arbitrum Orbit **L3**, Rollup mode (data posted to the parent; `DataAvailabilityCommittee: false` — not AnyTrust) |
| Parent network | **Arbitrum Sepolia**, chain ID **421614**, RPC `https://sepolia-rollup.arbitrum.io/rpc` |
| Proposed chain ID | **782694** (see evidence below) |
| Native gas currency | **ETH** (`nativeToken` = zero address; no custom fee token, no fee pricer) |
| ArbOS | **51** (wasm module root `0xc2c02df5…e14c`, consensus release 51.1) |
| RollupCreator | **v3.2** (@arbitrum/nitro-contracts ^3.2.0), contract `0xF5962AD061A1aD6F38F340F5b267b3593cC1Cd7B` on Arbitrum Sepolia (address as resolved by @arbitrum/chain-sdk 0.28.0 for parent 421614) |
| Tooling | @arbitrum/chain-sdk **0.28.0**, viem 1.21.3, deployment script `chain/testnet/deploy-testnet.js` |

**Chain ID evidence:** 782694 is the telephone-keypad spelling of RTBNXH
(R=7, T=8, B=2, N=6, X=9, H=4). Verified **absent** from the
chainid.network registry (2,913 registered chain IDs) on 2026-12-01;
reproduce with `curl -s https://chainid.network/chains.json` and search
for `782694`. It is **PROPOSED** — it becomes a real chain ID only when
`createRollup` executes with it, and it should be registered in the
ethereum-lists/chains registry before any public announcement.

**Topology note:** the testnet parent (Arbitrum Sepolia) is the
Phase 4 owner-confirmed target. ADR-001's production recommendation
(Arbitrum One-parent L3) is a production decision — Gate B, §10 — and is
**not** a prerequisite for this testnet deployment.

## 2. Deployer verification and funding state

| Item | Value |
|---|---|
| Deployer address | `0xf2ccf8C2c715Ad0e147745F9Cc8a36e7dCf836C5` |
| Key verification | **MATCH** — on 2026-12-01 the address was re-derived locally from the deployer key file (`~/.config/rtbnxh/testnet-deployer.txt`, mode 600, held outside the repository) and equals the configured deployer exactly. The key itself is never printed, logged, copied, or committed; at execution it is supplied only via the `DEPLOYER_PRIVATE_KEY` environment variable, and `deploy-testnet.js` re-checks the key↔address match before submitting (Gate 4 in the script). |
| Roles held by deployer (testnet) | Chain owner, initial chain owner, batch poster, validator, loser-stake escrow. **Single-operator testnet** — stated plainly: this is not a decentralized configuration. Production must separate these roles (multisig owner, distinct poster/staker keys, independent validator). |
| Balance at manifest time | **0 Sepolia ETH** (queried live from the parent RPC at block 334,323,799) |
| Funding requirement | **1.5 Sepolia ETH** (estimate — breakdown below) |
| **Shortfall** | **1.5 Sepolia ETH** — the deployment script's funding gate refuses to proceed below the target (proven in dry-run, exit code 2) |

Funding target breakdown (all figures estimates, from `chain/testnet/README.md`):

| Item | Amount | Basis |
|---|---|---|
| Retryable-ticket call value paid with createRollup | 0.125 ETH | SDK default estimate (`createRollupGetRetryablesFeesWithDefaults`); the live-estimate path requires a funded account, so at zero balance the SDK falls back to this default — an estimate, not a measurement |
| createRollup transaction gas | 0.010 ETH | Allowance; at ~0.02 gwei this covers ~500M gas, far above plausible consumption on an L2 parent. (Direct `eth_estimateGas` against the zero-balance account fails on insufficient funds, so no measured figure exists yet.) |
| Validator base stake | 1.000 ETH | `baseStake` from the validated config; denominated in WETH on Arbitrum Sepolia (`0x980B62Da83eFf3D4576C647993b0c1D7faf17c73`); **locked** while the staker is active, recoverable on stake withdrawal |
| Batch-poster operating buffer | 0.250 ETH | Ongoing batch posting to Arbitrum Sepolia at testnet gas prices |
| Sequencer/ops + contingency | 0.115 ETH | Retryable redemptions, config updates, mistakes |
| **Total** | **1.500 Sepolia ETH** | |

## 3. Deployment contract list

A single `createRollup` transaction on Arbitrum Sepolia deploys and wires
the complete core contract set (nitro-contracts 3.2, via the RollupCreator
above). The SDK returns these as its `CoreContracts` record:

| Contract | Role |
|---|---|
| **Rollup** (RollupProxy → RollupAdmin/RollupUser logic) | The rollup's core state machine: assertions, staking, challenges. Address **predicted** — see §6 |
| **Bridge** | Parent-side escrow and message passing for the rollup |
| **Inbox** | Accepts user messages / deposits destined for RTBNXH |
| **Outbox** | Releases L2→L1 messages (withdrawals) after finality |
| **SequencerInbox** | Receives sequencer batches posted to the parent |
| **RollupEventInbox** | Carries rollup events into the L2 |
| **ChallengeManager** (EdgeChallengeManager) | Fraud-proof challenge game over assertions |
| **AdminProxy** (ProxyAdmin) | Administers the bridge-contract proxies; ownership passes to the UpgradeExecutor |
| **UpgradeExecutor** | Becomes rollup owner at the end of `createRollup` (governs future upgrades) |
| **ValidatorUtils** | Helper contract for validator operations |
| **ValidatorWalletCreator** | Creates validator wallets for stakers |

Also inside the same transaction: a ProxyAdmin is created, batch poster
and validator sets are initialized to the deployer, rollup ownership is
transferred to the UpgradeExecutor, and — because
`deployFactoriesToL2: true` — the standard L2 factory contracts are
deployed to RTBNXH itself via retryable tickets (funded by the 0.125 ETH
call value in §2).

**Follow-on deployments — NOT part of createRollup, separate later steps:**

| Step | When |
|---|---|
| Token bridge gateways (standard ERC-20 / WETH / custom gateways + router) | Separate deployment after the rollup exists and its node is running; required before any bridged-token use |
| RTBNXH governance token + vesting vaults (on RTBNXH itself) | After the chain is live; **mainnet token issuance is Gate D** and is not authorized by this manifest |
| Application Registry contract | After the chain is live (local deployment already proven) |
| Blockscout, reference indexer (new 782694 namespace), platform, tx-monitor, ops-center wiring | Service integration steps, §9 — no contracts |

## 4. Expected transactions, in sequence

| # | Transaction | From → To | Value / gas | Estimate basis |
|---|---|---|---|---|
| 1 | **`createRollup(deployParams)`** — deploys everything in §3 | Deployer → RollupCreator `0xF5962A…Cd7B` | **Value 0.125 ETH** (retryable tickets for L2 factory deployment); gas covered by the 0.010 ETH allowance at ~0.02 gwei | Value: SDK default estimate (§2). Gas: allowance, not a measurement |
| 2 | Node configuration generation (`prepareNodeConfig`) | Off-chain — no transaction | — | Produces `generated/node-config/` for the Docker host |
| 3 | Stake funding: deployer stakes **1.0 ETH** (as WETH stake token) on the Rollup to activate the validator | Deployer → Rollup | 1.0 ETH locked | Exact `baseStake` from the validated config; performed by the node's staker role on first start |
| 4 | Batch-poster funding: the poster wallet is the deployer itself on testnet, so no separate transfer occurs; the 0.250 ETH buffer is simply part of the deployer balance the poster draws down | — | 0.250 ETH reserved in balance | Operating estimate |
| 5 | First sequencer batch + first assertion | Node → SequencerInbox / Rollup | Parent gas from the buffer | Occurs automatically once the node runs (**host-gated**, §9) |

No other transactions are part of this deployment. If transaction 1
fails, its status and receipt are investigated before any resubmission —
the script is run once, manually, under observation.

## 5. Key configuration parameters (SDK-validated)

From `generated/deployment-params.json` / `generated/validation-report.json`
(produced by the SDK's own `prepareChainConfig` +
`createRollupPrepareDeploymentParamsConfig` against the live parent RPC —
not hand-transcribed):

| Parameter | Value | Timing note (parent blocks ≈ 0.25 s on Arbitrum Sepolia; wall-clock figures approximate) |
|---|---|---|
| `confirmPeriodBlocks` | 150 | ≈ 40 s before an assertion can confirm, absent a challenge |
| `challengeGracePeriodBlocks` | 14,400 | ≈ 1 h grace in the challenge game |
| `minimumAssertionPeriod` | 75 | ≈ 20 s minimum between assertions |
| `validatorAfkBlocks` | 201,600 | ≈ 14 h before an inactive validator is treated as AFK |
| `baseStake` | 1 ETH (WETH) | See §2/§4 |
| `maxDataSize` | 104,857 | SDK value for an L2 parent |
| Sequencer inbox max time variation | delay 28,800 blocks / 345,600 s; future 300 blocks / 3,600 s | Bounds on forced-inclusion delay |
| `loserStakeEscrow` | Deployer | Losing challengers' stakes escrow to the deployer on testnet |
| Batch posters | [deployer] | Testnet consolidation — §2 trust note |
| Validators | [deployer] | Testnet consolidation — §2 trust note |

End-to-end withdrawal finality on this testnet (happy path): assertion
posted → `confirmPeriodBlocks` (150) + challenge grace (14,400) elapse →
Outbox execution. ≈ **1–1.5 hours** at testnet parent block times. This
is a testnet-parameter figure, **not** the production figure.

## 6. Expected contract addresses

**Predicted — Rollup: `0xe846fd11F3f0F99049D0851f490237405b2CB23D`**

Derivation (fully deterministic, reproducible from this repository):

1. In nitro-contracts 3.2, `RollupCreator.createRollup` deploys the
   Rollup as `new RollupProxy{salt: keccak256(abi.encode(deployParams))}()`
   — a **CREATE2** deployment whose salt is the hash of the exact
   deployment parameters.
2. The deployParams were encoded locally with the SDK's own
   `createRollupEncodeFunctionData([paramsWithDefaults], 'v3.2')` from
   the validated `generated/deployment-params.json`. Every field not in
   the saved config is an SDK **constant** default (verified in
   `createRollupDefaults.js`: `maxFeePerGasForRetryables` = 0.1 gwei,
   `feeTokenPricer`/`batchPosterManager`/`customOsp` = zero address) —
   nothing in the encoding depends on live fee-market data. Function
   selector `0x2d12e32c`, salt
   `0x72083ea311aaab7df8901b050d0ebe79d0400dec0941f781fd66634a050e8633`.
3. RollupProxy has **no constructor arguments** (compiled creation code,
   5,204 bytes, from the nitro-contracts 3.2 artifact), so:
   `rollup = CREATE2(RollupCreator 0xF5962A…Cd7B, salt, RollupProxy creation code)`
   = `0xe846fd11F3f0F99049D0851f490237405b2CB23D`.

**Conditions on the prediction:** it holds if execution runs
`deploy-testnet.js` with the saved validated config under SDK 0.28.0.
Any change to the config (chain ID, owner, posters, validators, stake,
periods) changes the salt and therefore the address. At execution, the
address is **confirmed against the `RollupCreated` event** in the
transaction receipt (and the SDK's `createRollupFetchCoreContracts`
record written to `generated/deployment-output.json`) — the event, not
this prediction, is authoritative.

**Determined at execution (not predictable):** Bridge, Inbox, Outbox,
SequencerInbox, RollupEventInbox, ChallengeManager, AdminProxy,
UpgradeExecutor, ValidatorUtils, ValidatorWalletCreator. These are
deployed with plain `CREATE` / template-clone mechanics inside
`createRollup`, so their addresses depend on execution-time contract
nonces. They are read from the `RollupCreated` event and the SDK core-
contracts fetch immediately after the transaction confirms, and recorded
in `generated/deployment-output.json`. No address for any of them is
stated in advance, and none should be trusted from any other source.

## 7. Deployment sequence

1. **Pre-flight (script-enforced gates, in order):** config present →
   parent RPC reachable with chain ID exactly 421614 → deployer balance
   ≥ 1.5 Sepolia ETH → `DEPLOYER_PRIVATE_KEY` (environment only) derives
   the expected deployer address → explicit `--execute` flag. Any failure
   stops the run; dry-run mode performs every check and submits nothing.
2. Submit `createRollup` (transaction 1, §4). Record the tx hash.
3. On confirmation: fetch core contracts via the SDK, verify the Rollup
   address equals the §6 prediction, write
   `generated/deployment-output.json`.
4. Generate the Nitro node configuration (`prepareNodeConfig`) into
   `generated/node-config/`.
5. Hand the node config to the Docker host; start the node (sequencer +
   batch poster + staker roles); the staker posts the 1.0 ETH stake
   (transaction 3, §4).
6. Run the post-deployment verification checklist (§9).
7. Register chain ID 782694 in ethereum-lists/chains; publish RPC and
   explorer endpoints in the repository README.

## 8. Rollback and recovery — what can and cannot be undone

| Situation | Reality |
|---|---|
| **Before** transaction 1 is submitted | Everything is reversible at zero cost: nothing exists on-chain. The dry-run can be repeated indefinitely. |
| `createRollup` submitted and confirmed | **Final.** The rollup exists permanently on Arbitrum Sepolia; there is no undeploy. The core contracts in §3 cannot be deleted. |
| Abandoning the testnet after deployment | Possible at any time by simply stopping the node. Cost of abandonment: the **1.0 ETH base stake stays locked** in the Rollup until the staker follows the stake-withdrawal path (stake reduction/withdrawal is itself subject to the rollup's confirmation rules — treat the stake as sunk for planning purposes). The remaining balance (poster buffer, contingency) is ordinary deployer funds and is never at risk. |
| Node fails to start, or starts wrong | **The contracts are not endangered.** A failed or misconfigured node start costs nothing on-chain; fix the config and restart. Chain state begins at genesis, so a node that never ran has lost nothing. |
| Wrong parameters discovered after deployment | Chain-config parameters owned by the chain owner can be updated through the owner/UpgradeExecutor path where Nitro permits; **chain ID, parent, and native token cannot be changed** — a mistake in those means abandoning and redeploying a new rollup (new chain ID), at the cost of the locked stake. This is why §5 is reproduced from SDK output rather than typed by hand. |
| Deployer key compromise (testnet) | Rotate by transferring rollup ownership (via UpgradeExecutor governance) to a new address; testnet funds only. Production key management (multisig, separate role keys) is a production gate, not solved here. |
| Interrupted deployment (crash between steps 2–5) | Re-run the read-only fetches: the createRollup tx hash determines everything downstream (`createRollupFetchCoreContracts`); node config generation is idempotent and off-chain. **Never resubmit createRollup without first checking whether the original transaction confirmed** — a duplicate deployment would create a second, unintended rollup. |

## 9. Post-deployment verification checklist

Adapted from the Phase 4 §9 end-to-end battery. **[HOST]** marks checks
that require the Docker host (this build VM cannot execute containers —
proven in `docs/deployment-readiness.md`); they cannot be performed
until a host exists, and the testnet must not be called operational
until they pass.

**Immediately after createRollup (no host required):**
- [ ] createRollup tx confirmed on Arbitrum Sepolia; tx hash recorded
- [ ] `RollupCreated` event's rollup address == §6 prediction
- [ ] All §3 core contract addresses recorded in `generated/deployment-output.json`
- [ ] Deployer balance after deployment reconciles with §2 (0.125 ETH value spent + gas)

**Network operation [HOST]:**
- [ ] Nitro node running with the generated config; chain ID reads **782694**
- [ ] Blocks being produced continuously (block height advancing)
- [ ] Batches posting to Arbitrum Sepolia (SequencerInbox activity)
- [ ] First assertion posted; stake active at 1.0 ETH
- [ ] Public RPC answering (`eth_chainId`, `eth_blockNumber`, `eth_getBalance`)

**End-to-end operations [HOST]:**
- [ ] ETH transfer between two test wallets; receipt verified
- [ ] Test contract deployed and called; state read back
- [ ] Governance token test transaction (testnet deployment only — Gate D still governs any mainnet issuance)
- [ ] ORDIHOOD inscription created; read back byte-identical
- [ ] Indexer (782694 namespace) reconstructs the inscription and ownership; restart reproduces identical state
- [ ] Blockscout renders the genesis block and the test transactions [HOST]
- [ ] Platform, tx-monitor, and ops-center pointed at the testnet RPC and showing live data
- [ ] Node restart → recovery with state intact
- [ ] Sequencer-inclusion vs parent-posting vs finality reported separately (a sequencer receipt is **not** finality)
- [ ] First factory inscription: RTBNXH Pocket Drums (OWNER_APPROVED 2026-12-02) — inscribe + register before other apps.

## 10. Approval gates

Per Phase 7.1 §10, the gates are separate, and unrelated production
decisions must not block the testnet deployment:

| Gate | Decision | Status for THIS deployment |
|---|---|---|
| **A. Testnet deployment funding** | Fund the deployer with ≥ 1.5 Sepolia ETH on Arbitrum Sepolia + owner go to execute | **THE ONLY GATE ON THIS DEPLOYMENT — currently OPEN (unfunded).** Balance 0, shortfall 1.5 Sepolia ETH (§2). The owner has offered testnet ETH; once it lands and the go is given, §7 executes. |
| B. Production settlement architecture | ADR-001 ratification (Arbitrum One-parent L3 recommended for production) | **NOT required** for the testnet rollup — the testnet parent (Arbitrum Sepolia) is already owner-confirmed |
| C. Founder allocation | 1% vs 0.5% (code constant `FOUNDER_BPS`) | **NOT required** — no token is issued by this deployment |
| D. Mainnet token issuance | Any mainnet token launch | **NOT required and NOT authorized** by this manifest — nothing here issues a token anywhere |
| E. Production bridge activation | Production bridge / public trading | **NOT required** — the canonical bridge contracts deploy as inert rollup infrastructure; no production bridge activation, liquidity, or trading is part of this deployment |

---

*Sources: `chain/testnet/generated/deployment-params.json`,
`generated/validation-report.json`, `build-config.js`,
`deploy-testnet.js`, `README.md` (this directory);
`docs/architecture.md` (ADR-001); @arbitrum/chain-sdk 0.28.0 and
@arbitrum/nitro-contracts 3.2 sources in `node_modules/`. Every estimate
above is labeled an estimate; the only measured figures are the live
parent-chain observations (block, gas price, balance) and the SDK's own
validated configuration output.*

---

## ADDENDUM — 2026-12-02: re-scoped funding and EXECUTED deployment

**This addendum supersedes the "NOT DEPLOYED" status above and the §2/§5/§6
figures it records.** The RTBNXH public testnet rollup was deployed on
Arbitrum Sepolia on 2026-12-02 (~23:00 EST / 2026-12-03T04:00:13Z) under a
re-scoped funding plan. The original manifest body is preserved unchanged
as the pre-deployment record.

### A1. Funding as executed

| Item | Value |
|---|---|
| Funding received | **0.131 ETH** (Ivan's bridge send, landed 2026-12-02 ~22:37 EST) + **0.1 ETH top-up** (landed 22:59:13 EST, observed live) |
| **Balance at execution** | **0.231 Sepolia ETH** |
| Re-scoped funding target (gate) | **0.2 Sepolia ETH** — breakdown: retryable call value 0.125 (SDK worst-case default) + createRollup gas allowance 0.010 + base-stake reserve 0.010 + batch-poster/ops buffer 0.055 |
| Dry-run at 0.131 ETH | **REFUSED** by the gate — short by 0.069 ETH (exit code 2, nothing submitted). Measured true execution requirement at that moment (SDK prepare-request): call value 0.12844976736 + gas 0.00015365874 = **0.1286034261 ETH** — executable, but it would have consumed the stake reserve and buffer, so the gate's refusal was correct |
| Dry-run at 0.231 ETH | **PASSED** — all gates green, nothing submitted |

### A2. The re-scope (the only configuration change)

`baseStake`: **1 ETH → 0.01 ETH**, set via an explicit parameter to the
SDK's own `createRollupPrepareDeploymentParamsConfig` in `build-config.js`
(the SDK default is 1 ETH; the helper accepts the override and the result
remains SDK-validated). The stake is a parameter of the rollup this
project operates; on a single-operator testnet a minimal stake is
sufficient, and the 1 ETH figure was sized for a 1.5 ETH funding target
the owner superseded with the funding actually sent.

**Proof of scope:** a field-by-field diff of `generated/deployment-params.json`
before vs after regeneration shows **exactly 1 difference in 35 fields** —
`config.baseStake` (`1000000000000000000` → `10000000000000000`). Chain ID
782694, ETH gas, Rollup DA (`DataAvailabilityCommittee: false`), ArbOS 51
wasm root, `stakeToken` (WETH `0x980B62Da83eFf3D4576C647993b0c1D7faf17c73`),
confirm period 150, challenge grace 14,400, minimum assertion period 75,
validator AFK 201,600, `maxDataSize` 104,857, batch posters, validators,
and the chain-config string are all byte-identical. Pre-change files are
preserved as `*.bak-20261202-rescope` beside each changed file.

### A3. Predicted address — old one void, new one confirmed

| | Address / salt |
|---|---|
| OLD config (baseStake 1 ETH) prediction (§6) | Rollup `0xe846fd11F3f0F99049D0851f490237405b2CB23D`, salt `0x72083ea311aaab7df8901b050d0ebe79d0400dec0941f781fd66634a050e8633` — **VOID.** It died with the old config the moment `baseStake` changed; nothing was ever deployed at it |
| NEW config (baseStake 0.01 ETH) prediction | Salt `0x2da66dfa906de1ff0e495c5eae02606995075b571f7b511eafd7a96419655160` → Rollup **`0x86e6fd033eF46D515861a1fb1568ca12412F4F70`** |
| Derivation method validation | Before the re-scope, the §6 method was re-run against the OLD config and reproduced §6 exactly (selector `0x2d12e32c`, salt `0x72083ea3…`, RollupCreator `0xF5962A…Cd7B`, RollupProxy creation code 5,204 bytes, predicted `0xe846fd11…`) — the method is proven, not assumed |
| **Deployed rollup (authoritative)** | **`0x86e6fd033eF46D515861a1fb1568ca12412F4F70`** — read from the `RollupCreated` event (emitted by RollupCreator `0xF5962AD061A1aD6F38F340F5b267b3593cC1Cd7B`) and independently decoded from the receipt; **equals the new prediction exactly** |

### A4. Execution record

| Item | Value |
|---|---|
| First attempt | FAILED **before submission**: `deploy-testnet.js` called `sdk.createRollup` with a wallet-client argument shape that SDK 0.28.0 does not accept (0.28 takes `{ params, account, parentChainPublicClient }` and signs via the account object), so the SDK threw `Cannot read properties of undefined (reading 'address')` during request preparation. **Proof nothing was submitted: deployer nonce remained 0 and the balance was untouched (0.231 ETH).** The script's execution block was corrected to the real 0.28 API (documented inline in `deploy-testnet.js`) and the dry-run re-passed before the successful run. The createRollup parameters — and therefore the CREATE2 salt and predicted address — are unaffected by who signs or how the request is transported |
| **createRollup tx** | **`0x8ce7e6f99a804b29fa2e97f06572fd9a8a13bb72c93872355ccdaa27ff2fb84a`** (https://sepolia.arbiscan.io/tx/0x8ce7e6f99a804b29fa2e97f06572fd9a8a13bb72c93872355ccdaa27ff2fb84a) |
| Status | **success** (receipt fetched and decoded independently of the deployment script) |
| Parent block | **334,611,965** |
| Tx value (retryable call value, SDK live-computed) | 0.128449767394608 ETH |
| Gas used | 7,621,283 units at 0.020016 gwei ≈ 0.00015256 ETH |
| Reconciliation | 0.231 − value − gas ≠ ending balance: the RollupCreator **refunded ≈ 0.00374126 ETH** of unused retryable value inside the same transaction (retained ≈ 0.12470850 ETH). Ending deployer balance: **0.106138940309872 ETH** — books balance to the wei |
| Key handling | `DEPLOYER_PRIVATE_KEY` supplied via environment only, extracted in memory from `~/.config/rtbnxh/testnet-deployer.txt`; never printed, logged, or written to any file. The script's Gate 4 re-verified key↔address before submission. Batch-poster/validator keys were deliberately NOT passed, so `generated/node-config/node-config.json` contains **no private keys** (those sections are disabled; keys are supplied on the Docker host at bring-up) |

### A5. Core contracts (from the SDK fetch, cross-checked against the event)

| Contract | Address |
|---|---|
| **Rollup** | `0x86e6fd033eF46D515861a1fb1568ca12412F4F70` |
| Bridge | `0x3495b50c72c136e6AfFc0d7A139650f1c8247245` |
| Inbox | `0xC0dAD9D4436b496c1C1cAb2D671a56d136120278` |
| Outbox | `0x04cF44cdDCd1400cc775272cd93554C3DbF526f6` |
| SequencerInbox | `0x863B38CB0FFe51267e501afEb84f1495858e1d90` |
| RollupEventInbox | `0x01553A98D8E4efc3E23DFbeD65eBf6bFdfcA8F20` |
| ChallengeManager | `0x14e6d9DDacBc51b686a5AA27234233a08Bc2629c` |
| AdminProxy | `0x45c318B3bf4458DBCab9ee82D7a06A9f343236f9` |
| UpgradeExecutor | `0xc8169336e13Dd6097163b03Aa7461EeE37E3a16e` |
| ValidatorUtils | *(not returned by the SDK 0.28 core-contracts record; determinable from the Rollup if ever needed — not fabricated here)* |
| ValidatorWalletCreator | `0xB7FE37712e46F28C8f22Ec4bAA33A09fb8B52BD0` |
| Native token | ETH (`0x0000000000000000000000000000000000000000`) |

Recorded in `generated/deployment-output.json` (deployedAt
2026-12-03T04:00:13.038Z, chainId 782694, deployedAtBlockNumber 334611965).

### A6. §9 checklist — post-deployment state

No-host checks: **all four PASS** (tx confirmed + hash recorded;
`RollupCreated` rollup == prediction; core contracts recorded;
balance reconciled). All **[HOST]** checks remain open and the testnet
must not be called operational until they pass: the Nitro node has not
been started (no Docker host — Gate: owner-held), so no blocks are being
produced yet, the 0.01 ETH stake has not been posted (it is posted by the
node's staker role at first start, §4 tx 3), and chain ID 782694 exists
as deployed rollup configuration, not yet as a running network.

### A7. Remaining gates after this addendum

- **Node bring-up — the next gate.** Needs a real Docker host (owner has
  HELD the host decision; the verified pick on record is Contabo Cloud
  VPS 8). Node config is ready at `generated/node-config/node-config.json`
  (poster/validator key sections to be filled on the host).
- **Publication of the updated testnet package** (this addendum, the
  re-scoped scripts, `generated/deployment-output.json`) to GitHub is a
  separate owner-gated step — nothing was pushed by this run.
- Gates B–E (§10) are unchanged: none was required for this deployment
  and none has been decided by it.

# RTBNXH Governance Token Contracts

The governance-token contracts for RTBNXH (an Arbitrum Orbit chain): the
**RTBNXH token** — an ERC20Votes governance token deployed ON the RTBNXH
chain itself at chain genesis — and the **VestingVault** that locks each
allocation bucket at genesis. The chain's native gas currency is **ETH**;
this token is not the gas token and plays no role in fee payment. Its job
is governance: delegation and vote checkpoints from block one.

Built and tested 2026-12-01. **Nothing here has been deployed to any live
network.** Tests run on Hardhat's local in-process test chain; the genesis
rehearsal runs against the local RTBNXH-parameter devnet in
`../chain/devnet` (chain ID 31337 — a local placeholder, not the final
chain ID).

## Contracts

| File | What it is |
|---|---|
| `src/RTBNXH.sol` | ERC20 + ERC20Permit + ERC20Votes. Mints the full supply once, in its constructor, into the six buckets. No mint function, no owner, no upgrade path. |
| `src/VestingVault.sol` | Cliff + linear vesting lock for one bucket. Immutable beneficiary/owner/schedule. The only way out is `release()`, which pays the vested amount to the beneficiary — callable by anyone, payable to no one else. |
| `src/variants/RTBNXH_Founder50.sol` | **Generated** by `scripts/gen-variant.mjs` from `RTBNXH.sol` on every test run — identical except `FOUNDER_BPS = 50`. Exists so the 0.5% founder case is tested against the real one-line change. Do not edit by hand. |
| `scripts/deploy.js` | Genesis deployment rehearsal (see below). |
| `test/rtbnxh.test.js` | 20-test Hardhat suite (primary). |
| `test-foundry/RTBNXH.t.sol` | Foundry port of the suite: the same 20 assertions in Solidity (vesting asserted exactly, via `vm.warp`). |
| `foundry.toml` | Foundry profile — secondary toolchain, shares `src/`, outputs to `forge-out/` so it never clobbers Hardhat's `artifacts/`. |

## Design decisions

1. **Mint-once, no mint function (research Option A).** The full 21,000,000
   RTBNXH is minted in the token's constructor and that is all that can ever
   exist. The cap is enforced by the *absence of code* that could raise it —
   there is no `mint`, no owner, no proxy, no admin. Verified by tests that
   scan the deployed ABI and probe a foreign `mint` interface (the call fails;
   supply is unchanged).
2. **ERC20Votes from genesis.** Governance checkpoints (delegation,
   `getPastVotes`, `getPastTotalSupply`) exist from block one, so Phase-2
   token governance (OpenZeppelin Governor + timelock) needs no token
   migration later. Votes activate only on explicit delegation, per the
   standard.
3. **Every bucket except Liquidity is locked in a VestingVault.** Liquidity
   (10%) is minted to a plain wallet because it must be deployable into DEX
   pools at launch. All other buckets — including the founder's — are minted
   directly into vaults at genesis and can only leave on schedule.
4. **The vault's owner has no power over funds.** The multisig `owner` is
   recorded for oversight/governance only. There is no withdrawal, sweep,
   pause, redirect, or acceleration function for anyone — owner included.
   `release()` is permissionless but pays only the beneficiary, only the
   vested amount.
5. **Treasury reserve reuses VestingVault** with a long cliff (24 months) and
   slow linear release (60 months) as its timelock-style lock — one audited
   code path instead of two.
6. **Default vesting schedules** (deployment parameters in `scripts/deploy.js`,
   changeable before a real genesis): Founder 12-mo cliff + 36-mo linear ·
   Treasury 24-mo cliff + 60-mo linear · Ecosystem 6-mo cliff + 36-mo linear ·
   Community 3-mo cliff + 24-mo linear · Grants 6-mo cliff + 36-mo linear.

## The allocation, and DeWayn's one-line decision

| Bucket | Share | Tokens | Held by |
|---|---|---|---|
| Ecosystem | 39% | 8,190,000 | VestingVault |
| Treasury reserve | 30% | 6,300,000 | VestingVault (long cliff) |
| Community & airdrops | 10% | 2,100,000 | VestingVault |
| Liquidity | 10% | 2,100,000 | Wallet |
| Grants & partners | 10% | 2,100,000 | VestingVault |
| Founder | **1%** | **210,000** | VestingVault (12-mo cliff + 36-mo linear) |
| **Total** | **100%** | **21,000,000** | |

**The founder percentage is one constant.** In `src/RTBNXH.sol`:

```solidity
uint256 public constant FOUNDER_BPS = 100; // <-- 100 = 1%, 50 = 0.5%
```

Set it to `50` for the 0.5% allocation (105,000 RTBNXH). The freed 0.5% goes
to Ecosystem **automatically, in code**: `ECOSYSTEM_BPS` is defined as
`10_000 − (all other buckets)`, and the ecosystem bucket is minted the exact
remainder of the supply, so under either setting the six buckets sum to
exactly 21,000,000 to the last wei (both settings are test-proven below).

## Governance-token hygiene (why the token is deliberately boring)

RTBNXH is kept a **plain ERC-20**: exactly 18 decimals, no transfer
fees/taxes, no rebasing, no transfer callbacks/hooks, no proxy indirection.
That is governance hygiene: a governance token's balances are the input to
every vote, and fee-on-transfer, rebasing, or hook logic would make voting
power diverge from plain balances and corrupt the checkpoint accounting
the Governor relies on. `RTBNXH` honors all of that. ERC20Permit (off-chain
signed approvals) and ERC20Votes (internal checkpoint bookkeeping inside
`_update`) add no fees, no rebasing, and no external calls on transfer. Do
not add fee-on-transfer, blacklists, or hook logic in any future revision.

One operational note: tokens held by a VestingVault carry their voting
power at the vault's address, undelegated — i.e. dormant until released.
That is intended at genesis (locked tokens shouldn't swing votes).

## Run it

```bash
npm install
npm test                  # generates the 0.5% variant, compiles, runs 20 tests
forge test                # Foundry port: the same 20 assertions in Solidity
# Genesis rehearsal — start the local RTBNXH devnet first, in another shell:
#   cd ../chain/devnet && npm run node
npm run deploy:local      # rehearsal against that devnet (chain ID 31337)
```

`scripts/deploy.js` runs against the local RTBNXH-parameter devnet
(`--network rtbnxhLocal`, http://127.0.0.1:8545) and **refuses to run on
any chain ID other than 31337**, the local placeholder — the final RTBNXH
chain ID is an owner decision and is not registered. It takes addresses as
parameters via env (`MULTISIG`,
`LIQUIDITY_WALLET`, `BENEFICIARY_ECOSYSTEM`, `BENEFICIARY_TREASURY`,
`BENEFICIARY_COMMUNITY`, `BENEFICIARY_GRANTS`, `BENEFICIARY_FOUNDER`). With
no env set it uses local test signers as stand-ins and says so. It deploys
the five vaults first against the token's predicted CREATE address, then the
token, asserts the prediction and that the buckets sum to exactly 21,000,000,
and prints the allocation table. **Local chain only — no keys, no live
network, no spending.**

## Actual test output (2026-12-01, this machine)

Toolchain note: the primary suite runs on **Hardhat 2.28.6 + ethers v6 +
OpenZeppelin Contracts 5.4.0**, solc 0.8.28, and the same assertions are
ported to **Foundry 1.10.1** (`forge test`, in `test-foundry/`). npm
installs worked; nothing was vendored or hand-rolled — the token and vault
build on real OpenZeppelin code.

```
  RTBNXH token
    genesis allocation — FOUNDER_BPS = 100 (1%)
      ✔ has exactly 21,000,000 total supply at genesis
      ✔ is a plain 18-decimal ERC-20 named RTBNXH
      ✔ mints the exact bucket amounts
      ✔ bucket balances sum to exactly the total supply
      ✔ exposes the allocation constants (ecosystem = 39% at founder 1%)
    genesis allocation — FOUNDER_BPS = 50 (0.5%)
      ✔ founder gets 105,000 and the freed 0.5% goes to Ecosystem
    no mint path exists
      ✔ the deployed ABI contains no mint / burn / owner functions
      ✔ calling mint through a foreign interface fails
      ✔ the contract object exposes no mint method
    ERC20Votes checkpoints
      ✔ delegation activates votes and getPastVotes tracks history

  VestingVault
    ✔ records the schedule and parties immutably
    ✔ vests exactly 0 before and at the cliff
    ✔ release() reverts before the cliff — for beneficiary, owner, anyone
    ✔ vests linearly after the cliff (exact math via vestedAmount)
    ✔ vests the full amount at and after the vesting end
    ✔ release pays the vested amount to the beneficiary — even when a stranger calls it
    ✔ a second immediate release pays only newly-vested seconds — never a double-pay
    ✔ releases the full allocation by the end of the schedule
    ✔ has no withdrawal / sweep / redirect escape hatch in its ABI
    ✔ the owner (multisig) cannot pull tokens out early by any path

  20 passing
```

Deployment rehearsal now targets the local RTBNXH-parameter devnet in
`../chain/devnet`: with that node running (chain ID 31337, the local
placeholder), `npm run deploy:local` deployed the five vaults and the
token, the token landing exactly at its predicted address `0xa513…C853`,
and the assertion *"buckets sum to exactly 21,000,000 RTBNXH"* passing.
The deploy script refuses to run on any chain ID other than 31337.

Foundry port (`forge test`): **20 passed, 0 failed** — the same 20
assertions in Solidity. One porting note: the votes-history test rolls the
block number between delegation and transfer, because Foundry keeps a
single block number across calls while Hardhat mines one per transaction;
without the roll, the transfer rewrites the same block's votes checkpoint
(correct ERC20Votes behavior, different harness semantics). Vesting
releases are asserted to the wei in the Foundry suite (`vm.warp` is
exact), where the Hardhat suite allows ±3 s of block drift.

### Test-writing note (honesty)

Vesting math is asserted **exactly** through `vestedAmount(timestamp)`, which
takes its timestamp as a parameter. The live `release()` flow tests allow a
±3-second drift tolerance: Hardhat mines each block at +1s, so a release
transaction lands a second past its target timestamp, and at the test-scale
schedule (210 tokens/second of vesting) that is a few hundred tokens on a
105,000-token half-vest — far too small to hide an accounting bug (a
double-pay would be off by ~105,000), and the suite separately proves
cumulative released can never exceed vested.

## Not verified here / next steps

- **Not deployed anywhere live** — by design. A real genesis needs DeWayn's
  founder-% decision (the constant above), real multisig/beneficiary
  addresses, and an independent audit first.
- **Not tested:** a live deployment on RTBNXH itself. That happens at
  chain genesis once the chain itself is stood up (testnet first). Nothing
  about this token touches Orbit's custom-gas-token machinery — gas on
  RTBNXH is ETH, paid in ETH.
- OpenZeppelin Contracts v5.4.0 via npm (`@openzeppelin/contracts`), pinned
  exact in `package.json`.

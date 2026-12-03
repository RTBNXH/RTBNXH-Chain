# RTBNXH — Tokenomics

The RTBNXH token is the chain's **governance token**. It is deployed on
RTBNXH itself at chain genesis. It is **not** the gas token — gas on
RTBNXH is ETH, paid in ETH. Source of truth for everything below:
[`../contracts/`](../contracts/) (`src/RTBNXH.sol`, `src/VestingVault.sol`),
whose README carries the full design rationale and test record.

## Supply

- **21,000,000 RTBNXH, hard cap, minted exactly once** — in the token
  constructor, at genesis. There is no mint function, no owner, and no
  upgrade path: the cap is enforced by the absence of any code that could
  raise it (test-proven three ways: ABI scan, foreign-interface probe,
  contract-object probe).
- ERC20 + ERC20Permit + ERC20Votes: delegation and vote checkpoints exist
  from block one. Plain ERC-20 discipline — exactly 18 decimals, no
  transfer fees, no rebasing, no transfer hooks — because governance
  balances are the input to every vote.

## Allocation

| Bucket | Share | Tokens | Held by |
|---|---|---|---|
| Ecosystem | 39% | 8,190,000 | VestingVault |
| Treasury reserve | 30% | 6,300,000 | VestingVault (long cliff) |
| Community & airdrops | 10% | 2,100,000 | VestingVault |
| Liquidity | 10% | 2,100,000 | Wallet (deployable into pools at launch) |
| Grants & partners | 10% | 2,100,000 | VestingVault |
| Founder | **1%** | **210,000** | VestingVault |
| **Total** | **100%** | **21,000,000** | |

Every bucket except Liquidity is locked in a VestingVault at genesis. The
vault's owner (multisig) has **no power over funds** — no withdrawal,
sweep, pause, redirect, or acceleration exists for anyone. `release()` is
permissionless but pays only the beneficiary, only the vested amount.

## The founder-allocation decision (owner's, still open)

One constant in `src/RTBNXH.sol`:

```solidity
uint256 public constant FOUNDER_BPS = 100; // 100 = 1%, 50 = 0.5%
```

At `50`, the founder bucket is 105,000 and the freed 0.5% routes to
Ecosystem **automatically in code** (`ECOSYSTEM_BPS` is defined as the
remainder, and the ecosystem bucket is minted the exact residue of the
supply), so the six buckets sum to exactly 21,000,000 to the last wei
under either setting. Both settings are covered by the test suites
(the 0.5% variant is generated from the canonical source on every run).

## Default vesting schedules

Deployment parameters in `contracts/scripts/deploy.js`, changeable before
a real genesis: Founder 12-month cliff + 36-month linear · Treasury
24-month cliff + 60-month linear · Ecosystem 6-month cliff + 36-month
linear · Community 3-month cliff + 24-month linear · Grants 6-month
cliff + 36-month linear.

## Status

Test-verified locally (20/20 Hardhat, 20/20 Foundry, genesis rehearsal
against the local devnet with the exact 21,000,000 sum asserted).
**Not deployed to any live network.** A real genesis additionally needs
the owner's founder-% decision, real multisig/beneficiary addresses, and
an independent audit. U.S. legal counsel is required before any airdrop
or public distribution.

# RTBNXH — Phase 5 Mission 4: Contract Fuzz & Invariant Report

**Date:** 2026-12-01 · **Toolchain:** forge 1.10.1, solc 0.8.28, OpenZeppelin Contracts 5.4.0
**Scope:** `contracts/src/RTBNXH.sol`, `contracts/src/VestingVault.sol`,
`contracts/market/src/InscriptionMarket.sol`, `contracts/market/src/amm/*`
**Method:** new Foundry fuzz + invariant suites were ADDED under
`test-foundry/` in both projects. No contract source was modified.

## Verdict

**No contract bugs found.** Every suite passed at full depth:

| Suite | Tests | Depth | Result |
|---|---|---|---|
| Token fuzz (`RTBNXHFuzzTest`) | 7 | 10,000 runs each | ✅ 7/7 |
| VestingVault fuzz (`VestingVaultFuzzTest`) | 4 | 10,000 runs each | ✅ 4/4 |
| Token invariant (`RTBNXHInvariantTest`) | 5 invariants | 128 runs × 64 depth, 8,192 calls, 0 reverts | ✅ 5/5 |
| Market fuzz (`MarketFuzzTest`) | 6 (5 fuzz + 1 unit) | 10,000 runs each | ✅ 6/6 |
| Market invariant (`MarketInvariantTest`) | 3 invariants | 256 runs × 500 depth, 128,000 calls, 0 reverts | ✅ 3/3 |
| AMM fuzz (`AMMFuzzTest`) | 8 | 10,000 runs each | ✅ 8/8 |
| Full contracts regression (pre-existing 20 + new) | 32 | default + invariant 128×64 | ✅ 32/32 |

Three defects were found and fixed **in the new test code itself** during
the exercise (details under "Test-harness defects" below). None was in a
contract; in each case the contract's behavior was the correct one and
the test's assumption was wrong.

## Files added

- `contracts/test-foundry/RTBNXHFuzz.t.sol` — token + vesting fuzz.
- `contracts/test-foundry/RTBNXHInvariant.t.sol` — token invariant suite
  (handler + production-shaped deployment: five `VestingVault`s funded at
  genesis by the token constructor, exactly as `scripts/deploy.js` builds).
- `contracts/market/foundry.toml` — Foundry profile mirroring
  `hardhat.config.js` (solc 0.8.28, optimizer 200, viaIR — the router
  needs viaIR for the same stack reasons Hardhat documents). Requires
  `npm ci` in `contracts/market/` (OpenZeppelin remapping) and the sibling
  `contracts/lib/forge-std` checkout (remapped, `allow_paths` set).
- `contracts/market/test-foundry/MarketFuzz.t.sol`
- `contracts/market/test-foundry/MarketInvariant.t.sol`
- `contracts/market/test-foundry/AMMFuzz.t.sol`

## What was checked

### Token (RTBNXH) — fuzz, 10,000 runs/test

| Test | Guarantee | Mean gas |
|---|---|---|
| `testFuzz_TransferWithinBalanceConserves` | balances move exactly; tracked-set sum == 21M; no balance > supply | 194,158 |
| `testFuzz_TransferAboveBalanceReverts` | reverts with `ERC20InsufficientBalance` carrying exact (sender, balance, needed) | 141,624 |
| `testFuzz_TransferFromNeverExceedsAllowance` | spend > allowance reverts with `ERC20InsufficientAllowance`; spend ≤ allowance moves exactly and decrements the allowance exactly | 124,663 |
| `testFuzz_InfiniteAllowanceIsNotDecremented` | `type(uint256).max` allowance is never decremented | 141,921 |
| `testFuzz_VotesTrackDelegatedBalances` | after random 12-step delegate/transfer sequences, `getVotes(d)` == Σ balances of actors delegating to `d`, for every delegatee; total votes ≤ supply | 1,363,242 |
| `testFuzz_PermitReplayRejected` | a valid EIP-2612 permit sets the exact allowance once; replaying the same signature reverts (nonce consumed) | 217,806 |
| `testFuzz_PermitWrongValueRejected` | a signature over value V cannot be presented for a different value | 142,383 |

### VestingVault — fuzz, 10,000 runs/test

| Test | Guarantee | Mean gas |
|---|---|---|
| `testFuzz_VestedMonotonicBoundedAndZeroBeforeCliff` | `vestedAmount` is monotonic in time, ≤ allocation, 0 before the cliff, == allocation at/after `vestingEnd`, over fuzzed cliff/linear ∈ [0, 1M s] and amounts ∈ [1 wei, 10M ether] | 1,117,412 |
| `testFuzz_ReleaseSequenceNeverExceedsVested` | 10-step warp/release sequences with rotating callers (beneficiary / owner / stranger): `released()` ≤ vested at every step, beneficiary balance == `released()` at every step, owner and stranger balances stay 0; full allocation is out by the end | 2,215,393 |
| `testFuzz_ReleaseAtOrAfterEndPaysFullAllocation` | a stranger's `release()` at/after the end pays the full allocation to the beneficiary only | 1,200,385 |
| `testFuzz_PartialReleasePaysExactlyReleasable` | mid-schedule `release()` pays exactly `releasable()`, or reverts `NothingReleasable` when it is 0 | 1,191,058 |

### Token — invariant (128 runs × 64 calls, 8,192 calls, 0 reverts)

Handler actions: actor transfers, approve+transferFrom, delegations,
time warps + vault releases, block rolls — against the production-shaped
deployment. After every action:

- `invariant_TotalSupplyConstant` — totalSupply == 21,000,000 RTBNXH.
- `invariant_ConservationAcrossTrackedSet` — balances of the closed
  tracked set (5 vaults, liquidity wallet, 4 actors, 5 beneficiaries)
  sum to totalSupply.
- `invariant_NoBalanceExceedsSupply` — every tracked balance ≤ supply.
- `invariant_VaultAccounting` — per vault: `released()` ≤ vested now;
  vault balance + released == genesis bucket amount; beneficiary balance
  == released (beneficiaries are reachable from nowhere else).
- `invariant_VotingPowerBounded` — Σ `getVotes` over actors ≤ supply.

### Market (InscriptionMarket) — fuzz, 10,000 runs/test

| Test | Guarantee | Mean gas |
|---|---|---|
| `testFuzz_SettlementMathExact` | over random prices (1 wei – 10,000 ETH) and royalty bps (0–2500): royalty == ⌊P·bps/10000⌋, fee == ⌊P·200/10000⌋, seller == remainder, the three credits sum to P exactly, market balance == P, custody cleared | 363,857 |
| `testFuzz_RoyaltyAboveCapReverts` | bps ∈ [2501, 65535] reverts at listing with the cap error | 105,433 |
| `testFuzz_BuyWithWrongPaymentReverts` | any payment ≠ price (incl. overpay) reverts | 267,939 |
| `testFuzz_OperationSequenceConservesCustodyAndEth` | 30-step random deposit/list/buy/cancel/reclaim/withdraw sequences against a storage ghost ledger: contract custody matches the ghost ledger for every inscription; market ETH balance == Σ pendingWithdrawals; total ETH across all actors + market + treasury is conserved to the wei | 1,720,397 |
| `test_Reentrancy_MaliciousPayeeCannotDoubleWithdrawOrReenterBuy` | the Hardhat attack test ported verbatim: royalty-recipient `MaliciousPayee` re-entering `withdraw()` and `buy()` from `receive()` fails both, is paid exactly its 1 ETH credit once, target listing untouched | 992,810 (unit) |
| `testFuzz_Reentrancy_MaliciousPayeeFuzzedPrice` | same attack at fuzzed prices (1–100 ETH) at the 2500 bps royalty cap: paid exactly ⌊P·2500/10000⌋, once | 706,956 |

### Market — invariant (256 runs × 500 calls, 128,000 calls, 0 reverts)

Handler royalty recipients are drawn from the actor set so the set of
possible credit-holders is closed. After every action:

- `invariant_MarketBalanceEqualsPendingSum` — market ETH balance ==
  Σ `pendingWithdrawals` over actors + treasury (the task's invariant:
  ETH held == pending withdrawals + listing escrows; listings escrow
  inscriptions, not ETH, so the ETH side is exactly the pending sum).
- `invariant_CustodyMatchesGhostLedger` — held/listed inscriptions have
  `custodianOf` == depositor and an active listing iff listed; delivered
  inscriptions have `custodianOf == 0` and no active listing.
- `invariant_EthConserved` — actors + treasury + market balances sum to
  the dealt total.

### AMM (RtbnxhPair / RtbnxhLibrary) — fuzz, 10,000 runs/test

| Test | Guarantee | Mean gas |
|---|---|---|
| `testFuzz_GetAmountOutMatchesFormula` | output == (in·997·rOut)/(rIn·1000 + in·997) computed independently in the test; output < reserveOut always | 2,008 |
| `testFuzz_GetAmountInRoundTrips` | `getAmountIn(getAmountOut(x))` ≤ x — round-trip never profits | 2,531 |
| `testFuzz_QuoteIsProportional` | `quote` == amountA·reserveB/reserveA | 1,566 |
| `testFuzz_SwapPaysFormulaOutputAndKNeverDecreases` | live pair swaps in both directions pay exactly the formula output; reserve product k after ≥ k before | 617,417 |
| `testFuzz_SwapAboveFormulaOutputReverts` | requesting formula output + 1 wei reverts with `RTBNXH Pair: invariant K violated` | 588,243 |
| `testFuzz_FirstMintLocksMinimumAndMatchesSqrt` | first LP == sqrt(a0·a1) − 1000; 1000 LP locked at `LOCK_ADDRESS`; reserves == deposits | 459,875 |
| `testFuzz_MintBurnSymmetryAndConservation` | burn returns exactly ⌊burn·balance/supply⌋ per token; provider + pair balances sum to the minted totals before and after | 658,168 |
| `testFuzz_SecondMintIsProRata` | second mint == min(add0·supply/r0, add1·supply/r1) | 685,854 |

## Findings

**Contract findings: none.** No fuzz or invariant run produced a
counterexample against any contract guarantee listed above, at the
depths recorded.

### Test-harness defects (found by the runs, fixed in the tests, contracts untouched)

1. **Vesting release-sequence assumption** (low, test-only): the first
   version asserted a final `release()` after the loop always succeeds.
   Counterexample seed `1`: the loop's own warps carried time past the
   vesting end and released everything, so the final call correctly
   reverted `NothingReleasable`. Fixed by tolerating that revert and
   asserting the totals.
2. **AMM dust edges** (low, test-only): with fuzzed seeds near zero,
   (a) a 1-wei swap into a 10¹² pool legitimately prices to 0 output
   (fee + floor), and (b) burning a single LP unit legitimately rounds
   one leg to 0 and the pair correctly reverts
   `insufficient liquidity burned`. Fixed with `vm.assume(output > 0)`
   guards and a ≥1%-of-position burn bound. Both behaviors are the
   contracts working as designed.
3. **viaIR stack depth** (info, test-only): the first version of the
   market sequence test kept its ghost ledger in memory locals and hit a
   solc viaIR stack-too-deep error; the ledger moved to storage (same
   pattern the invariant handler uses) and it compiles and runs clean.

## Honest limits

- Fuzzing samples the input space; it is strong evidence, not a formal
  proof. Depths used: 10,000 runs per fuzz test (the full-depth target);
  invariants at 128×64 (token) and 256×500 (market — forge defaults,
  above the 128×32 floor).
- The market's known design properties are unchanged and out of scope
  for this suite: royalty terms are seller-declared (the contract
  enforces the 2500 cap but cannot verify declarations against the
  collection key on-chain), and an inscription ID whose first 4 bytes
  collide with a market function selector cannot be deposited — both
  documented in `InscriptionMarket.sol` itself.
- Flash swaps (`swap` with callback data) and the pair's protocol-fee
  path (`feeTo` set) were not fuzzed; `feeTo` is unset in every current
  configuration. TWAP accumulators were not fuzzed.
- During this exercise, `node_modules` in the repo tree was provided by
  a temporary symlink to the sibling source trees' installs (same
  OpenZeppelin 5.4.0; contract sources verified byte-identical between
  the trees beforehand). The symlinks were removed afterwards; the
  re-run commands below assume the standard `npm ci` flow.

## Re-run commands

```bash
export PATH="$HOME/.foundry/bin:$PATH"

# Token + vesting (from repo/contracts/)
cd contracts && npm ci   # provides @openzeppelin/contracts for the remapping
forge test --match-path "test-foundry/RTBNXHFuzz.t.sol" --fuzz-runs 10000
FOUNDRY_INVARIANT_RUNS=128 FOUNDRY_INVARIANT_DEPTH=64 \
  forge test --match-path "test-foundry/RTBNXHInvariant.t.sol"
forge test   # full regression incl. the pre-existing 20 Foundry tests

# Market + AMM (from repo/contracts/market/)
cd contracts/market && npm ci
forge test --match-path "test-foundry/MarketFuzz.t.sol" --fuzz-runs 10000
forge test --match-path "test-foundry/AMMFuzz.t.sol" --fuzz-runs 10000
forge test --match-path "test-foundry/MarketInvariant.t.sol"   # defaults: 256 runs × 500 depth
```

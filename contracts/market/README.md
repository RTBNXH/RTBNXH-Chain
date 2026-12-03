# RTBNXH Market Ecosystem Contracts

Escrow marketplace for RTBNXH calldata inscriptions, plus a constant-product
AMM for token trading. Built against the **RTBNXH Inscription Protocol
Specification v1** (`../spec/RTBNXH-INSCRIPTION-PROTOCOL-v1.md`), especially
§4 (ownership & transfers), §6 (collections & royalties) and §8 (marketplace
settlement).

**Status: local testing only. Nothing is deployed to any live network, and
public trading stays gated on independent security review (see
[Launch gating](#launch-gating)).**

## Contracts

| File | What it is |
|---|---|
| `src/InscriptionMarket.sol` | Fixed-price escrow market for inscriptions. ETH settlement, spec §8.2 splits, pull payments. |
| `src/amm/RtbnxhFactory.sol` | Creates/registers AMM pairs (CREATE2, sorted token order). Holds the optional protocol-fee switch (`feeTo`). |
| `src/amm/RtbnxhPair.sol` | Constant-product pool (`x * y = k`), 0.3% swap fee, LP token (ERC-20, the pair itself), cumulative-price TWAP accumulators, flash swaps via callback. |
| `src/amm/RtbnxhRouter.sol` | Liquidity provisioning (optimal-amount trimming), multi-hop swaps, ETH pairs via WETH, deadline + slippage protection on every call. |
| `src/amm/RtbnxhLibrary.sol` | Pricing math and deterministic pair addressing. Swap formula: `out = (in * 997 * reserveOut) / (reserveIn * 1000 + in * 997)`. |
| `src/amm/RtbnxhMath.sol`, `src/amm/UQ112x112.sol` | Integer sqrt/min; UQ112.112 fixed point for the price accumulators. |
| `src/amm/WETH.sol` | Minimal wrapped-ether (deposit mints 1:1, withdraw burns and returns ETH). |
| `src/amm/interfaces.sol` | Factory / pair / callee / WETH interfaces. |
| `src/mocks/` | Test-only contracts (mintable ERC-20; a reentrancy attacker). Never deploy. |

Toolchain mirrors `../contracts/`: Hardhat 2.28.6, ethers 6.16.0,
OpenZeppelin 5.4.0, Solidity 0.8.28. One deviation: `viaIR: true` is enabled
in `hardhat.config.js` because the router's liquidity functions exceed the
legacy codegen stack limit without it. Dependencies are installed locally in
this project's own `node_modules` (`npm install`).

## How the marketplace works

Inscriptions are not tokens — ownership is derived state that indexers
compute from plain transactions (spec §1, §4). The market is built around
that fact:

1. **Deposit = custody.** The seller sends a §4.2 transfer transaction —
   calldata exactly the 32-byte inscription ID, addressed to the market
   contract. Indexers now see the market as the inscription's owner; the
   transaction lands in the contract's `fallback()`, which records the
   sender in `custodianOf`. No function call is involved.
2. **List.** The custodian calls `list(id, price, collectionId, royaltyBps,
   royaltyRecipient)`. Price is in ETH (the native gas currency of RTBNXH).
   One active listing per inscription.
3. **Buy.** The buyer pays **exactly** the price (`buy` reverts on any
   other value). Settlement follows spec §8.2 in one transaction:
   - royalty `= floor(price * royaltyBps / 10000)` → royalty recipient
   - protocol fee `= floor(price * PROTOCOL_FEE_BPS / 10000)` → treasury
   - remainder → seller

   All three are credited as **pull payments** in `pendingWithdrawals`
   (`buy` itself makes no external calls), and the contract emits the
   §4.3 event `rtbnxh_protocol_Transfer(buyer, inscriptionId)`, which is
   how conforming indexers deliver the inscription to the buyer.
4. **Cancel / reclaim.** The seller can cancel an active listing, or
   reclaim an unlisted deposit; both emit the §4.3 event back to the
   seller.
5. **Withdraw.** Each payee calls `withdraw()` to collect their credit
   (checks-effects-interactions + reentrancy guard).

## Trust model — stated honestly

- **Custody is on-chain in this contract, and indexer-mediated.** The
  market "holds" an inscription exactly in the sense above: a §4.2
  transfer made it the owner in indexer state, and its §4.3 events move
  the inscription out. If no conforming indexer is watching, none of this
  is visible anywhere. That is a property of the inscription protocol,
  not something any escrow contract can change.
- **Royalty enforcement exists only inside this escrow** (spec §8.3).
  Peer-to-peer transfers cannot be forced to pay royalties, and nothing
  here pretends otherwise.
- **Declared royalties are seller-declared.** The royalty terms applied to
  a sale are the ones declared at listing time. The contract enforces the
  protocol cap (2500 bps) but *cannot* verify the declaration against the
  collection key inscription on-chain — that data lives in indexer state.
  Indexers/front-ends should flag mismatches (spec §8.2); a future version
  could take royalty terms from an on-chain registry contract if one is
  ever adopted.
- **Known edge:** a deposit is a bare 32-byte-calldata transaction. An
  inscription ID whose first 4 bytes collide with one of the market's
  function selectors would dispatch to that function and revert on ABI
  decoding, so the transfer fails cleanly — nothing is deposited and
  nothing is stuck — but such an inscription cannot be escrowed here
  (~2⁻³² per function per ID). Documented in the contract header too.
- **The AMM is a V2-design implementation, not the Uniswap codebase.** It
  was implemented from the constant-product design (0.3% fee, LP tokens,
  TWAP hooks). It has **not** been independently audited.

## OWNER_DECISION values

| Value | Current setting | Notes |
|---|---|---|
| Protocol fee (`PROTOCOL_FEE_BPS`) | **200 bps (2%)** | Compile-time constant in `InscriptionMarket`. Placeholder for v1 testing; the owner must confirm or change it before any public launch (changing it means redeploying). |
| Treasury address | Constructor argument | Must be the RTBNXH treasury address (expected: treasury multisig) in any real deployment. Immutable after deploy. Local scripts use the deployer as a placeholder. |
| Royalty cap (`MAX_ROYALTY_BPS`) | 2500 bps (25%) | Not an owner choice — it is the protocol maximum from spec §6.1/§8.1. |
| AMM protocol fee (`feeTo`) | Unset (off) | If the factory's `feeTo` is set by `feeToSetter`, pairs mint LP worth 1/6 of sqrt(k) growth to it, per the V2 design. Who `feeToSetter` is, and whether the fee is ever turned on, is an owner decision. |

## Launch gating

Per the owner's directive: **no public trading until the contracts have
been independently reviewed and tested.** Concretely, before any live
deployment or public use:

1. Independent security audit of `InscriptionMarket` and the AMM suite.
2. Owner confirms the OWNER_DECISION values above.
3. Deployment only on explicit owner authorization, to a network the
   owner names.

Until then: local Hardhat network only.

## How the platform UI will call these contracts (Wave B notes)

- **Browse/listings:** read `listings(id)` / `activeListingOf(inscriptionId)`
  directly, or index the `Listed` / `Sold` / `ListingCancelled` events.
  Current inscription ownership always comes from the inscription indexer,
  not from this contract — the market is a custody ledger, not the
  ownership source of truth.
- **Sell flow:** (1) send the §4.2 transfer transaction (to = market
  address, calldata = inscription ID) from the seller's wallet; (2) after
  it confirms, call `list(...)` with royalty terms read from the
  collection record in the indexer. The UI must show both steps.
- **Buy flow:** `buy(listingId)` with `value` exactly equal to the listing
  price; then show the §4.3 delivery via the indexer once the block is
  indexed. Sellers/royalty recipients/treasury collect via `withdraw()`;
  the UI should surface `pendingWithdrawals(address)` as "available to
  withdraw".
- **DEX flow:** standard router calls — `getAmountsOut` for quotes,
  `addLiquidity` / `addLiquidityETH`, `swapExactTokensForTokens`,
  `swapExactTokensForETH`, etc. — with user-set slippage mapped to
  `amountOutMin` / `amountInMax` and a deadline on every call.

## Tests

```
npm install
npx hardhat test
```

**26 passing, 0 failing** (Hardhat local network):

- **InscriptionMarket (14):** custody recorded on deposit; duplicate
  deposit rejected; only the custodian can list; royalty cap enforced;
  sale settlement splits exact to the wei at 10 ETH and at an awkward
  1,000,003-wei price (floor rounding verified); the §4.3 transfer event
  is emitted with the buyer as recipient on sale, and with the seller on
  cancel/reclaim; wrong-value buys revert (over and under); settled
  listings can't be re-bought; non-sellers can't cancel; withdraw pays
  exactly once and reverts when empty; **reentrancy** — a malicious payee
  contract whose `receive()` re-enters `withdraw()` and `buy()` fails
  both re-entries and ends with exactly its credited 1 ETH.
- **AMM (12):** pair creation registered both directions, duplicates and
  identical-token pairs rejected; first deposit mints `sqrt(x*y) − 1000`
  with the minimum locked at the burn address; proportional second
  deposit; off-ratio deposit trimmed to optimal amounts; `removeLiquidity`
  returns the exact pro-rata share (mirrored BigInt math); swap output
  equals the 0.3%-fee formula exactly, for both exact-input and
  exact-output swaps and for ETH pairs in both directions; **k strictly
  increases** across a swap; slippage bound one wei too tight reverts;
  expired deadline reverts.

`npx hardhat run scripts/deploy-local.js` deploys the whole stack to the
in-process local network with placeholder OWNER_DECISION values and prints
the addresses (rehearsal only).

## Honest limits

- No live deployment, no audit, no fuzzing yet. The test suite is
  example-based; property/fuzz coverage (e.g. invariant fuzzing of the
  pair) is recommended before the audit.
- The market supports fixed-price sales only — no offers, auctions, or
  partial bundles in this version.
- Royalties depend on seller declaration (see trust model). The AMM has
  no price oracle consumers yet; the TWAP accumulators exist but nothing
  reads them.
- Pair `MINIMUM_LIQUIDITY` is locked to `0x...dEaD` rather than
  `address(0)` because OpenZeppelin's ERC-20 refuses zero-address mints;
  the economic effect is identical and the deviation is documented in the
  pair contract.

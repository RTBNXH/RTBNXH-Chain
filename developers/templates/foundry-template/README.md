# RTBNXH — Foundry template

A minimal starting point for building contracts on RTBNXH with Foundry:
a dependency-free ERC-20 (`src/ExampleToken.sol`) and tests that run with
bare `forge` — no forge-std download required.

```bash
cd developers/templates/foundry-template
forge build
forge test -v
```

Verified with forge 1.10.1 (see `../../EXAMPLES-VERIFIED.md`).

## Deploy to the local devnet

Start the devnet (`chain/devnet`, `npm run node`), then:

```bash
forge create src/ExampleToken.sol:ExampleToken \
  --rpc-url rtbnxh_local \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
```

That key is Hardhat dev account #0 — **publicly known, DEV-ONLY**. The
devnet's chain ID (31337) is a placeholder, not the production chain ID.

## Notes

- The example mints its whole supply once, in the constructor, with no
  mint function — the same discipline as the real RTBNXH token
  (`contracts/src/RTBNXH.sol`).
- An ERC-20 contract is **not** an rtbnxh-20 inscription token. The
  latter is deployed by inscribing app-bound JSON (protocol spec §9) —
  see `../../tutorial-first-inscription.md` and example 04.
- For the full-featured setup (forge-std, the governance token suite),
  see the main `contracts/` project in this repository.

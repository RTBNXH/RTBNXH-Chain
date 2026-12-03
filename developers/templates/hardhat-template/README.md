# RTBNXH — Hardhat template

A minimal starting point for building contracts on RTBNXH with Hardhat:
the same dependency-free ERC-20 as the Foundry template
(`contracts/ExampleToken.sol`) plus a chai test suite.

```bash
cd developers/templates/hardhat-template
npm install
npx hardhat test
```

## Deploy to the local devnet

Start the devnet (`chain/devnet`, `npm run node`), then:

```bash
npx hardhat run --network rtbnxhLocal scripts/deploy.js
```

(with a `scripts/deploy.js` that deploys via `ethers.getContractFactory`).
The devnet's chain ID (31337) is a placeholder, not the production chain
ID, and its accounts are Hardhat's publicly known dev accounts —
**DEV-ONLY, never fund them**.

## Notes

- The example mints its whole supply once, in the constructor, with no
  mint function — the same discipline as the real RTBNXH token
  (`contracts/src/RTBNXH.sol`).
- An ERC-20 contract is **not** an rtbnxh-20 inscription token. The
  latter is deployed by inscribing app-bound JSON (protocol spec §9) —
  see `../../tutorial-first-inscription.md` and example 04.
- For the ecosystem's production Hardhat projects, see `contracts/` and
  `contracts/market/` in this repository.

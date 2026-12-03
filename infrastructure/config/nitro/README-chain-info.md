# chain-info.json — REQUIRED before first start, not committed with real values

`docker compose up` mounts this directory at `/config` in the Nitro
containers, and the node command passes
`--chain.info-json=["/config/chain-info.json"]`.

`chain-info.json` is an **output of the Arbitrum Orbit rollup deployment**
(the `createRollup` step), not a hand-written config. It contains, per
chain: the chain ID, the rollup contract address on the parent chain, the
chain config (ArbOS version, gas parameters), and the token-bridge /
custom-gas-token addresses where applicable.

Rules:

- Generate it during the authorized testnet/mainnet deployment step and
  copy it here on the host. Never invent its contents — a wrong rollup
  address or chain config makes the node follow a chain that is not ours.
- The settlement parent (Ethereum L2 vs Arbitrum One L3) is an
  **OWNER_DECISION**; it is baked into this file at deployment time, which
  is exactly why the decision can wait until deployment but not past it.
- A throwaway copy for a local throwaway rollup is fine for rehearsal;
  label the file's environment in the deployment log when you place it.
- This file is not a secret (it is published chain metadata), but the
  directory is mounted read-only and the file should still only be placed
  by the operator performing the deployment.

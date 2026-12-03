# Devnet verification record

**Date:** 2026-12-01 · **Environment:** this Linux VM (4 CPU, ~8 GB RAM, 140 GB free disk)

## Environment capability check (actual)

| Tool | Present? |
|---|---|
| Docker / docker-compose | **NO** — `which docker` empty. Arbitrum's `nitro-testnode` (the official local Orbit devnet) requires Docker, so it **cannot run here**. |
| Go | **NO** — Nitro cannot be built from source here either. |
| Foundry (forge/anvil/cast) | **NO** |
| Node.js | YES — v24.22.1 |
| npm / npx | YES |
| Python 3, git, jq | YES |

**Consequence:** the local development network is a Hardhat node (the same
Hardhat 2.28.6 the contracts workstream already uses successfully in this
VM), configured with RTBNXH parameters. It is an application-layer EVM
stand-in only — no settlement, no sequencer, no fraud proofs. The Orbit
deployment itself is prepared as templates in `../configs/`, **not executed**.

## What was run

```bash
cd chain/devnet
npm install --no-audit --no-fund        # added 216 packages, ~19 s, exit 0
npx hardhat node --hostname 127.0.0.1 --port 8545   # started in background
python3 scripts/probe.py
```

## Probe output (verbatim, 2026-12-01)

```
eth_chainId: 0x7a69 (31337)
eth_blockNumber: 0x0 (0)
max-payload tx sent: 0xc4376a216f0da69c9620c74c6ae86c76285ae3ecbb5604b648c48bd3ce3fc954
receipt status: 0x1  gasUsed: 2642440
OK: devnet answers JSON-RPC and a 65,536-byte inscription payload fits in one block.
```

- `eth_chainId` → `0x7a69` = **31337**, the local placeholder chain ID.
- The probe transaction carried exactly **65,536 bytes** of calldata (the
  protocol's `MAX_PAYLOAD_BYTES`) and succeeded with **gasUsed = 2,642,440**.
- **Finding worth knowing:** 2,642,440 is exactly the **EIP-7623 calldata
  floor** (21,000 + 10 gas × 262,144 tokens for 65,536 non-zero bytes). The
  first probe attempt with a 2,000,000 gas budget was rejected by the node
  with `Transaction requires gas floor of 2642440` — the floor, not the
  classic 16 gas/byte calldata cost (~1.05M), is the binding constraint on
  Prague-rules EVMs. Real Nitro/ArbOS prices calldata by L1 posting cost
  instead, so treat 2,642,440 as a local-dev fact, not a mainnet fee quote.

## How to restart it

```bash
cd chain/devnet
npm install            # first time only
npm run node           # serves JSON-RPC on http://127.0.0.1:8545
npm run probe          # in a second shell — re-runs the checks above
```

The indexer and platform should point at `http://127.0.0.1:8545`, chain ID
31337, per `../configs/local-devnet.json`.

## Accounts

The node serves Hardhat's built-in deterministic dev accounts (account #0
`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` was used by the probe). These
are publicly known and **DEV-ONLY** — never fund them, never reuse them
outside this local node. No new keys were generated for this deliverable.

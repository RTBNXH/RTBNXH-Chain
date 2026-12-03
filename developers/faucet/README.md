# RTBNXH Faucet — local / testnet only

A small ETH drip faucet for RTBNXH development networks. It exists so
developers can fund a fresh address on a local devnet or testnet without
touching the node's accounts directly.

```bash
cd developers
npm install
node faucet/faucet.js            # listens on :8790
curl -X POST localhost:8790/faucet -H 'content-type: application/json' \
  -d '{"address":"0xYourAddress"}'
```

## Endpoints

| Route | Description |
|---|---|
| `POST /faucet` | Body `{ "address": "0x…" }`. Returns `{ ok, txHash, amountEth, blockNumber, nextAllowedAt }`, or 400 (bad address), 429 (rate-limited / daily cap), 503 (faucet balance too low). |
| `GET /` | Human status page. |
| `GET /status` | JSON status: chain ID, faucet account + balance, drip size, drips today vs cap. |

## Abuse controls

- **Per-address cooldown** (`COOLDOWN_MS`, default 24 h)
- **Per-IP cooldown** (same window)
- **Global daily cap** (`DAILY_CAP_DRIPS`, default 100 per UTC day)
- The faucet refuses to drip when its balance can't cover drip + gas.

Verified against the local devnet (see `../EXAMPLES-VERIFIED.md`): first
request drips 0.5 ETH in a real transaction; a second request from the
same address is rejected 429, as is a request for a *different* address
from the same IP.

## ⚠ Safety — read before running anywhere but localhost

- The default signing key is **Hardhat dev account #0, a publicly known
  key**. Anyone can drain an account controlled by it. It is safe ONLY
  because a local devnet's ETH is worthless.
- **Never fund the faucet account with real assets. Never run this
  against a network with real value.**
- On a real RTBNXH testnet: generate a fresh faucet key, fund it with
  test ETH only, set `FAUCET_PRIVATE_KEY`, and put the service behind a
  reverse proxy that sets `X-Forwarded-For` honestly.
- Limit state is in-memory (a restart resets cooldowns). A production
  deployment would back it with Redis — see `../../infrastructure/`.

Configuration: see `.env.example`.

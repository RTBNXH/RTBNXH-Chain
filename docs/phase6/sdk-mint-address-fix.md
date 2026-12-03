# SDK Mint-Address Fix — 2026-12-01

## The bug

Protocol spec §2 defines the mint address as the zero address with the chain
ID in its final bytes — the chain ID's **decimal** digits (chain 4663 →
`0x0000000000000000000000000000000000004663`; chain 31337 → `0x…31337`;
chain 782694 → `0x…782694`). It is *not* the hex encoding (4663 decimal is
0x1237 in hex; the address carries the decimal string, zero-padded to 40
characters).

The hardened indexer implements this correctly
(`indexer/src/chains.js`, `mintAddressFor`). The developer SDK did not:
`RtbnxhClient` defaulted its §4.1 mint address to the 4663 constant
(`DEFAULT_MINT_ADDRESS`) on every chain. Because a creation addressed to
the mint address is owned by its sender (§4.1), an SDK inscription on any
chain other than 4663 was sent to the 4663 address — and the indexer,
applying that chain's own mint address, attributed first ownership to the
dead 4663 address instead of the creator. Silently wrong; the WS10 E2E
(example 07) had to pass the 31337 mint address explicitly to work around
it. Confirmed independently by two workstreams before this fix.

## The fix

- `developers/sdk/constants.js` — added `mintAddressFor(chainId)`, a
  line-for-line mirror of the indexer's derivation (decimal-digit string,
  validated, zero-padded to 40 characters), and exported it through
  `developers/sdk/index.js`. `DEFAULT_MINT_ADDRESS` is retained for
  backward compatibility, now defined as `mintAddressFor(4663)` and
  documented as the 4663 reference network's value only.
- `developers/sdk/client.js` — the constructor no longer defaults
  `mintAddress` to the 4663 constant. With no explicit option,
  `client.mintAddress` starts `null` and is derived from the connected
  chain ID by the new `resolveMintAddress()` (async, cached after first
  resolution), which `inscribe()` and `inscribePayload()` await whenever
  no per-call `to` is given. An explicit `mintAddress` still overrides,
  is validated at construction (`ethers.isAddress`), and never triggers a
  network query.

Backups of both files: `*.bak-20261201-mintfix` (local only). No contract
or indexer code was touched.

## Tree-wide audit for the same trap

Every site that names a mint address or could compute one from a chain ID
was checked. Verdicts:

| Site | Verdict |
| --- | --- |
| `developers/sdk/constants.js` + `client.js` | **BUG — fixed** (above). |
| `developers/examples/07-e2e-journey.js` | Not a bug: passes the correct 31337 mint address (`0x…31337`, decimal form) explicitly. Behavior left intact; still passes (below). Its header comment describing this as an open SDK gap is now stale — comment-only follow-up, not edited here. |
| `platform/rtbnxh-inscriptions.html` (`CHAIN_CONFIG.mintAddress`, used by the inscribe/collection/token payload builders) | Legitimate 4663 reference — left alone. The platform's single configured live network *is* chain 4663 (`CHAIN_CONFIG.chainId: 4663`), so `0x…4663` is the correct mint address for the only chain it sends on; the 782694 testnet entry is display-only with no send path. Recorded coupling: if `CHAIN_CONFIG.chainId` is ever repointed, `mintAddress` must be set to `mintAddressFor(chainId)` in the same edit. Its `chainIdHex: '0x1237'` is the EIP-3085 network parameter — correctly hex, unrelated to the mint address. |
| `indexer/src/protocol.js` (`MINT_ADDRESS = 0x…4663`) | Correct — the Ordihood-namespace constant for chain 4663. The live scan path does not use it: `indexer/src/indexer.js` attributes via `chainProfile(chainId).mintAddress`, which derives per chain. Not touched (indexer out of scope). |
| `indexer/src/chains.js` | Correct — the reference implementation this fix mirrors. Not touched. |
| `services/` (tx-monitor, ops-center) | No mint-address logic; no `4663` reference of any kind. Not applicable. |
| `bridge/` (tracker, config) | No mint-address logic; no `4663` reference. Not applicable. |
| `factory/` | No mint-address logic; no `4663` reference. Not applicable. |
| `contracts/` (`src`, `market/src`, `registry/src`) | No inscription mint-address constant or derivation (contract "mint" is the governance token's one-time genesis issuance — a different concept). Not applicable. |
| `chain/testnet`, `chain/devnet`, `developers/templates`, `developers/faucet`, SDK `inscriptions.js` / `registry.js` / `market.js` / `indexer.js` | No mint-address references. Not applicable. |
| `developers/examples/06-registry-verify.js` | Does not touch this path: it builds no `RtbnxhClient` and inscribes nothing (raw ethers provider + registry reads against the local-activation node). Unaffected; not re-run (its prerequisite node on :8547 was not running). |

No instance anywhere computed a mint address from a chain ID in hex.

## Tests

- **Unit** — `developers/test/mint-address.test.js` (new): **23/23 pass**.
  Literal expected addresses asserted for chain IDs 4663, 31337, 782694;
  explicit negative checks against the hex forms (`0x…1237`, `0x…7a69`,
  `0x…bf166`); `DEFAULT_MINT_ADDRESS` unchanged; client derivation proven
  per chain against a stubbed provider (starts `null`, derives, caches,
  one network query); explicit override wins without any network query;
  invalid override rejected at construction.
- **Integration** — `developers/test/mint-address.integration.js` (new):
  **9/9 pass** on a fresh Anvil (chain 31337). A client constructed with
  **no** `mintAddress` inscribed; the tx went to `0x…31337`; the hardened
  indexer scanned the chain and attributed the inscription to its creator
  (`owner` and `initial_owner` = creator), and the 4663 address holds
  nothing on that chain. (One initial run failed on the proof script's own
  parsing of the indexer API's `{items: [...]}` response shape; the
  indexer data was verified correct by direct query, the script was
  corrected, and the re-run is fully green.)
- **Example 02** (`02-inscribe-hello.js`) re-run as shipped — it never
  passed a mint address — against a fresh Anvil (31337): completes clean,
  inscription mined in block 1, round-trip parse matches, 65 KB cap check
  intact.
- **Example 07** (WS10 E2E, passes `mintAddress` explicitly): re-run in
  full — overall status **PASS**, exit 0. The explicit-override path is
  unchanged in behavior.

# AppRegistry — Local Deployment Record

**Label: LOCAL SIMULATION.** Deployed 2026-12-01 to the local-activation
Anvil instance (chain ID **31337 — local placeholder**, RPC
`http://127.0.0.1:8547`). This is not a testnet or production deployment,
and the signing key is Anvil account #1 — publicly known, DEV-ONLY.

Machine-readable copy: [deployment-local.json](deployment-local.json).
Deploy/registration procedure: `scripts/deploy-local.js`
(`npm run deploy-local`).

## Deployment

| Item | Value |
|---|---|
| AppRegistry | `0x59F2f1fCfE2474fD5F0b9BA1E73ca90b143Eb8d0` |
| Deploy tx | `0x995f321e58611e5505521afa5046ca59e7340e4f4ac84f8df3ff36fba9897cfe` |
| Deploy block | 760 |
| Deployer / registrant | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` (Anvil account #1) |

## Registered app — the activation run's real inscription

The registered app is the HTML app inscribed during the local activation
battery (`chain/local-activation/ACTIVATION-REPORT.md` §3f). Nothing about
it was copied into the registry by hand: the deploy script fetched the
creating transaction from this chain, parsed its calldata with the SDK's
reference data-URI parser (protocol §3.2), and computed the content hash
itself.

| Item | Value |
|---|---|
| Inscription ID (= creating tx hash, §3.3) | `0xc7f12113f318cf26eda19992167b98b89dde266964ab45157a53619125778543` |
| Inscription block | 135 |
| Inscription creator (tx.from) | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` |
| Payload | `data:text/html;base64,…` → **146 decoded bytes**, `<title>RTBNXH Local App 001</title>` |
| Content hash | `0xf1eeea55b6c21a94a832e4b60a51e837e96055235eab835814bb0acff8157756` |
| Hash method | SHA-256 over the **decoded payload bytes** (§3.2), computed by the deploy script from the on-chain calldata and cross-checked with a second implementation (`ethers.sha256`) — the two agreed |
| Registered name / type | `RTBNXH Local App 001` (from the payload's `<title>`) / `text/html` |
| Registered version | 1.0.0 (version record index 0) |
| registerApp tx | `0x3762bf02238804d18d4d81be1a60aa66958d2fd74c8acb1ad605a4fa6869513c` |
| Register block | 761 |

## Verification (SDK, `developers/examples/06-registry-verify.js`)

Run against this deployment on 2026-12-01:

- `registry-record` — **PASS** (record exists, registrant and hash as above)
- `creator-match` — **PASS** (inscription creator == registrant,
  `0x70997970C51812dc3A010C7d01b50e0d17dc79C8`)
- `content-hash-match` — **PASS** (SHA-256 over the decoded payload ==
  registered hash)
- `indexer-record` — **SKIPPED** (no indexer instance is running against
  this local chain; a skip is reported as a skip, never as a pass)

Overall verdict: **verified: true** on the chain-based checks.

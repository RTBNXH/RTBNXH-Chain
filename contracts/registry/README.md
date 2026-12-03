# RTBNXH Application Registry

Phase 6, Workstream 3. `src/AppRegistry.sol` binds ORDIHOOD app inscriptions
(RTBNXH Inscription Protocol v1, `../../protocol/`) to structured on-chain
metadata: creator attribution, a content hash, an app type, and an
append-only version history.

## What an on-chain record is — and is not

An app on RTBNXH is an **inscription**: its payload lives in the calldata of
its creating transaction and is executed by clients (browsers, players),
never by a contract. A registry record is an **index + integrity anchor**
for that inscription — a queryable, event-sourced statement that "address X
registered inscription Y with content hash Z as version A.B.C."

**A registry record is not on-chain execution of the app.** Registering an
app does not run it, host it, or move it. It also does not, by itself, prove
the registration is truthful — see the claim model below.

## Claim vs. verification (the v1 trust model)

The contract cannot read indexer state, so on-chain it cannot know who
actually created an inscription or what its payload hashes to. Registration
therefore records a **claim**:

- `registeredBy` — the address making the claim (the registrant),
- the inscription ID (the creating transaction's hash, protocol §3.3),
- the asserted `contentHash`,
- name, app type, and version.

**Verification is computed off-chain**, where the evidence lives, by
comparing three authoritative sources (reference implementation:
`../../developers/sdk/registry.js` → `RegistryClient.verifyApp`):

1. **Creator match** — the inscription's creator (`tx.from` of the creating
   transaction, §3.3) equals the registrant.
2. **Content-hash match** — SHA-256 over the inscription's **decoded
   payload** (§3.2: base64-decoded when `;base64` is present, otherwise
   percent-decoded) equals the registered content hash.
3. **Indexer record** — the reference indexer's independent reconstruction
   of the same inscription agrees (creator, content, current owner).

There is deliberately **no `verified` flag in v1**. A flag the registrant
could set would be meaningless; a flag only an indexer could set would
require trusting an oracle. A future version may add a verifier role that
anchors off-chain verdicts on-chain. Until then, verification is a verdict
the *reader* computes — `verifyApp` returns each check's individual result
(`pass` / `fail` / `skipped`), and a skipped check (e.g. no indexer
reachable) is never reported as a pass.

## Authorship vs. record custody

Two roles are kept distinct:

| Role | Set at | Changes? | Powers |
|---|---|---|---|
| `registeredBy` (authorship) | registration | **never** | `updateApp` — publish new versions |
| `recordOwner` (custody) | registration | via `transferAppRecord` | transfer the record onward |

Transferring the registry **record** does **not** transfer the
**inscription** — inscription ownership follows protocol transfers (§4)
and is tracked by indexers. The two can diverge (e.g. the inscription is
sold peer-to-peer while the record stays put, or vice versa); the SDK's
`verifyApp` warns when the indexer reports a different current owner than
the record's owner.

## Version representation

Versions are stored as **three `uint256` components** (major, minor,
patch), not as a single string. Rationale: semantic-version ordering and
validation are computable on-chain and by indexers using integers, whereas
a free-form string cannot be ordered or validated (anyone could store
`"banana"`) and forces every consumer to parse it. The SDK formats the
triple as `"major.minor.patch"` for display and accepts either form as
input.

## Interface

| Function | Who | Effect |
|---|---|---|
| `registerApp(inscriptionId, contentHash, name, appType, major, minor, patch)` | anyone | Records the claim; creates version record 0; rejects duplicates, zero ID/hash, empty name |
| `updateApp(inscriptionId, newContentHash, major, minor, patch)` | original registrant only | Appends a version record (history is never rewritten) |
| `transferAppRecord(inscriptionId, newOwner)` | current record owner only | Moves record custody; authorship and the inscription are untouched |
| `getApp(inscriptionId)` | anyone | The record (`exists == false` when unregistered) |
| `versionCount(inscriptionId)` / `getVersion(inscriptionId, i)` / `latestVersion(inscriptionId)` | anyone | Version history, oldest first |
| `appsByCreator(creator)` / `appsByCreatorCount(creator)` | anyone | Inscription IDs **originally** registered by the creator (attribution survives record transfers) |

Every mutation emits an event (`AppRegistered`, `AppUpdated`,
`AppRecordTransferred`) so indexers can rebuild registry state from logs
alone.

## Develop

```bash
npm install
npx hardhat test          # 18 tests, in-process chain
npx hardhat compile
npm run deploy-local      # LOCAL SIMULATION: deploys to the Anvil at
                          # 127.0.0.1:8547 and registers the activation
                          # run's real app inscription (see
                          # DEPLOYMENT-LOCAL.md). Dev-only keys.
```

Versions mirror `../market`: Hardhat 2.28.6, OpenZeppelin 5.4.0 (present
in the toolchain for parity; v1 deliberately uses no privileged roles, so
the contract itself imports nothing), solc 0.8.28, optimizer 200 + viaIR.

Local deployment record: [DEPLOYMENT-LOCAL.md](DEPLOYMENT-LOCAL.md).
SDK: `../../developers/sdk/registry.js`; runnable verification example:
`../../developers/examples/06-registry-verify.js`.

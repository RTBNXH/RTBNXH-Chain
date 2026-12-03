# RTBNXH — Ecosystem Standards (Phase 6, Workstream 1)

**Date:** 2026-12-01 · Normative companion to
[`ecosystem-architecture.md`](ecosystem-architecture.md).

Language: **MUST** / **MUST NOT** are required for conformance,
**SHOULD** is recommended, **MAY** is optional — the same convention as
the protocol specification (`protocol/RTBNXH-INSCRIPTION-PROTOCOL-v1.md`),
which remains the highest authority for protocol state rules. Where a
standard below restates a spec rule, the spec section is cited and the
spec governs in any conflict.

A standard that no implementation yet satisfies is marked
**(forward)**. A place where an existing implementation *differs* from
the standard is recorded in the divergence register (§D) — flagged,
never silently overridden.

---

## S1 — Identity and attribution

- **S1.1** An identity **IS** an EVM address: `0x` + 40 hex characters.
  Display forms SHOULD be EIP-55 checksummed; comparisons MUST be
  case-insensitive. There is no off-chain identity layer in v1.
- **S1.2 Creator attribution.** The creator of an inscription is
  `tx.from` of its creating transaction (spec §3.3). Attribution is a
  chain fact: surfaces MUST read it from indexer records and MUST NOT
  accept a self-declared creator field in its place. Registry records
  (§S2) MUST carry the same address the indexer reports as creator;
  a mismatch fails verification.
- **S1.3 Ownership.** The owner of an inscription is its current owner
  of record under spec §4: the effective recipient at creation (§4.1,
  including the mint-address exception), moved only by §4.2 transfer
  transactions or §4.3 contract events. No surface may display an
  ownership claim it has not taken from the indexer's derived state
  (or recomputed from the same records).
- **S1.4 Collection control** follows the collection key's current
  owner (spec §6.1, §6.4). Burning the key locks the collection
  permanently.
- **S1.5 Operator identities** (sequencer, batch poster, validator,
  chain owner) are distinct roles. Testnet MAY consolidate them in one
  address with the consolidation documented (as `chain/testnet/` does);
  production MUST separate them (multisig owner, distinct poster/staker
  keys).

## S2 — Application registration (WS3 registry record)

An application is registered **after** it is inscribed; the registry
extends the inscription, it never replaces it. A registration record
MUST contain:

| Field | Type / rule |
|---|---|
| `appId` | The app inscription's ID (creating tx hash, `0x` + 64 lowercase hex, spec §3.3). This is the unique application ID. |
| `name` | Display name, ≤ 64 chars (aligns with spec `MAX_NAME_CHARS`). |
| `description` | Free text describing what the app does. |
| `version` | Semver string for this version record (§S3). |
| `creator` | Address; MUST equal the inscription's creator (S1.2). |
| `sourceRepository` | URL of the source repository, or the inscription ID itself when the inscription is the source (single-file apps). |
| `contentHash` | SHA-256 over the inscription's **decoded payload bytes** (§S4). |
| `buildArtifact` | Reference to the build artifact — for inscribed apps, the inscription ID / content URL (`/content/:number`); for off-chain builds, a content-addressed reference plus its hash. |
| `compatibility` | Object: chain IDs the app targets, required MIME/runtime (e.g. `text/html`, Web Audio), max payload size. |
| `testStatus` | `untested` \| `passing` \| `failing`, with a reference to the test evidence. MUST NOT claim `passing` without a recorded run. |
| `securityStatus` | `unreviewed` \| `reviewed` \| `flagged`, with a reference to the review. Defaults to `unreviewed`. |
| `registrationTx` | Hash of the transaction that registered this version. |
| `deploymentNetwork` | Chain ID the record applies to (§S6 table). Records are per-network; a record on 4663 says nothing about 782694. |
| `updateHistory` | Ordered list of prior version records (each with its own `version`, `registrationTx`, `contentHash`). |

Rules:

- **S2.1** Verification of a record MUST recompute `contentHash` from
  the indexed payload and MUST check `creator` against the indexed
  creator before any surface displays the record as verified.
- **S2.2** A registration record is **not** application execution. Apps
  execute in the sandboxed player (spec §11.4 display-safety rules);
  surfaces MUST NOT describe a registered app as "running on-chain."
- **S2.3** An update creates a **new version record** appended to
  `updateHistory`; existing records are immutable (§S3).

## S3 — Versioning

- **S3.1 SDK and documentation** use semantic versioning
  (`MAJOR.MINOR.PATCH`). Current state: the developer package
  (`developers/package.json`) is `rtbnxh-developers` **0.1.0**.
  Breaking API changes bump MAJOR once 1.0 is declared; pre-1.0,
  breaking changes bump MINOR and MUST be noted in the changelog.
- **S3.2 Protocol** versioning follows spec §12: ops carry an optional
  `"v"` field (absent = 1); a new version activates only via a
  `version` op from `PROTOCOL_AUTHORITY` at a stated future block.
  No silent rule changes.
- **S3.3 Applications.** An app's *edition* (spec §7 stamp `x/N`) is a
  distribution concept — stamped copies of identical payload bytes —
  and is **not** a version. An app's *version* is the semver string in
  its registry record (§S2). A changed payload is a new inscription
  and a new version record; the old version's record and inscription
  remain addressable forever (inscriptions are immutable, spec §1).
- **S3.4 Registry updates** = new version record, old versions
  immutable (S2.3). There is no edit-in-place anywhere in the
  ecosystem: not in inscriptions (spec §5, first-write-wins), not in
  registry records, not in collection royalties after first
  declaration (spec §6.3).

## S4 — Content verification

- **S4.1 Size cap.** Every inscription payload MUST be ≤ **65,536
  bytes measured on the decoded payload** (spec §3.5). No exceptions
  in v1 — apps, images, audio, text, and JSON ops alike. Builders
  (platform wizard, SDK) MUST reject oversize payloads before signing;
  indexers MUST NOT truncate or partially recognize them.
- **S4.2 Two hashes, two jobs — do not conflate them:**
  - **Dedupe key** = SHA-256 over the **exact calldata bytes** of the
    creating transaction (spec §3.4). First valid creation wins. This
    is the hash the reference indexer stores as a record's `sha256`.
  - **Content hash** = SHA-256 over the **decoded payload bytes**
    (the edition-set key component, spec §7.2). This is the hash
    registry records carry (§S2 `contentHash`) and the hash to use
    when verifying that served content is the inscribed content.
  A surface MUST label which hash it displays; presenting the dedupe
  key as a content hash (or vice versa) is a conformance defect.
- **S4.3 Content types** MUST be on the spec §3.6 allowlist; non-text
  payloads REQUIRE `;base64` (spec §3.2). Builders enforce the
  allowlist client-side (SDK `inscriptions`, platform wizard); the
  indexer is the final arbiter.
- **S4.4 Serving.** Content is served byte-exact with its declared
  MIME type (indexer `/content/:number`). HTML inscriptions are
  arbitrary code by design: gateways and players MUST isolate them
  (separate origin or an iframe with `sandbox="allow-scripts"` and no
  `allow-same-origin`) per spec §11.4.

## S5 — API conventions

The shapes below are the **actual** shapes of the shipped services.
New ecosystem APIs (registry, analytics, launchpad) MUST follow the
indexer's conventions: offset/limit pagination returning
`{ total, offset, limit, items[] }`, detail endpoints returning the
record plus its relations, and JSON error bodies of the form
`{ "error": "…" }` with a truthful HTTP status.

### S5.1 Reference indexer (the derived-state API)

Base: the indexer's own origin (documented local default port 8463);
the platform consumes the same routes through its configured
`indexerApiUrl` base.

| Route | Response |
|---|---|
| `GET /inscriptions?offset=0&limit=50` | `{ total, offset, limit, items[] }`, records in number order, max limit 200 |
| `GET /inscription/:number` | One record plus `transfers[]` (from/to, block, tx, via); 404 `{ error: "no such inscription" }` |
| `GET /address/:address/inscriptions` | `{ address, total, items[] }` — current holdings only |
| `GET /content/:number` | Raw payload bytes, stored MIME type, `x-inscription-number` header |
| `GET /stats` | Aggregate chain/index statistics |

Record shape: `{ number, id, sha256, block, tx_index, creator,
initial_owner, owner, mime, kind, base64, size, content_size, name,
parent, traits, transfers, json_op }`. (`sha256` is the §S4.2 dedupe
key; `size` is calldata bytes, `content_size` decoded bytes.)

### S5.2 Transaction monitor (`services/tx-monitor/`)

| Route | Notes |
|---|---|
| `GET /api/status` | Chain label, RPC URL, chain ID, processed head, RPC head, lag, finalized block + `finalizedSource` (`rpc` \| `estimate`), confirm depth, tracked counts |
| `GET /api/txs?limit=50` | Lifecycle per tx: `submitted → sequenced → confirmed → finalized`; estimates always flagged (`finalizedIsEstimate`) |
| `POST /api/relay` | Body `{ "rawTx": "0x…" }`; the service never sees a private key |

Lifecycle vocabulary is normative for any surface showing transaction
status on a sequencer chain: a surface MUST NOT invent a "pending in
mempool" state — there is no public mempool.

### S5.3 Bridge tracker (`bridge/tracker/`)

| Route | Notes |
|---|---|
| `GET /api/bridge/status` | Watched chains, scan heads, event/ticket/withdrawal counts |
| `GET /api/bridge/tickets` | Retryable tickets: `created → redeemed \| expired`, full event history |
| `GET /api/bridge/withdrawals` | Withdrawals: `initiated → challenge → ready → executed` (`ready` is labeled a computation, not an observation) |
| `GET /api/bridge/txs/:hash` | The tx on either chain, receipt status, decoded bridge events, touched records |
| `GET /api/bridge/address/:addr` | All tickets and withdrawals for an address |
| `GET /api/bridge/reconciliation` | Event-derived totals vs actual escrow balance, formula stated in the response; `match: false` MUST be surfaced, never rounded away |

### S5.4 Ops center (`services/ops-center/`)

| Route | Notes |
|---|---|
| `GET /api/status` | Overall level, chain snapshot, collector health, detector states, incident counts |
| `GET /api/detectors` | Detector list; states are `OK` / `WARN` / `CRIT` / `UNKNOWN` — `UNKNOWN` (cannot be observed / not configured) MUST be used instead of guessing |
| `GET /api/incidents` | Newest first; `?state=open` for unresolved |
| `POST /api/incidents/:id/ack` | Body `{ "by": "name" }` — acknowledgement means "seen", never "acted" |
| `POST /api/incidents/:id/resolve` | Body `{ "note": "…" }` |
| `GET /api/report` | Markdown status report; `?format=json` wraps as `{ "markdown": "…" }` |
| `POST /api/report/write` | Writes today's report file, returns its path |

The ops center is read-only by architecture: it has no endpoint that
executes an infrastructure action, and privileged recommendations are
displayed under an "OWNER AUTHORIZATION REQUIRED — not executed"
banner. Any future ops API MUST preserve that separation.

### S5.5 Faucet (`developers/faucet/`)

`POST /faucet { "address": "0x…" }` drips a configured amount with
per-address + per-IP cooldowns and a global daily cap; `GET /status`
reports the faucet account, balance, and counters. Local/testnet only.

### S5.6 Chain access

Chains are consumed through standard Ethereum JSON-RPC + WebSocket
(`eth_subscribe`: `newHeads`, `logs`). Components MUST take the RPC
URL and chain ID from configuration (platform `CHAIN_CONFIG`,
`chain/configs/`, service env vars) — never from constants baked into
logic — so the settlement decision and chain IDs can change without
code changes.

## S6 — Naming and chain identity

- **S6.1** The network's name is **RTBNXH** — in every UI string, doc,
  config label, and API response. The word "Chain" is never appended
  to it (the GitHub repository slug `RTBNXH-Chain` is a naming
  collision workaround, not the brand).
- **S6.2** Protocol namespaces are `rtbnxh` (inscriptions, collections,
  metadata) and `rtbnxh-20` (fungible tokens), matched case-sensitively
  in the JSON `p` field (spec §10).
- **S6.3** Token ticks: lowercase canonical form matching
  `^[a-z0-9_]{1,32}$` (spec §9.1); input is normalized to lowercase.
- **S6.4** The governance token's symbol is `RTBNXH` (ERC-20, 18
  decimals, 21,000,000 fixed supply). It is not the gas token; gas is
  ETH on every RTBNXH network.
- **S6.5 Chain IDs** — the only values any component may use:

  | Chain ID | Network | Status |
  |---|---|---|
  | 4663 | Robinhood Chain — **reference network**, live; the RTBNXH catalog's current home | Live |
  | 421614 | Arbitrum Sepolia — parent for the RTBNXH public testnet | Live (parent) |
  | 42161 | Arbitrum One — production parent candidate (ADR-001 recommends L3 on it; ADR Proposed, awaiting owner ratification) | Live (parent candidate) |
  | 31337 | Local devnet placeholder (Hardhat's default) | Local only — MUST never be presented as a network identity |
  | 782694 | **Proposed** RTBNXH public testnet ID (keypad spelling of RTBNXH); verified absent from the chainid.network registry 2026-12-01 | Proposed — becomes real only when `createRollup` executes with it |
  | TBD | RTBNXH production chain ID | Owner decision — MUST NOT be guessed or pre-registered by any component |

- **S6.6 Mint address.** The mint address follows the Ordihood pattern
  — the zero address with the chain ID in its final bytes (4663 →
  `0x0000000000000000000000000000000000004663`). Per spec §2 the
  RTBNXH value is **TBD at launch** and MUST be fixed in the spec
  before genesis. Components running against the reference network use
  the 4663 value; that value MUST NOT be hardcoded as an RTBNXH
  constant (the SDK correctly exposes it as a constructor option).

---

## D — Divergence register (flags, not overrides)

Each entry: the standard/spec position, what the existing
implementation does, and the disposition. Nothing here rewrites an
implementation; each is an explicit, owned gap.

- **D1 — Contract-transfer event name.** Spec §4.3 defines
  `rtbnxh_protocol_Transfer(address,bytes32)`. The shipped reference
  indexer implements the **Ordihood** rule set for the live reference
  network and honors `ordihood_protocol_Transfer` (topic
  `0x46ec616d…e8`, confirmed in real 4663 sale receipts). *Disposition:*
  correct for 4663; indexer support for the RTBNXH-named event is
  outstanding work (architecture C11). The InscriptionMarket contract
  already emits the spec-named event.
- **D2 — Collection and token ledgers live in the platform, not the
  indexer.** Spec §§6/9 define collection membership, edition sets,
  royalty declarations, and `rtbnxh-20` balances as indexer-derived
  canonical state. The reference indexer explicitly does **not**
  maintain collection or token ledgers (out of scope for the reference
  build, per its README). Today those derivations run in the platform
  (in-browser from indexer records, with forged-record rejection
  tests) and in the SDK validator. *Disposition:* conformance is
  partial and located in platform/SDK; an indexer-side ledger is the
  conforming end state. Until then, surfaces MUST label token/
  collection state as platform-derived.
- **D3 — Size cap on the reference network.** Spec §3.5 mandates
  rejection of oversize payloads. Against Robinhood Chain the indexer
  runs in **measurement mode**: it indexes everything and reports
  sizes, rejecting nothing (the 65 KB cap is an RTBNXH rule, not an
  Ordihood rule). *Disposition:* deliberate, documented exception for
  the reference network only; the RTBNXH standard is §S4.1 as written.
- **D4 — Launch parameters still TBD.** Spec §2 leaves `MINT_ADDRESS`,
  `CHAIN_ID`, and `PROTOCOL_AUTHORITY` TBD at launch. SDK constants,
  platform `CHAIN_CONFIG`, and the indexer use the 4663 reference
  values because that is the network they run against. *Disposition:*
  conforming as long as §S6.6 holds (no 4663 value baked in as an
  RTBNXH constant); all three values MUST be fixed in the spec before
  genesis.
- **D5 — Indexer API base differs by consumer.** The indexer serves
  routes at its origin root (documented local port 8463); the
  platform's default `indexerApiUrl` is `http://localhost:8739/api` —
  a proxied base with an `/api` prefix. Route shapes are identical.
  *Disposition:* the standard fixes route shapes (§S5.1), not base
  URLs; deployments MUST document which base each consumer uses.
- **D6 — Indexer storage engine.** The production topology
  (`infrastructure/`) assigns the indexer a Postgres 16 database; the
  reference indexer stores in SQLite (`node:sqlite`). *Disposition:*
  not a conflict — §S5 fixes the API, not the store — recorded so the
  production migration is a known task, not a surprise.
- **D7 — Platform protocol-fee constant.** The platform's Market view
  mirrors the market contract's protocol fee as `200` bps, matching
  `InscriptionMarket`'s `PROTOCOL_FEE_BPS = 200` placeholder, which is
  an owner-decision value. *Disposition:* the two agree today; if the
  owner changes the contract constant, the platform mirror MUST be
  regenerated from the deployed contract's ABI/value, not edited by
  hand to a second opinion.

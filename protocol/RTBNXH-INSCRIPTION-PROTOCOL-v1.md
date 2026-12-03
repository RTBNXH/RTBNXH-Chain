# RTBNXH Inscription Protocol — Specification v1

| | |
|---|---|
| **Protocol** | RTBNXH Inscriptions |
| **Version** | 1.0 (this document) |
| **Date** | 2026-12-01 |
| **Status** | Draft for implementation |
| **Chain** | RTBNXH (Arbitrum Orbit, EVM) |
| **Namespaces** | `rtbnxh` (inscriptions, collections, metadata) · `rtbnxh-20` (fungible tokens) |
| **Model** | Ordinals-style inscriptions in transaction calldata, adapted from the Ordihood protocol on Robinhood Chain (chain ID 4663), with editions, creator royalties, and app-bound token deploys added |

Normative language: **MUST** / **MUST NOT** are required for conformance, **SHOULD** is recommended, **MAY** is optional. An indexer that implements this document over the canonical RTBNXH chain MUST arrive at exactly the state defined here; §11 makes that testable.

---

## 1. Overview and design principles

1. An **inscription** is content stored in a transaction's calldata as a data URI. There is no inscription contract, no token contract, and no admin key. Ownership, collections, editions, royalties, and token balances are **derived state**, computed by indexers replaying public rules over plain transactions.
2. The chain is the only storage. Indexers are interchangeable windows: any two conforming indexers, given the same canonical chain, MUST produce identical state (§11).
3. **Function over fluff.** Fungible tokens exist on this chain only when bound to a working interactive application (§9.2). A token deploy with no qualifying app is invalid and is ignored.
4. **Permanence is honest.** Inscribed bytes can never be deleted or edited by anyone. Rules in this spec govern what indexers *recognize*, never what the chain *contains*.
5. Fees: the protocol charges nothing. Creation and transfer cost network gas only. Marketplace fees and royalty splits happen inside marketplace escrow contracts (§8), not in this protocol.

---

## 2. Chain parameters

These values are fixed at chain launch and MUST be recorded here before genesis. Values marked **TBD** are launch parameters, not variables.

| Parameter | Value |
|---|---|
| `PROTOCOL_GENESIS_BLOCK` | `0` — indexers scan from block 0 |
| `FINALITY_DEPTH` | `2` blocks — an inscription is *final* once 2 blocks are built on its block (§11.3) |
| `MAX_PAYLOAD_BYTES` | `65536` (65 KB) — §3.5 |
| `MAX_BULK_TRANSFER` | `64` inscription IDs per transfer transaction |
| `MAX_NAME_CHARS` | `64` |
| `MAX_ROYALTY_BPS` | `2500` (25%) |
| `BURN_ADDRESS` | `0x000000000000000000000000000000000000dEaD` |
| `MINT_ADDRESS` | **TBD at launch.** Pattern (kept from Ordihood): the zero address with the chain ID in its final bytes, e.g. Ordihood uses `0x0000000000000000000000000000000000004663` for chain 4663. The RTBNXH value MUST be written here before genesis and never changed |
| `PROTOCOL_AUTHORITY` | **TBD at launch** — the address (expected: the RTBNXH treasury multisig) whose `version` ops are honored (§12) |
| `CHAIN_ID` | **TBD at launch** |

---

## 3. Inscriptions: creation

### 3.1 Creation rule

A transaction **creates an inscription** if and only if all of the following hold:

1. The transaction is **successful** (receipt status `1`).
2. `tx.to` is **not null** (contract-creation transactions never create inscriptions).
3. The calldata is valid **UTF-8** and parses as a data URI (§3.2).
4. The decoded payload's MIME type is on the v1 allowlist (§3.6).
5. The decoded payload is at most `MAX_PAYLOAD_BYTES` (§3.5).
6. The calldata is not a duplicate (§3.4).

A transaction that fails any condition is an ordinary transaction. It creates nothing, consumes no number, and changes no state.

### 3.2 Data URI form

Calldata MUST conform to RFC 2397:

```
data:[<mediatype>][;<param>=<value>]*[;base64],<data>
```

- The scheme `data:` and the mediatype are matched **case-insensitively** and normalized to lowercase.
- If `<mediatype>` is omitted, it defaults to `text/plain`.
- **Payload bytes** are defined as: the `<data>` portion after decoding — base64-decoded if `;base64` is present, otherwise percent-decoded as UTF-8.
- For non-text MIME types (§3.6), `;base64` is **REQUIRED**; a non-text inscription without it is invalid.
- Parameters other than `base64` are **metadata parameters** (§5). Parameter names are lowercase ASCII; unknown parameters MUST be preserved in the record but ignored by v1 rules except where §5–§7 define them.

Example (a text inscription):

```
data:text/plain,Hello RTBNXH
```

Example (an HTML app with metadata — see §5):

```
data:text/html;name=Killah%20Drum%20Pad;edition=1/1;base64,PCFkb2N0eXBlIGh0bWw+...
```

### 3.3 Identity and numbering

- An inscription's **ID** is the hash of its creating transaction (`bytes32`, written `0x` + 64 lowercase hex).
- Valid creations receive a **number**, starting at **#0**, assigned strictly in canonical order: ascending block number, then ascending transaction index within the block.
- Numbers are assigned only to valid creations. Invalid or duplicate candidates receive **no number**. Numbers are never reused and, once final (§11.3), never change.
- The **creator** of an inscription is `tx.from` of its creating transaction.

### 3.4 Uniqueness (SHA-256 dedupe)

- The dedupe key is **SHA-256 over the exact calldata bytes** of the creating transaction.
- The first valid creation (in canonical order) with a given key wins. Any later transaction with an identical key is a duplicate: invalid as a creation, regardless of sender.
- Consequence: two inscriptions may carry identical *payload* bytes only if their calldata differs (e.g. different metadata parameters). This is the mechanism editions rely on (§7).

### 3.5 Size cap — 65 KB, everything

- `MAX_PAYLOAD_BYTES = 65536`. The cap is measured on the **decoded payload bytes** (§3.2), not on the raw calldata (base64 encoding overhead does not count against the creator).
- The cap applies to **every** inscription: apps, images, audio, text, and JSON protocol ops alike. There are no exceptions in v1.
- A creation candidate whose payload exceeds the cap is **invalid**: no number, no state. Indexers MUST NOT truncate or partially recognize it.

### 3.6 Content types — v1 allowlist

An inscription's MIME type (the mediatype of its data URI, normalized) MUST be one of:

| MIME type | Class | Notes |
|---|---|---|
| `text/html` | Interactive app | Single-file HTML. The only type that qualifies as a token-binding app (§9.2) |
| `image/png`, `image/jpeg`, `image/webp`, `image/gif`, `image/svg+xml` | Image | SVG is inscribed as bytes like any other; sanitization for display is a gateway concern, not an indexer rule |
| `audio/mpeg`, `audio/wav`, `audio/ogg`, `audio/flac` | Audio | `audio/x-wav` is accepted and normalized to `audio/wav` |
| `text/plain`, `text/markdown` | Text | |
| `application/json` | JSON | Protocol ops (§6, §9) and metadata. A JSON inscription whose `p` field names another protocol is not an RTBNXH op and is treated as a plain JSON inscription |

Any other MIME type is invalid in v1 (no number, no state). Indexers treat payload bytes as opaque; validity is purely syntactic (parse, type, size, uniqueness).

---

## 4. Ownership and transfers

### 4.1 First owner

The first owner of an inscription is the **effective recipient** of its creating transaction:

- Normally, `tx.to`.
- **Mint-address exception (kept from Ordihood):** if `tx.to == MINT_ADDRESS`, the first owner is `tx.from`. Rationale: wallets such as MetaMask block data-carrying transactions addressed to the sender's own accounts; sending to the mint address is the standard "inscribe to myself" path, and the platform inscribe flow uses it by default.

The same effective-recipient rule applies to transfers (§4.2): a transfer addressed to `MINT_ADDRESS` delivers to `tx.from`.

### 4.2 Transfer by transaction (EOA path)

A transaction **transfers** inscriptions if and only if:

1. It is successful, and
2. Its calldata is **exactly** `32 × n` bytes, `1 ≤ n ≤ 64`, interpreted as `n` inscription IDs, and
3. For each ID: the sender `tx.from` is the inscription's current owner at that point in canonical order.

Each owned ID moves to the effective recipient (§4.1). IDs the sender does not own are ignored individually; the remaining IDs in the same transaction still transfer. A transfer to oneself is valid and changes nothing. There are no approvals and no other transfer mechanism for externally owned accounts.

```
Example: transfer one inscription
calldata = 0x<64 hex chars: the inscription ID>     (exactly 32 bytes)
to       = recipient address
```

### 4.3 Transfer by contract event

A contract that currently owns an inscription transfers it by emitting, in a successful transaction:

```
event rtbnxh_protocol_Transfer(address indexed recipient, bytes32 indexed inscriptionId)
```

- The transfer is honored **only if the emitting contract is the inscription's current owner** at that point in canonical order. Events from non-owners are ignored.
- This is the only way a contract can move an inscription, and it is what makes escrow possible: a seller transfers an inscription to a marketplace escrow contract via §4.2; the escrow later emits this event to deliver it to the buyer at settlement.
- Within one transaction, processing order is: (a) the transaction's own creation, if any (§3); (b) its §4.2 transfer effect, if any; (c) its events, in ascending log-index order.

### 4.4 Burning

Transferring an inscription to `BURN_ADDRESS` (by either path) makes `BURN_ADDRESS` its owner. No private key controls that address, so the inscription can never move again. Burning has special meaning for collection keys (§6.4) and is otherwise a plain change of owner.

---

## 5. In-band metadata parameters

Metadata lives in the data URI parameter section of the inscription itself, e.g.:

```
data:image/webp;name=Cover%20Art;parent=0x9f2c…;traits=Style:Neon, mood:Dark;base64,…
```

Rules:

- Parameter values are percent-decoded as UTF-8 before interpretation.
- **`name`** — display name, at most `MAX_NAME_CHARS` characters. Set at creation only; immutable.
- **`parent`** — a collection inscription ID (§6) or, for token deploys, an app inscription ID (§9.2).
- **`traits`** — comma-separated `key:value` pairs, display/rarity metadata only; no protocol effect in v1.
- **`edition`** — edition stamp, `x/N` (§7).
- Metadata is **first-write-wins and immutable**: it is fixed by the creating transaction and can never be amended, except through the JSON ops defined in §6.3 (which have their own authorization rules).

---

## 6. Collections

### 6.1 Creating a collection — the key inscription

A collection is created by inscribing a JSON op (content type `application/json`):

```json
{"p":"rtbnxh","op":"collection","name":"Killah Cuts Vol. 1","royalty_bps":1000,"royalty_recipient":"0x1111111111111111111111111111111111111111"}
```

- This inscription is the collection's **key**. The **collection ID** is the key's inscription ID (its creating tx hash).
- `name` is required, at most `MAX_NAME_CHARS` characters.
- `royalty_bps` and `royalty_recipient` are optional; if present they declare the collection royalty (§8). `royalty_bps` MUST be an integer `0..MAX_ROYALTY_BPS`; an out-of-range value makes the royalty declaration void (the collection itself remains valid).
- The key is an ordinary inscription: it has a number, an owner, and can be transferred or sold. **Collection control follows the key's current owner.**

### 6.2 Membership — parent/child

An inscription joins a collection at creation if its data URI carries

```
;parent=<collection ID>
```

and the inscription's **creator owned the key at that point in canonical order**. If either condition fails, the inscription is still a valid inscription but is **not** a member of the collection. Membership is decided once, at creation, and never changes (subsequent key transfers do not move existing members in or out).

### 6.3 The `meta` op — naming and filing after the fact

A JSON op of the form

```json
{"p":"rtbnxh","op":"meta","items":["0x<inscription id>","0x<inscription id>"],"parent":"0x<collection id>","names":{"0x<inscription id>":"Cover Art"}}
```

is valid only if its sender (a) created every listed item, and (b) owns the named collection's key at that point. A valid `meta` op files the listed items into the collection and/or sets their names (only where no name was set at creation — first write wins). A `meta` op MAY also set a collection's royalty (§8) if the key owner sends it and no royalty has been declared yet; the first royalty declaration wins and is immutable thereafter.

### 6.4 Locking supply — burning the key

When the key's owner becomes `BURN_ADDRESS` (§4.4), the collection is **locked**, permanently:

- No new items may join after the burn's position in canonical order (a creation later in the same block, after the burn transaction, cannot join; one earlier in the block, before it, can).
- The royalty declaration, membership, and names are frozen as they stand.
- There is no unlock. Indexers and marketplaces SHOULD display locked collections as supply-locked.

Transferring (not burning) the key transfers control — including the right to file items via §6.3 and to receive any future royalty-declaration right — to the new owner. Existing members and declared royalties are unaffected.

---

## 7. Editions

Byte-identical copies are impossible (§3.4), so editions are **stamped**: every edition is a distinct inscription whose payload bytes are identical and whose metadata differs by its edition stamp.

### 7.1 The stamp

An edition inscription carries in its data URI:

```
;edition=<x>/<N>
```

where `x` and `N` are positive integers, `1 ≤ x ≤ N`. `N` is the edition size, **fixed at creation**: there is no operation that raises or lowers it.

Example — edition 3 of 100 of an image in a collection:

```
data:image/webp;name=Neon%20Cover;parent=0x9f2c…;edition=3/100;base64,UklGR…
```

### 7.2 Indexer grouping rules

- An **edition set** is keyed by `(SHA-256 of payload bytes, N, parent-or-null, creator)`.
- The first inscription in canonical order claiming a given `(set key, x)` **occupies slot x** of that set.
- A later inscription claiming an already-occupied slot is a valid standalone inscription, but indexers MUST NOT count it as a member of the set (it is an unfulfilled edition claim). The same applies to a stamp with `x > N` or malformed values: valid inscription, no set membership.
- Indexers MUST expose, per set: `N`, the occupied slots, each slot's inscription ID and owner, and the set's collection (from `parent`, when the set key includes one).
- Editions of an app work identically: same payload, per-edition stamps — which is also how an app-bound token's companion copies are distinguished when a creator chooses to issue them.

---

## 8. Royalties

### 8.1 Declaration

A collection MAY declare a royalty in its key inscription (§6.1) or, once, via a `meta` op from the key owner (§6.3):

- `royalty_bps` — integer basis points, `0..2500` (0–25%).
- `royalty_recipient` — the address paid. It SHOULD be the creator's address or a split contract the creator controls; the protocol treats it as an opaque address.

Indexers MUST expose the declaration (or its absence) for every collection. Inscriptions not in a collection carry no royalty.

### 8.2 Enforcement — inside escrow only

Royalties are enforced **at settlement by conforming marketplace escrow contracts**, which MUST, for every sale of a collection member at price `P`:

1. Compute `royalty = floor(P × royalty_bps / 10000)`.
2. Pay `royalty` to `royalty_recipient` as part of the same settlement that pays the seller.
3. Emit the §4.3 transfer event delivering the inscription to the buyer.

A marketplace that settles sales of RTBNXH inscriptions without applying a declared royalty is non-conforming with this spec, and indexers/front-ends MAY mark it as such.

### 8.3 The honest limit

**Peer-to-peer transfers cannot be forced to pay royalties.** A §4.2 transfer moves an inscription for zero on-chain consideration, and no protocol rule can distinguish a gift from an off-platform sale or compel a payment that never touches an escrow. Royalties on this protocol mean exactly: *paid on every sale settled through a conforming marketplace escrow* — the same limit objkt states for Tezos. Any stronger claim is false advertising and MUST NOT appear in conforming front-ends.

---

## 9. Fungible tokens — `rtbnxh-20`

Fungible tokens are JSON inscriptions in the `rtbnxh-20` namespace. Balances are derived state, computed by indexers from deploys, mints, and transfer notes in canonical order. Token ops are inscriptions: they MUST satisfy §3 (including the 65 KB cap, which they trivially meet) to exist at all.

### 9.1 Ticks

- `tick` is the token's identifier: after lowercasing it MUST match `^[a-z0-9_]{1,32}$`. Ticks are compared case-insensitively; the canonical form is lowercase.
- The first valid deploy of a tick defines the token. Later deploys of the same tick are invalid and ignored.

### 9.2 Deploy — the app-binding rule

```json
{"p":"rtbnxh-20","op":"deploy","tick":"drumpad","max":"21000000","lim":"1000","dec":18,"app":"0x<inscription id of the app>"}
```

Fields:

| Field | Required | Meaning |
|---|---|---|
| `p` | yes | `"rtbnxh-20"` |
| `op` | yes | `"deploy"` |
| `tick` | yes | §9.1 |
| `max` | yes | Maximum supply, decimal string (§9.5). MUST be > 0 |
| `lim` | yes | Per-mint limit, decimal string. MUST be > 0 and ≤ `max` |
| `dec` | no | Decimals, integer `0..18`, default `18` |
| `app` | yes | **Inscription ID of the binding application** |

**A deploy is VALID only if all of the following hold at the deploy's position in canonical order:**

1. The `app` inscription exists (it was created earlier in canonical order — an earlier block, or earlier in the same block).
2. The `app` inscription's MIME type is `text/html` — a single-file interactive application. (By §3.5 its payload is necessarily ≤ 65 KB.)
3. The deploy transaction's **sender owns the `app` inscription** at that point.
4. The deploy inscription's data URI carries `;parent=<the same app inscription ID>` — the deploy is a **child of the app inscription** (parent/child binding, §5).

A deploy failing any condition is **invalid: indexers MUST ignore it entirely** — no token is created, the tick remains undeployed, and a later conforming deploy of the same tick can still win it. There are no bare tokens on RTBNXH: *no app, no token.*

The binding is permanent. The token's identity in indexers and front-ends MUST include its app inscription; if the app inscription is later transferred, the token stays bound to it (ownership of the app may change hands; the binding does not).

### 9.3 Mint

```json
{"p":"rtbnxh-20","op":"mint","tick":"drumpad","amt":"1000"}
```

- Valid if the tick is deployed and the minting window is open (supply remains).
- The minted amount is `min(amt, lim, remaining supply)` — mints are **clipped**, never partially rejected for size alone. A mint against an exhausted or undeployed tick is invalid and ignored.
- Minted balance is credited to the mint inscription's effective recipient (§4.1).

### 9.4 Transfer — transfer notes

Tokens move via **transfer notes**, exactly as in the rhc-20 model:

1. **Inscribe a note:**
   ```json
   {"p":"rtbnxh-20","op":"transfer","tick":"drumpad","amt":"250"}
   ```
   The note is an inscription. On creation, `amt` is **locked** from the creator's available balance. If the creator's available balance is less than `amt`, the note is invalid and ignored.
2. **Send the note:** transfer the note inscription (§4.2 or §4.3). On its **first ownership change**, the locked amount is credited to the new owner and the note is **spent** — it remains an inscription but carries no further balance, and later transfers of it move nothing.

**Available balance** of an address for a tick = (total minted to it + total credited by spent notes) − (total locked in its unspent notes) − (total credited away by its spent notes). Indexers MUST maintain this accounting exactly; it is part of canonical state (§11).

### 9.5 Amounts

`max`, `lim`, and `amt` are **decimal strings** denominated in whole token units, with at most `dec` fractional digits (e.g. `"250.5"` at `dec: 18`). Indexers MUST convert to integer base units (`value × 10^dec`) for all arithmetic; floating-point MUST NOT be used anywhere. A value with more fractional digits than `dec`, a negative value, or a non-numeric string makes the op invalid.

---

## 10. JSON op recognition

A JSON inscription is an RTBNXH op if its payload parses as a single JSON object whose `p` field is exactly `"rtbnxh"` or `"rtbnxh-20"` (case-sensitive) and whose `op` field names an op defined in this spec. Anything else — unknown `p`, unknown `op`, malformed JSON, wrong field types — is a plain inscription (if it satisfies §3) with no op effect. Ops never throw; an invalid op is simply ignored, and the inscription carrying it still exists (except where §9.2 makes the *deploy itself* void — the inscription still exists and has a number; only the token creation is void).

---

## 11. Indexer determinism

The protocol state is a **pure function of the canonical chain** from `PROTOCOL_GENESIS_BLOCK`. Two conforming indexers MUST reach identical state: inscription records (number, ID, creator, owner, MIME type, payload hash, metadata), collection records and membership, edition sets, royalty declarations, and `rtbnxh-20` balances and note states.

### 11.1 Canonical order

Process blocks in ascending height; within a block, transactions in block order (ascending transaction index); within a transaction, in the order of §4.3 (creation → transfer effect → events by ascending log index). Every validity condition in this spec that references ownership or existence ("at that point") is evaluated at the op's exact position in this order.

### 11.2 Invalid operations

Invalid candidates and invalid ops are **skipped, never fatal**: they mutate nothing and processing continues. There is no error state. A conforming indexer MUST NOT halt, fork its rules, or apply discretion on any input.

### 11.3 Reorgs and finality

- Indexers MUST follow the node's canonical chain. On a reorganization, roll back all state derived from orphaned blocks to the fork point and replay the new canonical blocks under the same rules. Because state is a pure function of the canonical chain, rollback-and-replay always reconverges to the correct state.
- An inscription is **final** once `FINALITY_DEPTH` (2) blocks have been built on top of its block on the canonical chain. Front-ends SHOULD label pre-finality inscriptions as pending. Finality is a confidence label, not a state rule: if a deeper reorg occurs, §11.3 rollback still applies and numbers follow the new canonical chain.

### 11.4 Content serving

Indexers and gateways serve an inscription's payload bytes with its declared MIME type. Serving is a read path only and has no effect on state. Gateways SHOULD serve HTML inscriptions from a separate origin with a restrictive Content-Security-Policy, since inscribed HTML is arbitrary code by design; that is a display-safety rule, not a validity rule.

---

## 12. Versioning

- This document is **protocol v1**. The spec document itself is versioned (`v1.0`, `v1.1`, …) for clarifications that do not change state rules; any change to state rules is a new protocol version.
- **In-band identification:** every JSON op carries its namespace in `p`. Ops MAY include a `"v"` field (integer); when absent, `v` is `1`. Indexers MUST ignore ops whose `v` exceeds the highest version they implement.
- **In-band announcement:** a future version is announced by an op inscribed by `PROTOCOL_AUTHORITY`:

  ```json
  {"p":"rtbnxh","op":"version","v":2,"activation_block":1234567}
  ```

  The announcement is valid only from `PROTOCOL_AUTHORITY`. From `activation_block` onward, indexers that implement v2 apply v2 rules to ops marked `"v":2`; v1 indexers continue to ignore them, so the two states diverge **by design and in the open**, never silently. No version activates without an on-chain announcement at a stated future block.
- Content inscriptions (non-JSON) are not versioned; creation, ownership, and transfer rules for them change only by a new protocol version announced as above.

---

## 13. Security and failure conditions (summary)

This section consolidates the failure and security rules stated normatively in §§3–12. It introduces **no new rules**; in any conflict, the referenced section governs.

### 13.1 Failure philosophy

- **Invalid operations are skipped, never fatal** (§11.2). A failed creation candidate, an invalid op, or an unowned ID in a transfer mutates nothing, and processing continues. There is no error state: a conforming indexer MUST NOT halt, fork its rules, or apply discretion on any input.
- **Rules govern recognition, never the chain's contents** (§1). Inscribed bytes are permanent and cannot be deleted or edited by anyone; this spec only defines what indexers and front-ends recognize as valid state.

### 13.2 Failure conditions and their outcomes

| Condition | Outcome | Reference |
|---|---|---|
| Transaction failed, is a contract creation, has non-UTF-8 or unparseable calldata, a non-allowlist MIME type, or a payload over `MAX_PAYLOAD_BYTES` | Not an inscription: no number, no state; oversize payloads are never truncated or partially recognized | §3.1, §3.5, §3.6 |
| Calldata byte-identical to an earlier valid creation | Duplicate: invalid as a creation, regardless of sender | §3.4 |
| Transfer names an inscription ID the sender does not own | That ID is ignored individually; the remaining IDs in the same transaction still transfer | §4.2 |
| Contract transfer event emitted by a non-owner | Event ignored | §4.3 |
| Collection join where the creator did not own the key at creation | Valid inscription, but not a collection member | §6.2 |
| `royalty_bps` out of range in a collection key | The royalty declaration is void; the collection itself remains valid | §6.1 |
| Edition stamp claims an occupied slot, or is malformed / `x > N` | Valid standalone inscription, but no edition-set membership | §7.2 |
| Token deploy failing any app-binding condition (app missing, not `text/html`, not owned by the deployer, missing or mismatched `;parent=`) | Deploy is void: indexers MUST ignore it entirely, no token is created, and the tick remains available to a later conforming deploy | §9.2 |
| Mint against an undeployed or exhausted tick; transfer note exceeding the creator's available balance; malformed amounts (excess fractional digits, negative, non-numeric) | Op is invalid and ignored; valid mints are clipped to `min(amt, lim, remaining supply)` rather than partially rejected for size | §9.3, §9.4, §9.5 |
| JSON that is malformed, or whose `p`/`op` is unknown | A plain inscription (if it satisfies §3) with no op effect; ops never throw | §10 |

### 13.3 Security considerations

- **Reorgs:** on a reorganization, indexers roll back all state derived from orphaned blocks to the fork point and replay the new canonical blocks; because state is a pure function of the canonical chain, rollback-and-replay always reconverges. Finality (`FINALITY_DEPTH`) is a confidence label for front-ends, not a state rule (§11.3).
- **Royalties:** enforcement exists only inside conforming marketplace escrows at settlement. Peer-to-peer transfers cannot be forced to pay, and conforming front-ends MUST NOT claim otherwise (§8.2, §8.3).
- **Content serving:** inscribed HTML is arbitrary code by design. Gateways SHOULD serve HTML inscriptions from a separate origin with a restrictive Content-Security-Policy; this is a display-safety rule, not a validity rule (§11.4).
- **Version changes:** a new protocol version takes effect only via an in-band `version` op from `PROTOCOL_AUTHORITY` at a stated future activation block; divergence between indexers on different versions is by design and announced, never silent (§12).

---

## Appendix A — Worked examples

**Create an app (single-file HTML, ≤ 65 KB):**

```
to:       MINT_ADDRESS  (inscribe to myself)
calldata: data:text/html;name=Killah%20Drum%20Pad;base64,PCFkb2N0eXBl…
→ inscription #N, ID = 0x<tx hash>, owner = sender (mint-address exception)
```

**Create a collection with a 10% royalty:**

```json
{"p":"rtbnxh","op":"collection","name":"Killah Cuts Vol. 1","royalty_bps":1000,"royalty_recipient":"0x1111111111111111111111111111111111111111"}
```

**File an item into it at creation:**

```
data:image/webp;name=Neon%20Cover;parent=0x<collection key ID>;base64,UklGR…
(valid membership only if the creator owns the key at that block)
```

**Deploy an app-bound token** (deployer owns app inscription `0x<app id>`):

```
data:application/json;parent=0x<app id>,{"p":"rtbnxh-20","op":"deploy","tick":"drumpad","max":"21000000","lim":"1000","dec":18,"app":"0x<app id>"}
```

**Mint and transfer:**

```json
{"p":"rtbnxh-20","op":"mint","tick":"drumpad","amt":"1000"}
{"p":"rtbnxh-20","op":"transfer","tick":"drumpad","amt":"250"}
```

**Transfer an inscription (EOA):** a transaction from the owner to the recipient whose calldata is exactly the 32-byte inscription ID (concatenate up to 64 IDs for bulk).

---

## Appendix B — Design decisions made in this draft

Recorded honestly: the following were **not** specified by DeWayn or the research reports and are the drafting author's calls, open to revision before genesis. Everything else in this spec restates DeWayn's rulings (65 KB cap; app-bound tokens; objkt-style editions and royalties) or the adopted Ordihood rule set.

1. **Namespaces** `rtbnxh` / `rtbnxh-20` (reports suggested e.g. `{"p":"rtbnxh"}` without fixing the token namespace string).
2. **Mint-address exception kept**, with the address value left TBD as a launch parameter (the RTBNXH chain ID is not yet fixed).
3. **`FINALITY_DEPTH = 2`**, carried over from Ordihood; and finality defined as a label, with unbounded rollback-and-replay as the actual reorg rule.
4. **Dedupe key = SHA-256 of exact calldata bytes** (Ordihood's rule), which is precisely what makes payload-identical editions possible.
5. **Cap measured on decoded payload bytes** (65536), so base64 overhead is not charged to creators; `65536` chosen as the meaning of "65 KB".
6. **Base64 required for non-text types**; mediatype omission defaults to `text/plain`.
7. **Edition set key includes creator and parent**, first-claim-wins per slot, later slot claims valid-but-standalone.
8. **Royalty cap 2500 bps (25%)**, mirroring objkt's maximum; royalty settable once via `meta` if not declared at collection creation.
9. **Token mechanics**: tick format `^[a-z0-9_]{1,32}$`, `dec` default 18 (max 18), amounts as decimal strings converted to integer base units, mint clipping, transfer-note accounting — all following the BRC-20/rhc-20 model where the reports were silent on exact formats.
10. **App qualification = `text/html` only** in v1, and deploy validity requires both the JSON `app` field and a matching `;parent=` binding.
11. **Versioning mechanism**: optional `"v"` field plus a `PROTOCOL_AUTHORITY` `version` op with an activation block (no such mechanism exists in Ordihood; this is new).
12. **Within-transaction processing order** (creation → transfer effect → events by log index) stated explicitly; Ordihood's docs do not fix this order.

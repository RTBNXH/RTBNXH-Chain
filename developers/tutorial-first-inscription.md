# Tutorial — Your First Inscription, Transfer, and App-Bound Token

A guided run through examples 02 → 04: inscribe a working HTML app,
transfer an inscription, then deploy an rtbnxh-20 token **bound to an
app you own** — the flow that defines RTBNXH ("no app, no token",
protocol spec §9.2).

Everything runs on the **local devnet** (chain ID 31337, a placeholder —
not a registered chain ID). Nothing here touches a real network or real
funds: the signing key is Hardhat dev account #0, a publicly known
DEV-ONLY account.

## 0. Setup

```bash
# Terminal 1 — the devnet
cd chain/devnet && npm install && npm run node     # http://127.0.0.1:8545

# Terminal 2 — the SDK workspace
cd developers && npm install
```

## 1. Inscribe an app (example 02)

```bash
node examples/02-inscribe-hello.js
```

What happens, in protocol terms (§3):

1. The SDK builds a **data URI** from the app:
   `data:text/html;name=Hello%20RTBNXH,<percent-encoded HTML>`.
   The payload is 273 bytes — the cap is **65,536 bytes of decoded
   payload** (§3.5), and the builder enforces it before sending (the
   example proves this by attempting a 65,537-byte payload and printing
   the rejection).
2. The data URI, as UTF-8 bytes, becomes the **calldata** of a
   transaction addressed to the **mint address**. Sending to the mint
   address is the standard "inscribe to myself" path: §4.1 makes the
   *sender* the first owner.
3. The inscription's **ID is the transaction hash** (§3.3). There is no
   registry contract and no mint function — identity is the hash, and
   ownership is state that indexers derive by replaying transactions.
4. The example reads the transaction back and decodes its calldata with
   the SDK's `parseDataUri` — the same parse the reference indexer
   performs — and confirms the content round-trips byte-for-byte.

## 2. Transfer it (example 03)

```bash
node examples/03-transfer-inscription.js
```

A transfer (§4.2) is a transaction **to the recipient** whose calldata
is **exactly the 32-byte inscription ID** — no contract call, no
approval. The example creates a note, transfers it to account #1, then
fetches the transfer transaction and verifies its form on-chain:
`input == inscription ID`, 32 bytes, `to == recipient`.

Two consequences worth internalizing:

- A transfer moves *every* listed ID the sender owns (up to 64 IDs can
  be concatenated for a bulk transfer); IDs the sender doesn't own are
  ignored individually.
- Because a bare transfer carries no payment, **royalties cannot apply
  to it** (§8.3). Sales that pay royalties settle through escrow
  contracts (example 05), which move inscriptions by emitting the §4.3
  `rtbnxh_protocol_Transfer` event.

## 3. Deploy an app-bound token (example 04)

```bash
node examples/04-deploy-app-token.js
```

The full §9.2 flow:

1. **Inscribe the app** — a small drum-pad page. Only `text/html`
   inscriptions qualify as binding apps (§9.2.2).
2. **Build the deploy** with `inscriptions.buildDeploy({ tick, max, lim,
   dec, app })`. The builder emits both halves of the binding:
   - the JSON op: `{"p":"rtbnxh-20","op":"deploy","tick":"minipad",
     "max":"21000000","lim":"1000","dec":18,"app":"0x<app ID>"}`
   - the data URI's `;parent=<app ID>` parameter (§9.2 condition 4).
3. **Validate client-side** with `validateDeployBinding` — nine checks
   covering the namespace, tick rules (§9.1), decimal-string amounts
   (§9.5), the app field, the parent binding, and (given an
   indexer-shaped app record) existence, MIME type, and deployer
   ownership. Indexers re-evaluate all of this at the deploy's exact
   position in canonical order (§11.1); a deploy that fails any
   condition is ignored entirely and the tick stays undeployed.
4. **Inscribe the deploy.** Its inscription ID is its tx hash; the token
   now exists in indexer state, permanently bound to the app.

The example ends with the negative control: the same deploy *without*
the `;parent=` binding validates as **invalid** — that is what an
indexer would do with it on-chain: nothing at all.

## 4. Where to go next

- **Mint** against your token: `inscriptions.buildMint({ tick: "minipad",
  amt: "1000" })`, inscribed like any op (§9.3 — mints clip to `lim`).
- **Move tokens** with transfer notes (§9.4): inscribe a `transfer` op
  (`buildTransferNote`), then transfer the *note inscription* (§4.2);
  its first ownership change credits the new owner.
- **Sell an inscription for ETH with a royalty**: example 05 walks the
  escrow market end-to-end.
- **Group pieces into a collection**: `inscriptions.buildCollectionKey`
  (§6.1), then add members with `;parent=<collection ID>` at creation
  (§6.2).

Real outputs for every step above: [EXAMPLES-VERIFIED.md](EXAMPLES-VERIFIED.md).

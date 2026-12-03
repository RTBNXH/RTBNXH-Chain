# RTBNXH — Ecosystem Architecture (Phase 6, Workstream 1)

**Date:** 2026-12-01 · **Companion documents:** [`standards.md`](standards.md)
(normative standards), [`ecosystem-manifest.json`](ecosystem-manifest.json)
(machine-readable component inventory).

The network's name is **RTBNXH**. Gas is **ETH**. The core application
protocol is the RTBNXH Inscription Protocol v1 (`protocol/`), in the
ORDIHOOD model: content lives in transaction calldata as data URIs,
ownership is derived state, and indexers — not contracts — are the
ownership source of truth for every surface.

**Status vocabulary used throughout:**

- **EXISTS** — implemented in the tree and, where the component is
  runnable in this environment, verified by execution. Caveats are
  stated per connection; EXISTS never means "deployed on a live RTBNXH
  network" (no such network exists yet).
- **DESIGNED** — specified and/or configured (config slots, compose
  services, validated deployment parameters) but not run end-to-end.
- **PLANNED** — no implementation yet; defined by this document set or
  by a Phase 6 workstream.

## Topology

```
                        ┌──────────────────────── USERS / CREATORS ─────────────────────────┐
                        │        wallets (EIP-6963 / EIP-1193 injected providers)           │
                        └───────┬──────────────────────┬──────────────────────┬─────────────┘
                                │ connect/sign         │ connect/sign         │ connect/sign
              ┌─────────────────▼───────┐   ┌──────────▼──────────┐   ┌───────▼────────────────┐
              │ PLATFORM                │   │ APPLICATION         │   │ AI COMMAND CENTER      │
              │ platform/               │   │ LAUNCHPAD           │   │ (Phase 6 WS7)          │
              │ gallery · viewer ·      │   │ (Phase 6 WS2/WS3)   │   │ agent directory · task │
              │ wizard · market · swap  │   │ factory pipeline →  │   │ queue · approvals      │
              │ bridge · governance     │   │ registry            │   │ PLANNED (ops-center    │
              └─┬───┬───┬───┬───┬───┬───┘   └──────┬──────────────┘   │ covers network ops)    │
                │   │   │   │   │   │              │ register/verify  └───────▲────────────────┘
                │   │   │   │   │   │   ┌──────────▼──────────────┐         │ incidents,
                │   │   │   │   │   │   │ APPLICATION REGISTRY    │         │ detectors
                │   │   │   │   │   │   │ (Phase 6 WS3) PLANNED   │         │
                │   │   │   │   │   │   │ record anchored to an   │   ┌─────┴──────────────┐
                │   │   │   │   │   │   │ inscription ID + hash   │   │ OPS CENTER         │
                │   │   │   │   │   │   └──────────┬──────────────┘   │ services/ops-center│
                │   │   │   │   │   │              │ reads            │ read-only; never   │
                │   │   │   │   │   │              │                    │ executes actions   │
   reads (REST) │   │   │   │   │   │              │                    └──▲───▲───▲─────────┘
        ┌───────▼───▼───▼──┐ │   │   │              │                       │   │   │
        │ REFERENCE INDEXER│ │   │   │              │              RPC      │   │   │ /stats,
        │ indexer/         │ │   │   │              │              polls    │   │   │ monitor API
        │ derived state:   │ │   │   │              │                       │   │   │
        │ inscriptions,    │ │   │   │              │              ┌────────┴┐ ┌┴──────────┐
        │ owners, content  │ │   │   │              │              │ TX      │ │ BRIDGE    │
        └───────▲──────────┘ │   │   │              │              │ MONITOR │ │ TRACKER   │
                │ scan (RPC) │   │   │              │              │ :8788   │ │ :8791     │
                │            │   │   │              │              └────▲────┘ └▲─────▲────┘
        ┌───────┴────────────┴───┴───┴──────────────┴───────────────────┴──────┴───┐ │
        │                    RTBNXH — Arbitrum Orbit / Nitro                      │ │ logs
        │   sequencer · validator · batch poster · RPC :8545 · WS · feed        │ │
        │   ┌─────────────────┐  ┌──────────────────┐  ┌───────────────────────┐  │ │
        │   │ RTBNXH token    │  │ InscriptionMarket│  │ Canonical bridge      │  │ │
        │   │ + VestingVault  │  │ + AMM (contracts/│  │ contracts (created by │  │ │
        │   │ contracts/src/  │  │ contracts/market)│  │ the Orbit deployment) │  │ │
        │   └─────────────────┘  └──────────────────┘  └──────────┬────────────┘  │ │
        └──────────────────────────────────────────────────────────┼───────────────┘ │
                                                                   │ batches /     │
                                                                   │ assertions    │
                        ┌──────────────────────────────────────────▼──────────────┐ │
                        │ PARENT CHAIN                                            │ │
                        │ testnet: Arbitrum Sepolia 421614 · production:          │ │
                        │ Arbitrum One 42161 (ADR-001, Proposed)                  │ │
                        └─────────────────────────────────────────────────────────┘ │
                                                                                    │
        ┌────────────────────────── EXPLORER ──────────────────────────┐           │
        │ Blockscout (infrastructure/ compose; built, never run)       │── RPC ────┘
        │ + Blockscout DB (own Postgres)                               │  + traces
        └──────────────────────────────────────────────────────────────┘

        Reference network (live today, read/verify source):
        Robinhood Chain 4663 — the indexer + platform run against it;
        RTBNXH's own catalog already lives there as ORDIHOOD inscriptions.
```

Developer-facing pieces sit beside the platform, not under it:
**Developer Hub** (`developers/` — SDK, docs, templates, examples,
faucet) consumes the same chain RPC and indexer API the platform does.
**Creator Technology Hub** (Phase 6 WS6) is PLANNED as a distinct
surface; today the platform *is* the creator surface (its work-type
taxonomy — Tools / Beats / Songs / Cover Art / Images / Text — is the
creator-first layer that exists).

## The five canonical journeys

### J1 — Inscribe an app

1. Creator writes a single-file HTML app (≤ 65,536 bytes decoded).
2. **Platform** inscribe wizard (or **SDK** `RtbnxhClient.inscribe` /
   `inscriptions` builder) builds the data URI, enforcing the §3.5 cap
   and §3.6 MIME allowlist *before* any signing — oversize input cannot
   be prepared, let alone sent. *(C1, C2 / C3)*
3. The wallet signs `eth_sendTransaction` addressed to the mint address
   (the §4.1 "inscribe to myself" path). *(C1)*
4. The **sequencer** orders the transaction; it lands in a block with
   the data URI as calldata.
5. The **indexer** scans the block, validates §3 (success, UTF-8 data
   URI, allowlist, cap, SHA-256 dedupe), assigns the next number,
   records creator = `tx.from` and owner = effective recipient. *(C5)*
6. **Platform** reads the record via the indexer REST API and renders
   the app in an iframe with `sandbox="allow-scripts"` and **no**
   `allow-same-origin`. *(C6)*

Every hop EXISTS today against the local devnet and, for
read/verification, against the live reference network (4663).

### J2 — Register an app (Application Registry, WS3)

1. The app already exists as an inscription (J1) — registration never
   precedes inscription; the registry record's `appId` **is** the
   inscription ID.
2. The creator submits a registration transaction carrying the record
   defined in [`standards.md`](standards.md) §S2 (name, version,
   creator, source repository, content hash, compatibility, test and
   security status, …).
3. A registry indexer (an indexer extension or registry-contract event
   consumer) materializes the record; **verification** recomputes
   SHA-256 over the inscription's decoded payload and compares it to
   the record's `contentHash`, and checks `creator` equals the
   inscription's creator address.
4. **Platform** and **Developer Hub** discovery read the registry;
   updates append a *new version record* — old versions are immutable
   (standards §S3).

Status: **PLANNED** (C29, C30). The anchoring layer it builds on
(inscriptions, content hashes, creator attribution) EXISTS.

### J3 — Deploy an app-bound token

1. Creator inscribes the app (J1) and owns it.
2. **Platform** Token deploy panel or **SDK**
   `inscriptions` deploy builder constructs the `rtbnxh-20` deploy:
   JSON `app` field naming the app inscription ID **and** `;parent=`
   binding in the data URI (spec §9.2). The platform refuses to prepare
   a deploy without a qualifying app — "No app, no token" is enforced
   in code, with per-check error messages. *(C2, C3)*
3. The deploy is inscribed like any other transaction.
4. Derivation applies §9.2's four validity conditions at the deploy's
   canonical position (app exists, `text/html`, deployer owned it,
   parent matches); a failing deploy is void and the tick stays open.
   **Today this derivation runs in the platform (in-browser, from
   records) and in the SDK validator** (`validateDeployBinding`, 9
   checks incl. a negative control). An indexer-side `rtbnxh-20`
   ledger is **PLANNED** — the reference indexer does not maintain one
   (see the divergence register in `standards.md`).

### J4 — Sell an inscription

1. Seller deposits: a §4.2 transfer transaction moves the inscription
   to the **InscriptionMarket** escrow contract. *(C10)*
2. Seller lists at a price; the **platform** Market view displays the
   listing and computes the §8.2 settlement split *exactly as the
   contract computes it* (BigInt wei): royalty
   `floor(P × royalty_bps / 10000)` to the collection's declared
   recipient, protocol fee `floor(P × 200 / 10000)`, remainder to the
   seller. *(C8)*
3. Buyer calls `buy()` (prepared by the platform or **SDK**
   `MarketClient`, C9); the contract pays all three parties as pull
   payments in the same settlement and emits the §4.3
   `rtbnxh_protocol_Transfer` event delivering the inscription to the
   buyer. *(C10)*
4. The **indexer** honors the contract-transfer event (emitter must be
   the current owner) and ownership updates on every surface. *(C11 —
   see flag: the reference indexer implements this for the
   `ordihood_protocol_Transfer` event on 4663; support for the
   RTBNXH-named event is PLANNED.)*

Contract side EXISTS and is test-proven locally (26/26); live trading
is gated — `CHAIN_CONFIG.marketAddress` ships empty and public trading
awaits independent review.

### J5 — Vote

1. At genesis, the **RTBNXH token** (ERC20 + Permit + Votes, 21M minted
   once, no mint function) is deployed on RTBNXH with each allocation
   bucket locked in a **VestingVault**. *(verified locally: 20/20
   Hardhat + 20/20 Foundry, genesis rehearsal exact to the wei)*
2. A holder activates voting power by delegating (`delegate(address)`);
   the **platform** Governance view prepares that exact call behind
   wallet gating and reads balances via `eth_call balanceOf` once the
   token address is configured. *(C27)*
3. Proposals and voting run through a Governor + Timelock pair reading
   the token's checkpoints — **PLANNED** (C28): no Governor contract
   exists yet; the token was deliberately built votes-ready so none is
   needed to migrate later. Treasury *reporting* exists as display
   (allocation/vesting tables computed from the contract's constants);
   treasury *transfers* remain owner-gated and are not wired to any
   interface.

## Connection inventory

| # | From → To | Mechanism | Status | Evidence |
|---|---|---|---|---|
| C1 | Platform → Wallet | EIP-6963 discovery, EIP-1193 requests, EIP-3085 add/switch network | EXISTS | `platform/`; harness-verified gating (live-wallet behavior untested — no injected provider in the build env) |
| C2 | Platform → Chain RPC | `eth_sendTransaction`, `eth_getBalance`, `eth_call` via the connected wallet | EXISTS | `platform/` CHAIN_CONFIG; executed against 4663 reference + devnet |
| C3 | SDK → Chain RPC | ethers v6; explicit-nonce sends (`sdk/rpc.js`) | EXISTS | `developers/examples/` 01–05 executed, outputs in `developers/EXAMPLES-VERIFIED.md` |
| C4 | Faucet → Chain RPC | Drips from a dev account; per-address/IP cooldowns, daily cap | EXISTS | `developers/faucet/`; verified locally incl. HTTP 429 rate-limit proofs |
| C5 | Chain → Reference indexer | Indexer polls RPC, replays protocol rules, writes SQLite | EXISTS | `indexer/`; proven against live Robinhood Chain (4663) data |
| C6 | Indexer → Platform | REST API (`/inscriptions`, `/inscription/:n`, `/address/:a/inscriptions`, `/content/:n`, `/stats`) is the platform's primary data source | EXISTS | `indexer/src/server.js`; platform fetch path wired with an honestly-labeled sample fallback (hosted deployment not yet run) |
| C7 | SDK → Indexer | `IndexerClient` typed wrappers; `IndexerError` carries status + server message | EXISTS | `developers/sdk/indexer.js`; written against the real server code — not yet integration-tested against a live indexer instance |
| C8 | Platform → InscriptionMarket | Settlement split mirrored in BigInt; buy flow builds the full prepared transaction | EXISTS | `platform/` Market view; split proven to the wei on fixtures (send activates when `marketAddress` is configured) |
| C9 | SDK → InscriptionMarket | `MarketClient` deposit/list/buy/cancel/reclaim/withdraw; ABI exported from the compiled contract project | EXISTS | `developers/sdk/market.js`; example 05 executed end-to-end locally |
| C10 | InscriptionMarket ↔ Protocol | Custody in via §4.2 transfer tx; delivery out via §4.3 `rtbnxh_protocol_Transfer` event; settlement per §8.2 | EXISTS | `contracts/market/`; 26/26 tests incl. reentrancy attack test |
| C11 | Indexer → §4.3 contract-transfer event | Indexer honors owner-emitted transfer events | PLANNED | Reference indexer honors `ordihood_protocol_Transfer` on 4663; the RTBNXH-named event (`rtbnxh_protocol_Transfer`, spec §4.3) is not yet implemented in the indexer — see `standards.md` divergence D1 |
| C12 | Platform → AMM | Swap quotes mirror `RtbnxhLibrary.getAmountOut` line-for-line (0.3% fee) | EXISTS | `platform/` Swap view; quotes match the contract formula on fixtures (execution gated on AMM deployment + independent review) |
| C13 | Ops center → Chain RPC | Read-only collectors: head, chain ID, `eth_syncing`, `finalized` tag, disk | EXISTS | `services/ops-center/`; live-verified (VERIFICATION.md) |
| C14 | Ops center → Tx monitor | Polls `/api/status` + `/api/txs` | EXISTS | `services/ops-center/`; live-verified |
| C15 | Tx monitor → Chain RPC | Polls the block stream; relay submits pre-signed txs | EXISTS | `services/tx-monitor/`; verified end-to-end on the devnet (VERIFICATION.md) |
| C16 | Bridge tracker → Parent + RTBNXH RPCs | Polls `eth_getLogs` on both chains; folds events into ticket/withdrawal lifecycles; escrow reconciliation | EXISTS | `bridge/tracker/`; proven against real local EVM receipts in the rehearsal (`bridge/REHEARSAL.md`) — canonical contracts await rollup deployment |
| C17 | Platform → Bridge tracker | Bridge view status lookup by tx hash via `CHAIN_CONFIG.bridgeApiUrl` | DESIGNED | Slot ships empty; unconfigured, the view states it cannot answer rather than fabricating a status |
| C18 | Platform → Tx monitor | Network view pulls `/api/status` via `CHAIN_CONFIG.txMonitorUrl` | DESIGNED | Slot ships empty; otherwise stats are computed from the data layer with the source labeled |
| C19 | Ops center → Indexer | Indexer-lag detector polls `/stats` when `INDEXER_URL` is set | DESIGNED | Collector implemented and code-reviewed against the real `/stats` shape; verified only in its unconfigured state |
| C20 | Ops center → Explorer | Explorer health detector polls `EXPLORER_URL` | DESIGNED | Implemented; no explorer exists yet to point it at |
| C21 | Nitro node → Parent chain | Batch posting + assertions via parent RPC + Beacon API | DESIGNED | `infrastructure/docker-compose.yml` (10 services) authored + config-validated; never run (no Docker host in the build env) |
| C22 | Blockscout → Nitro node | Indexes blocks/txs via RPC + traces; contract verification API | DESIGNED | Configured in `infrastructure/`; never run |
| C23 | Indexer → Postgres (production topology) | Compose `indexer-db` (Postgres 16) as the production store | DESIGNED | Compose defines it; the reference indexer itself runs on SQLite (`node:sqlite`) — storage is an implementation choice, the API is the standard (divergence D6) |
| C24 | Platform → Faucet | Developers view POSTs `{address}` to `CHAIN_CONFIG.faucetUrl` | DESIGNED | Slot ships empty; unconfigured state honestly admits nothing was sent |
| C25 | Testnet package → Arbitrum Sepolia | Official Chain SDK `createRollup` workflow with a hard balance gate | DESIGNED | `chain/testnet/`; config SDK-validated against the live parent RPC; dry-run gate proven; execution awaits funding + owner go |
| C26 | Analytics ← Indexer + Ops center + Platform | Ecosystem analytics assembled from `/stats`, ops-center API, platform Network view | DESIGNED | All sources exist; no unified analytics service or schema yet |
| C27 | Platform → RTBNXH token | Governance view: `balanceOf` read, `delegate(address)` prepared call, allocation/vesting computed from contract constants | EXISTS | `platform/` Governance view; sums to exactly 21,000,000 at both founder settings (activates on a network when `rtbnxhTokenAddress` is set at genesis) |
| C28 | Governor + Timelock → RTBNXH token | Proposals/voting over ERC20Votes checkpoints | PLANNED | Token is votes-ready from genesis; no Governor contract exists yet |
| C29 | Application Registry → Protocol + Indexer | Registration record anchored to inscription ID + content hash; verification recomputes the hash from the indexed payload | PLANNED | Phase 6 WS3; record standard defined in `standards.md` §S2 |
| C30 | Application Registry → Platform + Developer Hub | Registered-app discovery and verification display | PLANNED | Phase 6 WS3/WS5 |
| C31 | AI Command Center → Ops center + agent fleet | Agent directory, task queue, approvals, activity logs | PLANNED | Phase 6 WS7; the ops center covers *network* ops only and is read-only by architecture |
| C32 | Creator Technology Hub → Platform + Protocol | Creator tooling layer over app-linked inscriptions | PLANNED | Phase 6 WS6; the platform is the interim creator surface |
| C33 | Canonical bridge contracts → Platform Bridge view | Deposit/withdraw actions against Inbox/ArbSys/Outbox from the filled bridge config | PLANNED | Contracts are created by the Orbit deployment itself; config template + activation order exist in `bridge/` |

### Tally

| Status | Count | Connections |
|---|---|---|
| EXISTS | **16** | C1–C10, C12–C16, C27 |
| DESIGNED | **10** | C17–C26 |
| PLANNED | **7** | C11, C28–C33 |
| **Total** | **33** | |

Reading of the tally: everything a user can *do* locally today —
inscribe, transfer, deploy a bound token, trade through escrow, quote
a swap, delegate — is wired end-to-end. The DESIGNED band is almost
entirely "activates at rollup deployment / first Docker host" (bridge
UI wiring, explorer, node→parent). The PLANNED band is the Phase 6
layer itself (registry, launchpad, command center, creator hub,
governor) plus one indexer gap (C11).

## Interim surfaces (so nothing is double-counted)

- **Launchpad** — no separate product exists. The platform's inscribe
  wizard + token deploy panel are the launch path today; WS2/WS3 build
  the factory + registry on top of them.
- **Creator Hub** — the platform's creator-first taxonomy and gallery
  are the interim surface (C32).
- **Explorer** — for the reference network, the platform links the
  Robinhood Chain Blockscout; RTBNXH's own Blockscout is C22.
- **Governance** — token + platform display/delegation exist (C27);
  proposal machinery is C28.

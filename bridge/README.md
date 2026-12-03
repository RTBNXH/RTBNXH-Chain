# RTBNXH — Bridge

The canonical Arbitrum bridge integration package for RTBNXH.

**Status: integration package complete; the bridge itself does not
exist yet.** The canonical bridge is not a contract we write — it is
created *by* the Orbit rollup deployment. Until a rollup is deployed
(with the owner's authorization), there are no bridge addresses, and
this package deliberately contains none. Everything here is built so
that the day the rollup exists, the bridge becomes configuration,
not new code.

The name of the network is **RTBNXH**. Gas is **ETH** (ADR-001), so
the bridge's primary asset path is the native ETH bridge; ERC-20
gateways are a separate, later activation.

## Contents

| Path | What it is |
|---|---|
| `bridge-config.template.json` | The bridge configuration schema every RTBNXH component consumes. All addresses are `OWNER_DEPLOYMENT` placeholders. |
| `tracker/server.js` | Bridge tracking service (Node, zero heavy dependencies). Reconstructs ticket/withdrawal lifecycles from raw event logs and receipts; reconciles escrow balances. |
| `tracker/arbitrum-events.json` | The canonical Arbitrum bridge event table (Inbox, Bridge, Outbox, ArbSys, ArbRetryableTx, ERC-20 gateways) with sources and mechanically computed topic0 hashes. |
| `rehearsal/` | REHEARSAL-ONLY contracts + driver used to prove the tracker against real EVM receipts on local Anvil nodes. **Not the canonical bridge.** |
| `REHEARSAL.md` | The rehearsal evidence record: tx hashes, receipts, tracker state transitions, failure tests, balance cross-checks. |

## Where each config value comes from

Every `OWNER_DEPLOYMENT` field in `bridge-config.template.json` is an
**output of the Orbit deployment**, filled in at deploy time from
primary sources — never chosen, guessed, or copied from another chain:

1. **Core contracts** (`rollup`, `bridge`, `inbox`, `sequencerInbox`,
   `outbox`, `rollupEventInbox`, `challengeManager`, `adminProxy`):
   created on the parent chain in the single `RollupCreator.createRollup`
   transaction. The deployment receipt and its `RollupCreated` event
   carry the addresses; the deployment tooling (Orbit SDK) also writes
   them to its deployment output file. The config records that
   transaction's hash in `coreContracts.deploymentTxHash` so every
   address is independently re-derivable from the parent chain itself.
2. **Parent chain**: whichever option the owner ratifies under
   ADR-001 — Ethereum (L2) or Arbitrum One (L3, recommended). The
   template carries both; `parentChain.selected` is set once, at
   ratification.
3. **Withdrawal challenge period**: a rollup creation parameter
   (`confirmPeriodBlocks`, denominated in parent blocks). After
   deployment it is read back from the Rollup contract, and the
   tracker is configured with the resulting seconds value. The
   template's approximations (~6.4 days per hop) are documentation,
   not configuration.
4. **Token gateways** (`l1/l2GatewayRouter`, ERC-20 and WETH gateway
   pairs, L2 WETH): a **separate** deployment of the Arbitrum token
   bridge contracts performed after the rollup exists, followed by
   registering each gateway in both chains' routers. ETH needs no
   gateway — it moves through the Inbox/ArbSys path natively.
5. **Precompiles** (`arbSys` `0x…64`, `arbRetryableTx` `0x…6E`,
   `arbGasInfo` `0x…6C`): Nitro protocol constants, identical on
   every Orbit chain. These are the only real addresses in the file.

## The tracker

```
cd tracker
TRACKER_CONFIG=<config.json> node server.js     # default port 8791
```

The tracker is configured with two chains (parent + RTBNXH), each
with an RPC URL and a set of contracts + event tables. It polls
`eth_getLogs`, decodes events generically from the tables (signature,
topic0, ordered indexed/non-indexed field lists), folds them into
lifecycle records, and serves:

| Route | Returns |
|---|---|
| `GET /api/bridge/status` | Watched chains, scan heads, event/ticket/withdrawal counts |
| `GET /api/bridge/tickets` | All retryable tickets with state + full event history |
| `GET /api/bridge/withdrawals` | All withdrawals with state (incl. computed `ready`) |
| `GET /api/bridge/txs/:hash` | The transaction on either chain, its receipt status, its decoded bridge events, and the ticket/withdrawal records it touched |
| `GET /api/bridge/address/:addr` | All tickets and withdrawals involving an address |
| `GET /api/bridge/reconciliation` | Event-derived totals vs the escrow contract's actual balance, with the formula stated in the response |

Lifecycle states — deposits: `created → redeemed | expired`;
withdrawals: `initiated → challenge → ready → executed`. States are
derived only from observed events. `ready` is labeled a computation,
not an observation: true readiness is enforced on-chain by the
Outbox at execution time. In production the tracker decodes the
canonical events in `tracker/arbitrum-events.json` (sources: the
nitro-contracts `IBridge`/`IInbox`/`IOutbox` interfaces, the ArbSys
and ArbRetryableTx precompile ABIs, and the token-bridge gateway
interfaces; every topic0 is `keccak256(signature)`, computed with
`cast sig-event`).

**Proven, not just written:** the tracker was driven end-to-end
against real (local) EVM receipts in the rehearsal — see
`REHEARSAL.md` for hashes, state transitions, the double-redeem and
early-execution rejections, and the reconciliation catching a real
committed-but-unclaimed refund as a visible mismatch before settling
to an exact match.

## How the platform Bridge view integrates

The platform's Bridge view (built separately) is a front-end over
this package; it holds no bridge logic of its own:

- **Network parameters** (chain IDs, RPC URLs, explorer links) come
  from `chain/configs/`; **bridge parameters** (contract addresses,
  challenge period, gateway types) come from the filled-in version of
  `bridge-config.template.json`. One source each, no duplication.
- **Status display** calls the tracker's `/api/bridge/txs/:hash` and
  `/api/bridge/address/:addr` — a user pastes a deposit or withdrawal
  hash and sees the lifecycle state the tracker derived from chain
  events, never a front-end guess.
- **Deposit/withdraw actions** are wallet transactions against the
  canonical contracts from the config (Inbox `createRetryableTicket`
  for ETH deposits; ArbSys `sendTxToL1` for withdrawals; Outbox
  `executeTransaction` for post-challenge claims). The view is
  disabled — visibly, with the reason — until the config contains
  real deployment addresses.
- **Reconciliation display** calls `/api/bridge/reconciliation`; a
  `match: false` result is shown as an alert state, not rounded away.

## What activates at rollup deployment

In order, once the owner authorizes deployment (gates below):

1. Rollup created on the ratified parent → core contract addresses
   harvested from the deployment receipt into the config.
2. `confirmPeriodBlocks` read back → tracker `challengePeriodSeconds`
   set; tracker pointed at the canonical contracts + production event
   table; `/api/bridge/reconciliation` starts reporting against the
   real Bridge escrow.
3. Platform Bridge view enabled for ETH deposits/withdrawals.
4. Token bridge deployed + gateways registered → ERC-20 paths
   enabled per token, WETH gateway last. (Separate owner-visible
   step; not implied by step 1.)

## Owner-approval gates

Per the Phase 2 directive §P, none of the following happen on an
agent's own authority, and this package is built to stay inert
until they are granted:

- **Public bridge activation** — explicit owner approval.
- **Rollup deployment itself** — requires the directive's production
  approvals (settlement ratification under ADR-001, infrastructure
  budget, deployment network, contract addresses, security
  assessment).
- **Funding** sequencer / batch-poster / validator wallets.
- **Token issuance and public trading** — separate approvals; the
  bridge package moves ETH and (later) existing ERC-20s only.

## Running the rehearsal yourself

```bash
anvil --port 8645 --chain-id 31337 --block-time 1   # parent stand-in
anvil --port 8646 --chain-id 31339 --block-time 1   # RTBNXH stand-in
cd rehearsal && forge build
# deploy both contracts (see REHEARSAL.md for exact commands/addresses)
cd ../tracker && TRACKER_CONFIG=../rehearsal/tracker-config.json node server.js
cd ../rehearsal && ./drive.sh stage1 && ./drive.sh stage2 && ./drive.sh stage3 && ./drive.sh stage4
```

The rehearsal contracts are models with a trusted relayer role and a
timer-based challenge — they exist to exercise the tracker and are
labeled REHEARSAL-ONLY in every file. They must never be deployed to
a live network or described as the canonical bridge.

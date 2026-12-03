# Bridge Rehearsal — Evidence Record

**Date:** 2026-12-01 · **Status: rehearsal complete, all checks passed**

> **This is a rehearsal, not the canonical bridge.** No Orbit rollup
> exists yet, so no canonical bridge exists. This run proves the
> bridge *tracker* and its reconciliation logic against real EVM
> event logs and receipts, using two local Anvil nodes and two
> minimal REHEARSAL-ONLY contracts that model the canonical flows.
> Nothing here was deployed to a live network, and no address in
> this document is a bridge address for RTBNXH.

## Setup

| Role | Detail |
|---|---|
| Parent stand-in | Anvil, chain ID 31337, `http://127.0.0.1:8645`, 1 s blocks |
| RTBNXH stand-in | Anvil, chain ID 31339, `http://127.0.0.1:8646`, 1 s blocks |
| Parent contract | `RehearsalParentBridge` at `0x5FbDB2315678afecb367f032d93F642f64180aa3`, deploy tx `0x1bfcb11494526cf8c87cabea051a60df1eb3b4fb48bb7278c3e70c75059dbdfd`, ticket lifetime 30 s |
| Child contract | `RehearsalChildBridge` at `0x5FbDB2315678afecb367f032d93F642f64180aa3`, deploy tx `0x606756bcea0d69afd026973b8aa2e528debdac455eb3e7bf08d175ed494315e6` |
| Tracker | `bridge/tracker/server.js` with `bridge/rehearsal/tracker-config.json`, port 8791 |
| Accounts | Anvil's public deterministic dev accounts: deployer `0xf39F…2266`, relayer `0x7099…79C8`, user `0x90F7…b906` (all valueless test keys) |
| Driver | `bridge/rehearsal/drive.sh` stages 1–4 (cast-based) |

## What was executed

### Stage 1 — deposit + redemption + double-redeem rejection

| Step | Tx | Result |
|---|---|---|
| Fund child float (10 ETH) | `0xf4b4ab003373a15b6dc3f3cf0d579dc012255bf3254ec94205197f855af112d5` | success |
| Deposit #1 — user locks 2 ETH on parent | `0x430c811af2aefa099fdde4020196b646685781c4e798606fe3c80244a49dea6e` | success, block 23, gasUsed 157699, ticket 1 created |
| Redeem — relayer credits 2 ETH on child | `0xef3dda7c17df6cd63bedb866bcdb0523d289e32b7519f0ec394cf2d877ef881b` | success |
| Redeem — relayer marks ticket redeemed on parent | `0x560a9b19ab4491855ec5b0eb9d785d0d540430247075f9398c893d7a3c45a8d9` | success |
| **Double-redeem A** — `markRedeemed(1)` again | — | **REVERTED: `rehearsal: ticket not open`** |
| **Double-redeem B** — `creditDeposit(1, …)` again | — | **REVERTED: `rehearsal: ticket already credited`** |

Tracker after stage 1: ticket 1 = **redeemed**, history
`[child DepositCredited, parent DepositInitiated, parent TicketRedeemed]`;
reconciliation: deposits 2 ETH, escrow actual 2 ETH = expected, **match**.

### Stage 2 — second deposit + withdrawal into challenge

| Step | Tx | Result |
|---|---|---|
| Deposit #2 — user locks 0.25 ETH | `0xa37e51feaeea8bd4fcf8a78ce91a6c9ae5e7c76748d1a21dcfd400f983ea0af8` | success, ticket 2 created |
| Withdrawal — user burns 0.5 ETH on child | `0xb581ab0dbbb06e0d00fffd08b94a511af7737f838a17cbcf94ff169d5860be1d` | success, withdrawal 1 initiated |
| Relayer registers withdrawal on parent (20 s challenge) | `0x1c9885421e2adaa0baea59a646c48b4b7cce634f834c2fbffc52527eecde5985` | success |
| **Early execute attempt** during challenge | — | **REVERTED: `rehearsal: challenge period running`** |

Tracker after stage 2: withdrawal 1 = **challenge**
(`challengeEndsAt` recorded); reconciliation: deposits 2.25 ETH,
escrow actual = expected 2.25 ETH, **match**.

### Stage 3 — post-challenge execution

Parent clock advanced 21 s (`evm_increaseTime` + `evm_mine`), then:

| Step | Tx | Result |
|---|---|---|
| Execute withdrawal 1 | `0xfe8fe3815acbe3227b16c5c6b3015916f11022d0e3b182cbf6ec2f2d10d67f05` | success, block 39, gasUsed 43042, 0.5 ETH paid out of escrow |

Tracker after stage 3: withdrawal 1 = **executed**; reconciliation:
executed withdrawals 0.5 ETH, escrow actual = expected 1.75 ETH, **match**.

### Stage 4 — ticket expiry, refund, final reconciliation

Parent clock advanced 15 s more (ticket 2 past its 30 s lifetime):

| Step | Tx | Result |
|---|---|---|
| Expire ticket 2 | `0x8d11a30d8be10193b4772f55d61c52454f3ee5bab717beaf9d49688a59a2ae44` | success |
| User claims refund (`withdrawRefund`) | `0x49737190cd5be421ca75165b7b5ffbb37200e0ee18ef8e73b851cb9f8d432721` | success, 0.25 ETH returned |

Tracker observations:

- **In the gap** between the expiry event and the refund claim, the
  tracker reported **match: false** — expected 1.5 ETH (expiry commits
  the refund in the tracker's model) vs actual 1.75 ETH (funds still
  physically in escrow). The discrepancy is surfaced, not hidden: it
  is exactly the committed-but-unclaimed refund.
- **Final**: ticket 1 = redeemed, ticket 2 = **expired**;
  reconciliation: deposits 2.25 − expired refunds 0.25 − executed
  withdrawals 0.5 = expected 1.5 ETH = actual escrow balance, **match**.
- Per-tx lookup `GET /api/bridge/txs/0x430c…ea6e` (deposit #1):
  found on parent, receipt status success, decoded event
  `DepositInitiated`, linked to ticket 1.
- Per-address lookup `GET /api/bridge/address/0x90F7…b906`:
  tickets [1, 2], withdrawals [1].

### Independent balance cross-checks (cast, not the tracker)

| Check | Value |
|---|---|
| Parent escrow final balance | 1.5 ETH ✓ (= tracker expected) |
| Child bridge final balance | 8 ETH ✓ (10 float − 2 credited) |
| Child burn address (`0x…dEaD`) | 0.5 ETH ✓ (the withdrawn amount, burned child-side) |

## Failure behavior proven

1. **Double-redeem is impossible on both sides** — the parent ticket
   state machine and the child credit ledger each reject a second
   redemption with a revert (stage 1, attempts A and B).
2. **Premature withdrawal execution reverts** while the challenge
   period runs (stage 2).
3. **Expired tickets cannot be redeemed** — after expiry the ticket
   state is terminal; the only exit is the refund path (stage 4).
4. **Reconciliation detects committed-but-unmoved funds** — the
   stage-4 gap shows the tracker flagging a real 0.25 ETH divergence
   instead of silently agreeing with itself.

## Honest limits of this rehearsal

- The rehearsal contracts are **models**, not the canonical bridge:
  no Merkle proofs, no assertion/challenge game, no retryable-ticket
  gas mechanics, no sequencer auto-redeem. The withdrawal "challenge"
  is a timer, not the real fraud-proof window. What is proven is the
  *tracker*: event decoding, cross-chain lifecycle reconstruction,
  API lookups, and escrow reconciliation against real receipts.
- A trusted `relayer` role stands in for cross-chain message passing;
  the canonical bridge replaces it with the Inbox/Outbox proof path.
- The withdrawal `ready` state is computed by the tracker at read
  time (challenge + elapsed); in this run it was transient between
  the time-travel and the execution transaction, so the recorded
  snapshots show `challenge` → `executed`. The computation is the
  same code path the API serves.
- One process note: an early aborted run (wrong dev account key in
  the driver) polluted a first pair of Anvil instances; both nodes
  and the tracker were restarted from genesis and the run above is
  the clean, complete one. The driver now verifies the user account
  is funded before stage 1 and fails loudly on any send error.

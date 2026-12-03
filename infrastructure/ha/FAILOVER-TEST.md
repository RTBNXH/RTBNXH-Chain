# RTBNXH — RPC failover proxy: local test record

**Date:** 2026-12-01 · **Component:** `infrastructure/ha/rpc-failover-proxy.js`
**Verdict: PASS** — HTTP JSON-RPC failover between two independent EVM
nodes demonstrated end-to-end, including `eth_sendRawTransaction`
passthrough before and after failover, and anti-flap failback.
**Scope honesty:** the upstreams were two local Anvil instances
(chain 31337), not Nitro nodes — no Docker host exists yet. What is
proven is the proxy's behavior (health detection, routing, failback);
Nitro replica sync itself is a Nitro property, exercised only on the
Docker host. The proxy is chain-agnostic JSON-RPC, so the result
carries over; the HAProxy overlay that fronts real replicas is
DESIGN-ONLY (see `ha-design.md`).

## Setup

| Role | Detail |
|---|---|
| Primary upstream | Anvil, `127.0.0.1:8551`, chain 31337, block-time 1s, default test mnemonic (acct0 `0xf39F…2266`) |
| Secondary upstream | Anvil, `127.0.0.1:8552`, chain 31337, block-time 1s, Ganache test mnemonic (acct0 `0x90F8…c9C1`) — a different mnemonic so `eth_accounts[0]` identifies which node served each request |
| Proxy | `127.0.0.1:8550`, `HEALTH_INTERVAL_MS=500`, `HEALTH_TIMEOUT_MS=400`, `FAILBACK_CHECKS=3` |
| Poller | `eth_accounts` via the proxy every 100 ms, timestamped (epoch ms) |

## Results

**Baseline.** `/__health` showed both upstreams UP, active = primary.
`eth_blockNumber` and `eth_accounts` via the proxy returned the
primary's answers.

**Cycle 1 — mid-request fallthrough.** Primary killed at epoch
`1796165473122`. The very next poller sample, at `1796165473199`
(**77 ms after the kill**, at 100 ms poll granularity), was already
served by the SECONDARY: the in-flight request to the dead primary
failed at transport level and the proxy retried it against the
secondary within the same client request. Proxy log:
`22:51:13.204Z request passthrough to http://127.0.0.1:8551 failed (fetch failed); trying next healthy upstream`.
No poller sample returned an error during the kill.

**Cycle 2 — health-loop failover + raw transactions.**
- Raw tx via proxy → PRIMARY: `eth_sendRawTransaction` (via `cast
  send`) succeeded, block 34, tx
  `0xaab9296316c691426c81c699896a0cbf17f5b97b55f325767576f401c48af21b`;
  recipient `0x000…dEaD` balance on the primary afterwards: exactly
  0.005 ETH (5 000 000 000 000 000 wei).
- Primary killed at `1796165515058`. Proxy log: `22:51:55.154Z
  upstream …8551 -> DOWN (fetch failed)`, `22:51:55.160Z active
  upstream: …8551 -> …8552` — **health-loop detection + switch in
  ≈0.10 s** (within one 500 ms probe interval).
- Raw tx via proxy → SECONDARY: succeeded, block 57, tx
  `0x379083b63dec537812baef970adc6b004b479a467458258825f3738bb81cdd03`;
  recipient balance on the secondary: exactly 0.007 ETH
  (7 000 000 000 000 000 wei). Passthrough of state-changing methods
  works on the failover target, not just reads.

**Failback (both cycles).** Primary restarted; the proxy required 3
consecutive OK probes before switching back, as designed:
- Cycle 1: restart at `1796165480242` → first PRIMARY poller sample at
  `1796165482129` (**1.89 s**, includes Anvil startup).
- Cycle 2: restart at `1796165519158` → proxy log `22:51:59.659Z
  upstream …8551 -> UP`, `22:52:00.660Z active upstream: …8552 ->
  …8551` (**1.50 s** after restart).
Failback is deliberately slower than failover: a node that answers one
ping and dies again never regains traffic.

## Headline numbers

| Metric | Measured |
|---|---|
| Failover (client-visible, mid-request fallthrough) | **≤ 0.08 s** (77 ms at 100 ms poll granularity; zero failed client requests) |
| Failover (health-loop detection + active switch) | **≈ 0.10 s** observed; bounded by the 500 ms probe interval in this config |
| Failback after primary restart | **1.5–1.9 s** (3 consecutive OK probes @ 500 ms + node startup) |

With production probe settings (2 s interval in the HAProxy overlay),
expect detection within ~2–4 s; the proxy's production defaults
(1 s interval) bound it at ~1–2 s. These are configuration bounds,
not guarantees — the measured values above are from this test's
500 ms configuration.

## Caveats recorded during the test

- A first pair of `cast send` attempts failed at the *client* (wrong
  CLI form — value passed positionally instead of `--value`) and never
  reached the proxy; the runs above use the corrected form. Recorded
  here so the empty early output is not mistaken for proxy behavior.
- Both Anvils ran with `--block-time 1` and no state persistence; the
  restarted primary came back as a fresh chain. On real replicas the
  restarted node resyncs from the sequencer feed before the proxy's
  health probes can pass on block height grounds — the proxy probes
  `eth_blockNumber` responsiveness only, so a *lagging but live*
  replica can receive traffic. Lag monitoring/alerting is an ops
  concern (ops-center indexer/RPC lag detectors), stated in
  `ha-design.md` §2.
- WebSocket was not tested: the proxy does not carry WS by design
  (see the header of `rpc-failover-proxy.js` for why).
- All test processes were stopped at the end; ports 8550/8551/8552
  verified closed.

# RTBNXH — Performance Baselines (Phase 5, Mission 5)

**Date:** 2026-12-01
**Label: LOCAL SIMULATION.** Every number in this report was measured against
local Anvil stand-in nodes (chain ID 31337, local placeholder) on a shared,
contended sandbox VM. These baselines measure **our stack's software overhead**
— client signing, RPC handling, the reference indexer's scan engine, Anvil's
state persistence. They do **not** measure Nitro production throughput, real
sequencer behavior, or public-network latency, and must never be quoted as
such. Baselines were taken **before** any optimization, per mission orders.

## Environment

| Item | Value |
|---|---|
| CPU | AMD EPYC 9D25, 4 visible vCPUs (~1.5 vCPU shared quota — other agents were running concurrently throughout) |
| RAM | 7.9 GB total, heavily contended (~0.7 GB free at start) |
| Node software | Anvil 1.10.1 (Foundry), block gas limit 30,000,000, base fee 1 gwei |
| Client runtime | Node.js 24.22.1; pure-JS secp256k1 signer written for this benchmark (`scripts/signer.mjs`, zero dependencies; Keccak imported read-only from the reference indexer's own module) |
| Benchmark instance | Anvil on `127.0.0.1:8549`, 10 dev accounts × 10,000 ETH (DEV-ONLY keys) |
| Shared instance | The live local-activation node on :8547 was touched **only** with 50 read-only `eth_blockNumber` probes and left running |

Raw results: `results/phase-a.json`, `results/phase-b.json`,
`results/phase-b2-indexer-dense.json`, `results/recovery.json`.
Scripts: `scripts/` (see *Rerun* at the bottom).

## 1. RPC latency — 200 sequential samples per method, 20 warm-up discarded

Instance A (:8549, block time 1 s), milliseconds:

| Method | p50 | p95 | p99 | max | mean |
|---|---|---|---|---|---|
| `eth_blockNumber` | 1.00 | 2.40 | 35.81 | 51.42 | 1.84 |
| `eth_getBalance` | 0.96 | 4.50 | 41.44 | 49.43 | 2.03 |
| `eth_call` (`totalSupply()` on the deployed RTBNXH token) | 0.80 | 6.58 | 36.59 | 56.17 | 2.27 |
| `eth_getTransactionReceipt` | 0.63 | 1.24 | 4.67 | 15.17 | 0.75 |

Read-only comparison on the shared :8547 instance (50 × `eth_blockNumber`):
p50 **0.62 ms**, p95 10.87 ms, max 54.73 ms.

Reading: median RPC round-trip on loopback is ~1 ms for every method. The
p99/max tail (35–56 ms) is shared-VM scheduling noise, not method cost — it
appears on all methods including the trivial `eth_blockNumber`.

## 2. Inclusion latency — 50 signed transfers each, sequential

| Mode | Wall p50 | Wall p95 | Wall max | Blocks to inclusion |
|---|---|---|---|---|
| Block time 1 s | **986 ms** | 1,011 ms | 1,025 ms | exactly 1 block, 50/50 samples |
| Instant automine | **7.1 ms** | 76.0 ms | 81.3 ms | exactly 1 block, 50/50 samples |

At 1 s block time, inclusion latency is the block time itself (submit → next
block), as expected. Under instant mining, submit→receipt is single-digit
milliseconds at the median.

## 3. Throughput

Client signing cost (pure-JS signer, in-process): **227 signs/s (4.4 ms/sign)**,
300 samples. This is the honest cost of signing without native libraries.

| Test | Result |
|---|---|
| Burst: 500 pre-signed txs submitted as fast as possible | All 500 accepted in 1.22 s (**409 submissions/s**), **0 errors**; all 500 mined within **2 blocks**; densest block held **374 txs** |
| Sustained: sign+send pipeline, 60 s window, 9 accounts | **7,099 submitted, 0 errors, 7,099 mined → 117.7 tx/s sustained** |

**Bottleneck: the client, not the node.** The sustained pipeline is a
single-threaded sign→submit loop: at 4.4 ms/sign plus submission round-trips
it tops out at ~118 tx/s. The node demonstrated clear headroom — it accepted
a 409/s burst and packed 374 transfers into a single block (374 × 21,000 =
7.85 M gas of the 30 M block limit; the gas-limit ceiling at 1 s blocks is
~1,428 transfers/block). Any production throughput claim requires a native
signer and parallel submission, and ultimately a real Nitro node — neither is
measured here.

## 4. Inscription cost curve — gasUsed vs payload size

Calldata of non-zero bytes (`0x61` repeated) sent to the protocol mint
address; receipts from instance A:

| Payload | gasUsed | Tx hash (prefix) |
|---|---|---|
| 1 KB (1,024 B) | 61,960 | `0x1af2b658…` |
| 16 KB (16,384 B) | 676,360 | `0xc47be889…` |
| 32 KB (32,768 B) | 1,331,720 | `0xd305dfb0…` |
| **65,536 B (protocol max)** | **2,642,440** | `0x87dfe079…` |

The 65,536-byte figure **exactly reproduces** the known EIP-7623 floor data
point (2,642,440 gas): at this size the floor price (21,000 + 40 gas/byte)
dominates the standard calldata cost, and the curve is linear in between
(≈40.3 gas/byte marginal). The protocol's 65 KB cap therefore costs a fixed,
predictable ~2.64 M gas per max-size inscription on Prague-rules EVMs.

## 5. Indexer processing speed — from-scratch sync, fresh DB

**Method note (important):** the indexer's CLI (`indexer/src/cli.js`)
hard-rejects any chain ID other than 4663, so it cannot target a local chain
as shipped. The sync below was driven through the indexer's **library API**
(`scanRange()` from `indexer/src/indexer.js`, with its own `Rpc` client and
SQLite store) — the identical scanning engine, **no indexer source files
modified**. The CLI gate is a finding for the indexer-hardening mission, not
something this benchmark worked around by editing code.

| Chain | Blocks | Txs | Time | Blocks/s | Txs/s | Inscriptions |
|---|---|---|---|---|---|---|
| Sparse (instance B: 250 inscription txs, 1/block, + 50 transfers) | 301 | 300 | 0.52 s | **580** | 578 | 250 candidates → **250 valid**, 0 duplicates, 0 malformed |
| Dense (instance A: burst + sustained transfer load) | 353 | 7,660 | 0.93 s | 380 | **8,240** | 0 candidates (no data-URI payloads on that chain — correct) |

Reading: per-block RPC fetch overhead dominates on sparse chains (~580
blocks/s); per-transaction processing is cheap — on dense blocks the same
engine sustains ~8,240 tx/s. Both runs are loopback against a local node;
against a remote RPC the block-fetch term would grow and dominate sooner.

## 6. Recovery time — restart from state file

Instance A was killed at head **313** (state file 16.4 MB, 7,660 txs) and
relaunched with the same `--state` file, polling every 25 ms:

| Milestone | Time |
|---|---|
| RPC responding (`eth_blockNumber`) | **1.695 s** |
| State fully available (`totalSupply()` returns exactly 21,000,000 RTBNXH; head resumed and advancing) | **1.703 s** |

Second data point (from `chain/local-activation/ACTIVATION-REPORT.md`, :8547
instance): stopped at block 141, relaunched from its 1,009,268-byte state
file, resumed advancing with token supply, founder-vault balance, governance
votes and the inscription transaction all intact — verdict PASS (that run
recorded no precise wall-clock timing; this report's 1.70 s is the measured
figure).

## 7. Storage growth — Anvil state file

| Checkpoint | Total txs on chain | State file bytes |
|---|---|---|
| After genesis deploy + latency/inclusion/inscription tests | 61 | 1,272,515 |
| After burst (500) + sustained (7,099) | 7,660 | 16,417,850 |

Delta: 7,599 txs → 15,145,335 bytes = **~1,993 bytes/tx ≈ 1.95 MB per 1,000
txs**. Caveat: Anvil's state dump is a JSON snapshot that also carries block
history, and the first checkpoint is dominated by contract storage from the
genesis deploy — so read the *delta* as the per-transaction figure, and do
not extrapolate it to a production client (Nitro's database growth profile
is entirely different and unmeasured).

## Headline summary

- RPC latency (loopback, local node): **p50 ≈ 1 ms** across methods; tail is VM noise.
- Inclusion: **986 ms at 1 s blocks** (= block time), **7.1 ms instant**.
- Throughput: **117.7 tx/s sustained** from a single-threaded pure-JS
  sign+send client; node accepted **409/s bursts** and packed **374 tx/block**
  — the client pipeline is the bottleneck, not the node.
- Max-size inscription: **2,642,440 gas**, exact match with the EIP-7623 floor reference.
- Indexer sync: **580 blocks/s sparse / 8,240 tx/s dense**, 250/250 inscriptions valid.
- Recovery from state file: **1.70 s** to full state availability.
- Storage: **~1.95 MB per 1,000 txs** in Anvil's JSON state dump.

## Rerun

```bash
cd benchmarks
# Instance A (block time 1s) + token genesis, then Phase A:
~/.foundry/bin/anvil --host 127.0.0.1 --port 8549 --chain-id 31337 --block-time 1 \
  --accounts 10 --balance 10000 --state $PWD/state-a/anvil-state.json --state-interval 5 &
# (deploy genesis: adapt chain/local-activation/deploy-genesis.sh to port 8549 — see scripts/deploy-genesis-8549.sh)
node scripts/test-signer.mjs   # signer self-test (address derivation + live transfer)
node scripts/phase-a.mjs       # -> results/phase-a.json
# Instance B (instant mining, fresh state) — stop A first:
~/.foundry/bin/anvil --host 127.0.0.1 --port 8549 --chain-id 31337 \
  --accounts 10 --balance 10000 --state $PWD/state-b/anvil-state.json --state-interval 5 &
node scripts/phase-b.mjs       # -> results/phase-b.json
# Dense indexer data point: restart instance A from state-a, then:
node scripts/phase-b2-indexer-dense.mjs   # -> results/phase-b2-indexer-dense.json
```

All benchmark nodes were stopped at the end of the run; the shared :8547
local-activation node was never stopped or loaded beyond the read-only probe.

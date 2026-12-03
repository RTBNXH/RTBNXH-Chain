# RTBNXH — Phase 5 Mission 1: Remediation Backlog

**Date:** 2026-12-01 · Priorities: **P0** = blocks the public testnet
or any production claim · **P1** = blocks production readiness ·
**P2** = hardening / scale / polish. Effort is engineering time only
(excludes waiting on gates). Gates: *none* · *funds* · *host* ·
*owner decision* · *external audit*.

## P0 — testnet & truth-in-status blockers

| # | Item | Serves | Effort | Gate |
|---|---|---|---|---|
| P0-1 | Add RTBNXH-Chain to the Muse GitHub App repository selection; push the 167-file tree; verify by read-back; write the sync record | Phase 2 §11 / Phase 3 P7 / Phase 4 §11 | 15 min (owner) + 30 min (eng) | owner decision (access) |
| P0-2 | Fund deployer `0xf2cc…36C5` to ≥ 1.5 Sepolia ETH **on Arbitrum Sepolia** (itemized target in `chain/testnet/README.md`) | Phase 4 §4 | 15 min once funds are in hand | funds |
| P0-3 | Provision / designate a Docker host (≥4 cores, ≥16 GB RAM, ≥100 GB disk) | Phase 3 P1–P3 / Phase 5 M3 | ½ day incl. setup | host (paid infra approval) |
| P0-4 | Execute `deploy-testnet.js --execute`; capture createRollup tx + core contracts into `chain/configs/`; register proposed chain ID 782694 in ethereum-lists/chains | Phase 4 §4 | ½ day | funds + owner decision (go) |
| P0-5 | First Nitro boot on the host from `generated/node-config/`; verify block production, batch posting to Arbitrum Sepolia, WS + RPC from off-host | Phase 3 P1–P2 / Phase 4 §4 | 1 day (rehearsal; expect first-run fixes) | host |
| P0-6 | Finish the indexer's live verification: publish final numbers into `indexer/README.md`, run `test/crosscheck.js` vs the Ordihood API, reconcile the ~19 RTBNXH inscriptions (diff = 0 or every diff rule-explained) | Phase 2 §5 / Phase 4 §6 | ½ day (scan already in flight) | none |
| P0-7 | Complete the Phase 4 §10 scan battery and publish findings into `docs/security.md`'s replacement structure (severity, evidence, remediation, retest) | Phase 4 §10 / Phase 5 M4 | 1 day (in flight) | none |
| P0-8 | Platform ↔ indexer integration run: indexer serving on its real API base, platform pointed at it, harness + manual pass; record one canonical API base in both READMEs | Phase 4 §7 | ½ day | none |

## P1 — production-readiness blockers

| # | Item | Serves | Effort | Gate |
|---|---|---|---|---|
| P1-1 | Ratify ADR-001 (Arbitrum One L3 recommended) and the founder allocation (0.5% vs 1% — one constant, `contracts/src/RTBNXH.sol`); freeze genesis config | Phase 1 directive §P / ADR-001 §7 | Owner decision; ½ day eng to propagate | owner decision |
| P1-2 | Blockscout first boot on the host against the testnet node; pin image tags; verify a real testnet tx renders; rehearse contract verification | Phase 3 P3 / Phase 4 §5 | 1 day | host |
| P1-3 | Indexer hardening pack: 2-block confirmation-buffer finalization, reorg rollback-replay tests, crash-recovery test, deterministic replay from block 0 under the RTBNXH namespace (782694) | Phase 5 M7 / Phase 4 §6, §9 items 13–14 | 2–3 days | none (local) / host (live) |
| P1-4 | Indexer storage decision implemented: keep SQLite (with backup/restore proof) or port to the Postgres `indexer-db` the infra stack already provisions — one story, in code | Phase 5 M1 finding (§8) | 1 day (SQLite proof) / 3–4 days (Postgres port) | owner decision (architecture) |
| P1-5 | Contract fuzz + invariant suites (Foundry) for token, VestingVault, InscriptionMarket, AMM pair/router; access-control + malformed-input cases from the Phase 5 M4 list | Phase 5 M4 | 2–3 days | none |
| P1-6 | Independent security audit (contracts + platform sandbox + indexer) with severity-rated report; remediate all Critical/High; retest | Phase 5 M4 / `docs/security.md` gate | 2–6 weeks elapsed | external audit (budget) |
| P1-7 | Production key-management package: multisig chain owner, hardware signer keys, separated poster/staker keys, documented ceremony + recovery runbook; supply genesis multisig/beneficiary addresses | Phase 5 M9 / risk R-07 | 2 days + owner time | owner decision |
| P1-8 | Parent-RPC redundancy: multi-endpoint failover for poster/validator/indexer configs; second parent monitor feed under the L3 topology | Phase 5 M3 / SPOF-3 | 1 day | host |
| P1-9 | Role separation rehearsed on testnet: distinct poster, staker, and owner keys; ops-center detectors wired to real poster/validator signals (not `finalized`-tag inference) | Phase 5 M2/M3 / risk R-03 | 1–2 days | host + funds (testnet) |
| P1-10 | CI hardening on GitHub: required-check branch protection, CodeQL + secret scanning + dependency audit jobs added to `.github/workflows/ci.yml`, first green run, versioned Phase 2/3 release tag | Phase 2 §10 / Phase 5 M10 | 1 day | owner decision (access, P0-1 first) |
| P1-11 | Bridge activation on testnet: populate `bridge-config.template.json` from the deployment, run tracker against the real bridge, execute deposit → redeem and withdrawal → claim end-to-end with recorded hashes | Phase 2 §4 / Phase 4 §9 | 1–2 days | host + funds (testnet) |
| P1-12 | U.S. counsel review before any token distribution, airdrop, or public sale mechanics are designed | Risk R-10 | Owner-engaged; elapsed varies | owner decision (counsel) |

## P2 — hardening, scale, and ecosystem

| # | Item | Serves | Effort | Gate |
|---|---|---|---|---|
| P2-1 | REVERTED-path and Nitro-feed verification for tx-monitor + ops center against the real sequencer feed; external alerting channel for the ops center (today: UI/API/files only) | Phase 5 M2 | 1 day | host |
| P2-2 | HA sequencer pair + second RPC node (the `nitro-rpc` profile) rehearsed; sequencer-outage drill against runbooks with timings recorded | Phase 5 M3/M8 | 2 days | host |
| P2-3 | Second independent indexer implementation; continuous output diffing vs the reference indexer | Phase 5 M7 / SPOF-5 | 3–5 days | none |
| P2-4 | WalletConnect integration once the owner's project ID is supplied (config slot already reserved — zero code change by design) | Phase 4 §8 | ½ day | owner decision (project ID) |
| P2-5 | On-device wallet test pass (connect / switch / add-network / send) with Ivan's verdict recorded | Phase 4 §9 items 1–3 | ½ day + owner time | owner decision (device time) |
| P2-6 | Spec governance: versioning process for protocol revisions (incl. the parked music/audio size-expansion question); §9.4 transfer-note history support in the indexer record shape | Phase 5 M7 | 1 day | owner decision (for any revision) |
| P2-7 | Content policy + hide-list mechanism for platform/indexer surfaces (chain data is permanent; surfaces are the control point) | Risk R-16 | 1 day | owner decision (policy) |
| P2-8 | Rate-limiting proxy + public RPC policy (quotas, method allowlist) in front of Host B RPC | Phase 5 M3/M4 | 1 day | host |
| P2-9 | Fast-bridge evaluation for the ~13-day Ethereum withdrawal path (only once volume exists) | ADR-001 §3 | ½ day evaluation | none |
| P2-10 | Disaster-recovery drill set executed and timed: DB restore, indexer resync from block 0, node recovery from chain data volume, poster-wallet drain simulation | Phase 5 M8 | 1–2 days | host |
| P2-11 | Cost/observability baseline: per-role parent-fee burn rates (poster especially) exported to the ops dashboard; monthly infra cost report vs the €360–520/mo floor | Phase 5 M9 | ½ day | host |
| P2-12 | Music/audio inscription expansion design (parked by owner 2026-12-01) — spec impact study only; no implementation without a protocol revision decision | Owner backlog | ½ day | owner decision |

## Sequencing note

P0-1 → P0-4 → P0-5 is the critical path to a living testnet; P0-6,
P0-7, P0-8 run in parallel today with no gates. Nothing in P1/P2
requires starting before the testnet exists except P1-3/P1-5
(local-testable) and P1-12 (counsel — start early, it is elapsed-time
bound). The production-readiness report (Phase 5 M9) should be written
only after P1-1, P1-6, and P1-7 land; writing it earlier would grade
intentions instead of evidence.

---

## Status addendum — appended 2026-12-01 by the M9 production-readiness assessment

Appended, not rewritten: the tables above stand as written on
2026-12-01 (Mission 1). Statuses below reflect evidence delivered
after the backlog was authored; the canonical assessment is
`docs/phase5/production-readiness.md`.

**P0:** P0-1 OPEN (owner access step; pushes still 403) · P0-2 OPEN
(deployer balance 0; Gate A) · P0-3 OPEN (no host) · P0-4 BLOCKED on
P0-2 · P0-5 BLOCKED on P0-3 · P0-6 **DONE** (live verification
published, crosscheck 135/135, RTBNXH reconciliation 20/20 —
`docs/phase5/indexer-hardening.md`) · P0-7 **DONE** (scan battery
delivered, `docs/security-scans-phase4.md`; F-01/F-04/F-05/F-06 fixed,
F-03 closed by the indexer-hardening pass; F-02 remains open — see
the M9 report §4 residual 1) · P0-8 **DONE** (integration run proven
live 12/12; canonical base `http://localhost:8463` recorded —
`docs/phase5/indexer-hardening.md` §3).

**P1:** P1-1 OPEN (owner decisions) · P1-2 OPEN (host-gated) ·
P1-3 **DONE locally** (confirmation buffer default 2, reorg
rollback-replay 15/15 incl. crash recovery, RTBNXH namespace live —
`docs/phase5/indexer-hardening.md` §§1, 4; the live-on-782694 portion
still awaits the testnet) · P1-4 OPEN (owner architecture decision;
carried as PB-8) · P1-5 **DONE** (fuzz + invariants at full depth, no
bugs — `docs/phase5/contract-fuzz-report.md`) · P1-6 OPEN (external
audit; PB-1) · P1-7 OPEN (PB-2) · P1-8 OPEN (host-gated) · P1-9 OPEN
(host + testnet funds) · P1-10 PARTIAL (workflows + local proof +
release bundle delivered, `docs/phase5/ci-cd.md`; GitHub execution
blocked on P0-1) · P1-11 OPEN (awaits the deployed rollup) · P1-12
OPEN (counsel not engaged; PB-10).

**P2:** P2-1 OPEN (host) · P2-2 PARTIAL (failover proxy tested
locally; sequencer pair design-only — `docs/phase5/ha-summary.md`) ·
P2-3 OPEN · P2-4 OPEN (owner project ID) · P2-5 OPEN (owner device
time) · P2-6 OPEN · P2-7 OPEN (PB-13) · P2-8 OPEN (host) · P2-9 OPEN
(evaluation only until volume exists) · P2-10 PARTIAL (drills D1–D4
PASS locally — `docs/phase5/disaster-recovery-drills.md`; the
host-side drills remain) · P2-11 OPEN (host) · P2-12 OPEN (parked by
owner).

**Sequencing note, updated:** the note above said the M9 report
"should be written only after P1-1, P1-6, and P1-7 land." It was
instead commissioned with those items open, and it grades them as
blockers (PB-4/PB-6, PB-1, PB-2) rather than as evidence — the
report's §6 sequence restores the intended order for everything
after today.

# RTBNXH — Security Status

## The Phase 5 security audit has NOT been performed yet.

No independent or internal formal audit of this codebase exists as of
2026-12-01. **Nothing in this repository may be described as audited or
production-secure.** This file will be replaced by the audit report —
with severity-rated findings, affected files, reproduction steps, and
remediation status — when Phase 5 is executed. Public trading, public
bridge activation, and any mainnet deployment remain gated on that audit
plus explicit owner approval.

## What Phase 5 will cover

Smart contracts (unauthorized minting, access control, reentrancy,
integer/precision issues, vesting enforcement) · platform (XSS, sandbox
escape from the inscription player) · indexer (data corruption, replay /
duplicate processing, reorganization handling) · infrastructure (RPC
manipulation surface, API authentication, secrets handling, dependency
vulnerabilities) · wallet interaction flows.

## Security-relevant design facts (not an audit)

These are properties of the current design, recorded so the audit can
check them — they are claims to verify, not verified conclusions:

- The token contract exposes **no mint function, no owner, and no
  upgrade path**; its test suites probe for exactly those absences.
- VestingVault has no withdrawal/sweep/redirect path for anyone,
  including its recorded owner; `release()` pays only the beneficiary.
- The marketplace contract uses checks-effects-interactions and
  pull payments, and its test suite includes a reentrancy-attacker mock.
- Inscription HTML is rendered only inside an iframe with
  `sandbox="allow-scripts"` and **without** `allow-same-origin`.
- **No secrets exist in this repository.** No private keys, seed phrases,
  API keys, or RPC credentials are committed anywhere; production values
  appear only as `${ENV_VAR}` references (see `infrastructure/.env.example`).
  The only keys referenced are Hardhat's publicly known built-in
  DEV-ONLY accounts, used solely by the local devnet and labeled
  DEV-ONLY wherever they appear.
- Known honest limits carried from the protocol spec: royalties are
  enforceable only inside the project's own escrow (peer-to-peer
  transfers cannot be forced); inscription content is permanent, so
  content policy operates on the platform's own surfaces, not on chain
  data.

## Reporting

Until a formal disclosure channel exists, security reports go to the
repository owner directly. Do not file vulnerability details as public
issues.

# RTBNXH — Security & Reliability Scans (Phase 4 §10)

**Date:** 2026-12-01 · **Scope:** the full publication tree (`protocol/`, `indexer/`, `platform/`, `contracts/`, `contracts/market/`, `chain/`, `infrastructure/`, `services/`, `bridge/`, `developers/`) · **Type:** scan only — no code was modified; fixes are recommendations.

**Tools actually run:** osv-scanner 2.3.1 (OSV/GHSA live data), Slither 0.11.6, ripgrep pattern sweeps, manual code review. `npm audit` could **not** be used — see §7.

**Headline:** No critical findings. No real secrets anywhere in the tree. One High configuration finding (debug RPC namespace) that must be fixed before any public deployment — nothing is deployed yet, so it is a fix-before-launch item, not a live exposure. All contract findings are Low/Informational after analysis; the market contract's value paths are clean under both Slither and the Phase 1/2 adversarial tests.

---

## 1. Dependency scanning

**Scanner of record: osv-scanner against the OSV database** (npm audit endpoint is blocked in this environment — §7). Counts are GHSA advisories per lockfile.

| Package | Packages scanned | Critical | High | Moderate | Low | Total advisories |
|---|---|---|---|---|---|---|
| `contracts/` (token) | 303 | 0 | 15 | 14 | 7 | 36 |
| `contracts/market/` | 303 | 0 | 15 | 14 | 7 | 36 |
| `chain/devnet/` | 215 | 0 | 13 | 13 | 7 | 33 |
| `developers/` | 9 | 0 | 2 | 1 | 0 | 3 |
| `platform/` | 39 | 0 | 0 | 0 | 0 | **0** |
| `indexer/` | 0 third-party deps | — | — | — | — | **0** |
| `services/tx-monitor/`, `services/ops-center/`, `bridge/tracker/` | no `package.json` — zero-dependency Node | — | — | — | — | **0** |

The `chain/local-activation/build/` lockfiles are byte-identical copies of the `contracts/` and `contracts/market/` locks (md5-verified) and produce identical results.

**Where the advisories live** (same set in the three Hardhat trees): `undici@5.29.0` — 16 advisories (5 High); `adm-zip@0.4.16` — 7 (5 High); `ws@8.17.1` — 3 (2 High; also the only finding in `developers/`); `serialize-javascript@6.0.2` — 3 (1 High); `tmp@0.0.33` — 2 (1 High); `@fastify/busboy@2.1.1` — 2 (1 High); `cookie@0.4.2`, `elliptic@6.6.1`, `uuid@8.3.2` — 1 each.

**Assessment — Finding F-02 (Medium):** every vulnerable package is a *transitive dependency of the Hardhat/ethers build-and-test toolchain* (downloaders, the in-process test network, CLI plumbing). None of them ship in a deployed artifact: contracts deploy as bytecode, and every runtime service in the tree (indexer, tx-monitor, ops-center, bridge tracker) is zero-dependency Node. The realistic exposure is developer/CI machines and the local devnet process. **Remediation:** raise the Hardhat/ethers toolchain pins in `contracts/`, `contracts/market/`, and `chain/devnet/` to releases that resolve `undici ≥ 6` / patched 5.x, `ws ≥ 8.18`, and current `adm-zip`; regenerate locks; re-run osv-scanner and require 0 High before the testnet release tag. Do not run `audit fix --force` blindly — several fixes are major-version toolchain bumps that need the test suites re-run (they are all green today and must stay green).

## 2. Secret scanning

**Result: zero true secrets.** Sweeps covered: 64-hex values in key contexts, BIP-39 mnemonic patterns, GitHub/AWS/OpenAI token formats, PEM blocks, `.env` files, keystore files, and keyword assignments, across the whole tree excluding `node_modules`.

Every private-key value found is a **publicly known Hardhat/Anvil development key**, classified per hit:

| Location | Material | Classification |
|---|---|---|
| `developers/examples/env.js:18,22`, `developers/faucet/faucet.js:38` | Anvil keys #0/#1 | Public dev keys, labeled `DEV-ONLY, publicly known` in-file |
| `chain/local-activation/deploy-genesis.sh:15`, `bridge/rehearsal/drive.sh:20-22` | Anvil keys #0/#1/#2 | Public dev keys, labeled DEV-ONLY in-file |
| `developers/templates/foundry-template/README.md:22` | Anvil key #0 | Public dev key, in a usage example |
| `chain/local-activation/logs/anvil.log`, `anvil-restart.log` | Anvil keys #0–#9 + test mnemonic | Standard Anvil startup output for the public dev accounts |
| `contracts/lib/forge-std/test/StdCheats.t.sol:230,234` | Test mnemonic + key #0 | Upstream forge-std test fixtures |

All remaining `0x…{64}` hits are transaction hashes and inscription IDs in verification reports, chain-config constants (`wasmModuleRoot`, `endHistoryRoot`, `eip150Hash` in `chain/testnet/generated/`), and keccak test vectors — not keys. No API tokens of any provider were found. The only `.env*` files are three `.env.example` templates; every value in them is empty or a non-secret default, and secret fields are present only as names. **Git history check: vacuous** — the tree's local `.git` contains zero commits (it was initialized for the assembly dry-run), so there is no history to leak from; the pre-publication sweep above is the control that matters, and it should be re-run by CI secret scanning on the first real push.

**Finding F-13 (Info):** the dev keys are safe *because* they are public, but they must never acquire value: no account derived from the Anvil/Hardhat default mnemonic may ever hold testnet funds intended to matter, and the faucet's use of key #0 is tracked separately as F-05.

## 3. Smart-contract static analysis (Slither 0.11.6)

Slither was installed into a throwaway venv and run against scratch copies with freshly installed dependencies (identical locks). Compilation via each project's own Hardhat config.

### 3.1 Token contracts (`contracts/src`) — 34 contracts analyzed, 66 results

Results touching RTBNXH's own sources: **5** (the other 61 are inside OpenZeppelin/forge-std, including the run's only "High": `incorrect-exp` on OpenZeppelin `Math.mulDiv` — a known Slither false positive on audited upstream code; the `^` there is intentional).

| Slither rating | Check | Location | Assessment |
|---|---|---|---|
| Medium | `incorrect-equality` | `src/VestingVault.sol:116` (`amount == 0` in `release()`) | **F-06 (Low).** The comparison is a nothing-to-release guard, not an accounting equality; the vesting math itself is exact-timestamp arithmetic verified to the wei in the Foundry suite. No change required; note for the external auditor. |
| Low ×2 | `timestamp` | `src/VestingVault.sol:94,116` | By design — a vesting vault's schedule *is* block timestamps; miner influence (±seconds) is immaterial against 12-month cliffs. Accepted pattern. |
| Info ×2 | `pragma`, `naming-convention` | generated `src/variants/RTBNXH_Founder50.sol` | Cosmetic; the variant is machine-generated from the canonical source. |

No reentrancy, access-control, unchecked-call, or arbitrary-send findings. Confirmed by direct grep: **no `tx.origin`, no `selfdestruct`, no `delegatecall`** anywhere in project Solidity sources. `RTBNXH.sol` has no owner and no mint function (proven in Phase 1 by test, unchanged since).

### 3.2 Market + AMM (`contracts/market/src`) — 52 results, 46 touching `src/`

Slither raw ratings: High 4, Medium 7, Low 23, Informational 17, Optimization 1 (6 of the 52 are library-only). **Assessed as a group — Finding F-07 (Low):** the AMM is a clean-room implementation of the Uniswap V2 design, and nearly every finding is a documented V2 pattern rather than a defect:

- `arbitrary-send-eth` ×3 (High) — `RtbnxhRouter` `swapExactTokensForETH` / `swapTokensForExactETH` / `removeLiquidityETH` send ETH to the caller-supplied `to`. That is the router's contract: the ETH is the caller's own swap output. Recipient choice is the caller's; no third-party funds can be directed.
- `weak-prng` (High) — `RtbnxhPair._update` uses `block.timestamp % 2**32` for the TWAP accumulator. This is timestamp truncation for price averaging, not randomness; nothing in the pair derives entropy from it.
- `reentrancy-no-eth` ×2 (Medium) — `RtbnxhPair.swap`'s flash-swap callback (guarded by the pair's `lock` modifier, `src/amm/RtbnxhPair.sol:54-56`) and `RtbnxhFactory.createPair` calling `initialize()` on a freshly created pair before recording it (the pair is a new CREATE2 contract; `initialize` makes no external calls and can run once). Both match the reference design.
- `incorrect-equality` (Medium) — `RtbnxhPair.mint` `supply == 0` first-mint check; canonical V2.
- `unused-return` ×4 (Medium) — deliberate discards of tuple elements (token sort order, reserve timestamp).
- Low items: `missing-zero-check` ×6 (router `to`, factory `feeTo`, pair `initialize` tokens — `feeTo` is additionally behind the `feeToSetter` access check, `src/amm/RtbnxhFactory.sol:46-48`), `calls-loop` in multi-hop `_swap` (inherent), `timestamp` comparisons in pair accounting, `reentrancy-events/benign` echoes of the items above, and 2 hits inside `src/mocks/MaliciousPayee.sol` — the *test attacker* contract, flagged for attacking, as designed.
- Informational: `low-level-calls` (checked `call` sites), `InscriptionMarket.fallback()` assembly at `src/InscriptionMarket.sol:138-140` (the documented 32-byte calldata copy that implements protocol transfers), naming conventions.

**InscriptionMarket itself produced no reentrancy, access-control, or value-flow findings.** Its value functions are all `nonReentrant` (`InscriptionMarket.sol:162,192,231,245,258`) and `withdraw()` is checks-effects-interactions with the balance zeroed before a checked call (`:258-265`) — consistent with the Phase 1 adversarial test in which a malicious payee's re-entry failed. **Standing gate (unchanged):** these are machine checks on a V2-pattern codebase, not an audit; public trading stays blocked on independent human review per the owner's directive.

## 4. RPC exposure review

Source: `infrastructure/docker-compose.yml` + `infrastructure/.env.example`. The stack has never run (no Docker in this environment) — this is a configuration review of what *would* be exposed.

**Finding F-01 (High — fix before any public deployment): the `debug` RPC namespace is enabled on both Nitro nodes' HTTP APIs** — sequencer `--http.api=net,web3,eth,debug` (docker-compose.yml:79) and RPC node `--http.api=net,web3,eth,debug` (:143) — while their ports are published on all host interfaces (`8545/8546`, `8547/8548`). `debug_*` (trace APIs) is CPU-exhaustion-prone and intended for operators, not public consumers. **Remediation:** remove `debug` from `--http.api` on any node whose port is reachable beyond the operator network; if tracing is needed for Blockscout, give Blockscout a dedicated non-published node endpoint (its config already points at the internal node URL). No `admin` or `personal` namespace appears anywhere — that part is correct. WebSocket APIs are `net,web3,eth` only (:84) — correct.

**Finding F-08 (Low):** `--http.corsdomain=*`, `--http.vhosts=*`, `--ws.origins=*` on both nodes (:80-85, :144-145). Normal for a public RPC, but `vhosts=*` removes Host-header rebinding protection; acceptable only because these hosts serve nothing else. Revisit if a host ever co-serves an admin UI.

**Finding F-09 (Low):** validator and batch-poster private keys are passed as command-line flags expanded from `.env` (:67, :70). Anyone who can run `docker inspect` or list processes on the host can read them. This is common Nitro practice, but a keyfile-with-password or Docker secrets should replace it before the sequencer runs on a shared or production host. The `.env` handling itself is disciplined: 16 `${VAR:?}` fail-closed guards in the compose file, and the template instructs mode 600 and never committing a filled file.

**Finding F-10 (Low):** inconsistent feed exposure — the sequencer's feed port is localhost-bound (`127.0.0.1:…9642`, :104, with a comment explaining why) but the RPC node's feed is published on all interfaces (`…:9643`, :156). Pick one policy; the sequencer's is the considered one.

**Ops-center design rule — verified in code:** `services/ops-center/server.js` contains no `exec`/`spawn` at all; its only writes are its own incident JSONL and date-named report files; every privileged recommendation is rendered with an "OWNER AUTHORIZATION REQUIRED — not executed" banner. It binds explicitly to `127.0.0.1` (:747). **Finding F-14 (Info):** its incident ack/resolve POSTs are unauthenticated — safe only because of the localhost bind; it must never be port-forwarded or proxied publicly without adding auth.

## 5. Docker configuration review

`infrastructure/docker-compose.yml` (10 services), static review:

- **Good:** no `privileged:`, no `cap_add`, no host networking anywhere. Database exposure is disciplined: indexer Postgres is localhost-bound (`127.0.0.1:…5433`), Redis localhost-bound, Prometheus localhost-bound, Blockscout's Postgres not published at all. Secrets are exclusively `${VAR:?}`-guarded environment references (16 guards); `SECRET_KEY_BASE` and the Grafana admin password are fail-closed (:204, :341), and Grafana sign-up is disabled. Public-by-design surfaces are the explorer API/frontend (4000/3000) and Grafana (3001, password-guarded) — intended, but Grafana should sit behind the operator's network controls or a reverse proxy at launch (part of F-08's note).
- **Finding F-12 (Low):** images are version-pinned but not digest-pinned (`offchainlabs/nitro-node:${NITRO_IMAGE_TAG:-v3.9.4}`, `blockscout/blockscout:8.0.0`, `postgres:16-alpine`, `grafana/grafana:11.4.0`, …). Tags are mutable; pin by digest for the production stack. Relatedly, the `.env.example` itself warns that real Nitro tags carry a build-hash suffix — the bare `v3.9.4` default may not resolve at deploy time and must be corrected then regardless.
- **Info:** no `user:` or `read_only:` hardening is set; services run as their upstream images' default users. Acceptable for launch; add explicit non-root users in the production pass.

## 6. Input validation & API surfaces (code review)

**Indexer API (`indexer/src/server.js`) — the strongest surface in the tree.** All SQL is parameterized prepared statements; pagination is clamped (`offset ≥ 0`, `1 ≤ limit ≤ 200`, :41-42); route parameters are strict regexes (`/inscription/(\d+)`, `/address/(0x[0-9a-fA-F]{40})`). **Finding F-03 (Medium):** `GET /content/:n` (:67-76) serves raw inscribed bytes under the *inscribed* MIME type with no `Content-Security-Policy`, no `X-Content-Type-Options: nosniff`, and no sandbox header. The platform safely iframes content, but the API origin itself will happily serve an inscribed HTML page as a first-class page of the API's own domain — a stored-XSS/phishing surface the moment the API is public. **Remediation:** add `Content-Security-Policy: sandbox` (or `default-src 'none'; sandbox`) and `X-Content-Type-Options: nosniff` to the content route, and plan to serve content from a separate hostname at launch. The API binds all interfaces (:83) — read-only and public by design; noted as Info (F-15).

**Tx monitor (`services/tx-monitor/server.js`) — Finding F-04 (Medium):** `server.listen(PORT)` (:344) binds **all interfaces**, while its own startup log claims `http://127.0.0.1:…`. Its `POST /api/relay` is unauthenticated by design (it relays *signed* transactions — it cannot forge or fund anything, and malformed input is rejected by a strict `^0x[0-9a-fA-F]+$` check with a 1 MB body cap, :317-340), but on a network-reachable host anyone can use it as a relay and pollute its tracked set. **Remediation:** bind explicitly to `127.0.0.1` like the ops-center does, or put the relay behind the same access control as the RPC it fronts; fix the log line either way so the claim matches the bind.

**Faucet (`developers/faucet/faucet.js`) — Finding F-05 (Medium), two parts.** (a) The drip key **fails open**: `FAUCET_PRIVATE_KEY` falls back to the publicly known Hardhat account #0 (:37-38). The code, status page, and `.env.example` all warn loudly, and the funds at risk are test ETH — but a public-testnet deployment that forgets the variable runs a faucet whose account *anyone* can empty directly with the known key. **Remediation:** refuse to start when the RPC URL is non-local and the key is still the built-in default. (b) `POST /faucet` reads the request body **without a size cap** (`for await (const chunk of req) body += chunk`) — an unbounded-memory DoS against a small service; add a 1 KB cap like the tx-monitor's. The rest of the faucet is solid: `ethers.isAddress` validation, per-address *and* per-IP cooldowns, a global daily cap, and a balance guard. **Finding F-11 (Low):** the per-IP limit trusts `X-Forwarded-For` unconditionally — spoofable whenever the faucet is not behind a trusted proxy (the per-address limit and global cap still bound the damage to the daily cap).

**Bridge tracker (`bridge/tracker/server.js`) — Finding F-15 (Info):** read-only GET surface; the `:hash` parameter is lowercased and used only for RPC lookups and map comparisons (malformed values simply 404). It binds all interfaces (:497) — acceptable for a public status API, but it has no rate limiting; add some before public exposure, since each lookup fans out to two RPC endpoints.

**Platform (`platform/rtbnxh-inscriptions.html`):** not re-audited line-by-line here; its content-security model (sandboxed iframe rendering of inscriptions, established in Phase 1 and extended in Phase 2) is the consumer-side counterpart of F-03 — the remaining gap is on the indexer origin, not in the page.

## 7. Not performed / tool unavailable — explicit list

- **`npm audit`** — BLOCKED by this environment's egress proxy: `403 Forbidden — policy_denied` from `registry.npmjs.org/-/npm/v1/security/audits/quick` (npm 10.9.4). Substituted with osv-scanner 2.3.1 querying the live OSV/GHSA database (§1). Re-run `npm audit` in CI, where the endpoint is reachable, and treat disagreement as a scanner bug to investigate.
- **Live probing of HTTP surfaces** — NOT performed. §6 is a code review; no service was started and attacked. A staging pass against the local stack (relay fuzzing, faucet body-cap test, content-route header check) should accompany the first Docker deployment.
- **Docker runtime review** — NOT possible here (no Docker in this environment; verified again this session). §5 is a static review of the compose file only; image contents, default users, and runtime behavior are unverified.
- **`forge lint` / solhint** — not run; Slither covered static analysis and a second linter was outside the timebox.
- **Git history secret scan** — vacuous: the local `.git` has zero commits (§2). The meaningful history scan happens on the real repository after the first push, via the CI secret-scanning job already in `.github/workflows/ci.yml`.
- **Dependency scanning of vendored `contracts/lib/forge-std`** — out of scope (upstream test library, not a runtime dependency; its own advisories, if any, do not reach deployed artifacts).

## 8. Findings register

| ID | Severity | Finding | Primary evidence |
|---|---|---|---|
| F-01 | **High** | `debug` RPC namespace enabled on both Nitro nodes with ports published on all interfaces — fix before any public deployment | `infrastructure/docker-compose.yml:79,143` |
| F-02 | Medium | 36/36/33/3 known-vulnerable toolchain dependencies (undici, adm-zip, ws, …) in the three Hardhat trees + developers | §1 table (osv-scanner, OSV live) |
| F-03 | Medium | Indexer serves inscribed content under its own origin without CSP/nosniff | `indexer/src/server.js:67-76` |
| F-04 | Medium | Tx-monitor binds all interfaces while logging localhost; unauthenticated relay | `services/tx-monitor/server.js:344,317-340` |
| F-05 | Medium | Faucet fails open to a publicly known key; unbounded request-body read | `developers/faucet/faucet.js:37-38`, POST handler |
| F-06 | Low | Slither `incorrect-equality` in vesting release guard — assessed benign | `contracts/src/VestingVault.sol:116` |
| F-07 | Low | AMM Slither cluster = documented V2 design patterns (router ETH-out, TWAP timestamp, lock-guarded flash callback) | `contracts/market/src/amm/*` (§3.2) |
| F-08 | Low | Wildcard CORS/vhosts/WS origins on public RPC nodes | `infrastructure/docker-compose.yml:80-85,144-145` |
| F-09 | Low | Sequencer/validator keys passed as CLI flags (visible via docker inspect / process list) | `infrastructure/docker-compose.yml:67,70` |
| F-10 | Low | RPC node's sequencer feed published on all interfaces; sequencer's own feed is localhost-bound | `infrastructure/docker-compose.yml:104,156` |
| F-11 | Low | Faucet IP rate limit trusts `X-Forwarded-For` unconditionally | `developers/faucet/faucet.js` POST handler |
| F-12 | Low | Images version-pinned, not digest-pinned; default Nitro tag lacks the build-hash suffix | `infrastructure/docker-compose.yml` image lines; `infrastructure/.env.example:31` |
| F-13 | Info | Public dev keys/mnemonic present, all labeled DEV-ONLY; must never hold value | §2 table |
| F-14 | Info | Ops-center ack/resolve POSTs unauthenticated (localhost-bound by code) | `services/ops-center/server.js:700-701,747` |
| F-15 | Info | Indexer API and bridge tracker bind all interfaces (read-only, public by design; tracker lacks rate limiting) | `indexer/src/server.js:83`, `bridge/tracker/server.js:497` |

**Bottom line for the release gate:** F-01 is the only finding that blocks a public testnet configuration as written, and it is a one-line change per node. F-02–F-05 should be fixed or formally accepted before the Phase 4 release tag. Nothing in this scan contradicts the standing gates: no mainnet, no public trading, and no token issuance without the owner's explicit approval and an independent human audit.

---

## 9. FIXES APPLIED — 2026-12-01 (post-scan remediation)

Applied by the security-fix pass the same day; each file was backed up
first (`<file>.bak-20261201-secfix`, local only, not committed). Only the
fixes below were made — no contract code was touched, and F-03 (indexer
content-route headers) is deliberately NOT in this set: the indexer is
owned by a running agent and its fix is queued separately.

| Fix | Finding | Change | Retest |
|---|---|---|---|
| F-01 | High — `debug` RPC namespace on published nodes | `infrastructure/docker-compose.yml:79` (nitro-node) and `:143` (nitro-rpc): `--http.api=net,web3,eth,debug` → `--http.api=net,web3,eth`. Same fix applied to the third instance of the finding in `infrastructure/ha/docker-compose.ha.yml:63` (nitro-rpc-2, added by the Phase 5 HA pass after this scan). WS API lists were already `net,web3,eth`. | `grep` over both compose files: zero `debug` in any `--http.api`/`--ws.api` list. The only remaining `debug` string is a comment naming the Prometheus metrics path (`/debug/metrics/prometheus`, docker-compose.yml:86) — not an RPC namespace. `docker compose config` renders clean (see F-06). |
| F-06 | Compose schema failure (found by the Phase 5 HA pass, post-scan) | `infrastructure/docker-compose.yml:285-286`: the `redis` service nested `environment:` inside `healthcheck:`, which the Compose schema rejects — the base file failed `docker compose config` on its own. `environment` (REDIS_PASSWORD) moved to the service level; the healthcheck keeps its `$$REDIS_PASSWORD` reference, which now resolves from the container environment as intended. | `docker compose config` on the base file: **VALID**. Merged base + `ha/docker-compose.ha.yml` with profiles `rpc-node,ha`: **VALID**. Rendered output confirms `redis.environment.REDIS_PASSWORD` at service level and a healthcheck containing only test/timeout/interval/retries. (Validation used a throwaway env file with dummy values for the `${VAR:?}` guards; no secrets involved.) |
| F-04 | Medium — tx-monitor binds all interfaces, logs localhost | `services/tx-monitor/server.js:49` adds `HOST` (env, default `127.0.0.1`); `:349` binds `server.listen(PORT, HOST, …)`; `:350` log line prints the actual bind. Documented in `services/tx-monitor/README.md` (config table) and the server header comment, with the rule: `0.0.0.0` only behind access control (the relay is unauthenticated). | Live retest (recorded in `services/tx-monitor/VERIFICATION.md`, F-04 addendum): Anvil (31337) on :8555 + monitor on :8799, no `HOST` set → log reads `listening on http://127.0.0.1:8799`; `/api/status` answers on loopback with `chainId: 31337`, lag 0; the same request via the host's external interface is unreachable. Processes stopped after. |
| F-05 | Medium — faucet fails open to a public key; unbounded body read | `developers/faucet/faucet.js`: (a) `:42,65,201` — startup is gated by `assertKeyPolicy()`: with `FAUCET_PRIVATE_KEY` unset, the faucet **refuses to start** unless the RPC is local (localhost URL, or chain ID 31337 verified over the RPC); local runs keep the dev key with a loud warning. An unreachable non-localhost RPC also refuses (locality unprovable). (b) `:148-151` — POST body capped at 4,096 bytes, **413** on overflow. | Local proof against a fresh Anvil (31337, :8561), no key set: faucet starts with the local warning; drip to a test address → **200**, 0.5 ETH, tx `0xb7694ea0744b1616fd84da943d785b7948cab3742f9b8b74c3280e20ca58be18`, block 1; repeat request → **429** (address rate-limited); 5 KB body → **413**. Refusal proof: `RPC_URL=https://sepolia-rollup.arbitrum.io/rpc` (chain ID 421614), no key → `REFUSING TO START (F-05): … not a local chain (chain ID 421614; local = 31337)`, **exit code 1**. All test processes stopped after. |

**Release-gate effect:** F-01 (the only pre-launch blocker in §8) is
closed. F-04 and F-05 are closed. F-06 is closed. Remaining open from
this scan: F-02 (toolchain dependency bumps — needs suite re-runs),
F-03 (indexer headers — queued with the indexer owner), and the
Low/Info items as listed.

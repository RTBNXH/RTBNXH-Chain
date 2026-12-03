# RTBNXH — Deployment Readiness Report (Phase 3, Priority 0)

**Date:** 2026-12-01 · **Environment:** this build VM (the only machine currently available)
**Scope:** inventory of machine, tooling, configs, credentials, GitHub state — plus a real, executed attempt to make Docker work here.

---

## Verdict up front

| Question | Answer |
|---|---|
| Can Docker run in this VM? | **Daemon: YES. Containers: NO.** dockerd 29.1.3 installs, starts, and pulls images through the egress proxy — but `runc` cannot create any container: `setns: operation not permitted` (user-namespace + seccomp sandbox). |
| Can the official Nitro test-node run here? | **NO.** It is a multi-container Docker Compose stack; no container can start in this VM at all. This is a kernel-permission wall, not a tuning problem. |
| What host does the local Nitro simulation need? | A real Docker host (bare metal or a full VM where privileged container creation is permitted): Docker + Compose, ≥4 cores, ≥16 GB RAM recommended (the testnode runs a local L1 — geth + Prysm beacon chain + validator — plus up to 4 sequencers, Blockscout, Postgres, Redis), ≥100 GB disk. The bare-metal floor from the Phase 1 infrastructure research (€360–520/mo class) satisfies this. |
| Public testnet tonight? | **Blocked** — needs (1) a Docker-capable host, (2) owner-approved testnet wallet + Sepolia/Arbitrum-Sepolia test funds (none exist), (3) the ADR-001 settlement ratification. All three are owner-side inputs. |
| GitHub publication tonight? | **Blocked** — pushes to RTBNXH/RTBNXH-Chain fail 403 until the owner adds the repo to the Muse GitHub App's repository selection. The 167-file publication tree is assembled and test-verified locally. |

---

## Part A — Inventory

### A1. Machine

| Item | Value (measured) |
|---|---|
| CPUs | `nproc` = 4 visible; runtime quota ≈ **1.5 shared vCPU** |
| RAM | **7.7 GiB total, ~1.1–1.2 GiB available** at audit time (6.6 GiB used by concurrent agent work), 1.0 GiB swap (410 MiB used) |
| Disk | 150 GB volume, **140 GB free** (7% used) — ample |
| Uptime | 48 min at audit time (VM had recently restarted) |

RAM is the binding constraint even before the container wall: a Nitro testnode stack (L1 geth + Prysm + sequencer + Blockscout + Postgres) would not fit in ~1.2 GiB available.

### A2. Tooling

| Tool | Status |
|---|---|
| Docker | **Was absent; installed during this audit** — Docker 29.1.3, Compose 2.40.3 (Ubuntu noble packages via the persisted minimal apt setup). Note: apt installs do **not** survive a VM replacement; reinstall takes ~90 s with the same flags. |
| dockerd | Starts manually (no systemd): `dockerd --storage-driver=vfs --iptables=false --bridge=none` with the egress-proxy env vars — see Part B. Left running after this audit; images cached locally. |
| Node.js / npm | v24.22.1 / 10.9.4 ✅ |
| Foundry | forge / cast / anvil / chisel **1.10.1** at `~/.foundry/bin/` ✅ |
| Go | **Absent** (only needed if building Nitro from source; the testnode uses prebuilt/source Docker images instead) |
| Python | 3.12.3 ✅ |

### A3. Existing RPC endpoints

| Endpoint | Result |
|---|---|
| `http://127.0.0.1:8545` | **No answer** — no chain node running at audit time (devnets are started on demand and stopped after verification) |
| `http://127.0.0.1:8547` | **No answer** (this is the port a nitro-testnode sequencer would use) |
| Other listeners | 8788 (tx-monitor service from Phase 1), 8790, 8645/8646 (runtime internals) — left untouched |

No persistent chain process exists; the verified local chain remains the on-demand Hardhat devnet (`chain/devnet/`, chain ID 31337 placeholder).

### A4. Environment configurations in the tree

| File | Purpose | Still needs |
|---|---|---|
| `infrastructure/.env.example` | Full Docker-stack env (43 vars) | 3 OWNER_DECISION markers: settlement parent, final chain ID, wallet funding |
| `.env.example` (root) | Pointer + per-component vars | — |
| `chain/configs/local-devnet.json` | Verified local devnet params | Nothing for local work |
| `chain/configs/testnet-sepolia.json` | Testnet template | Parent choice (Ethereum Sepolia vs Arbitrum Sepolia), deployer wallet, RPC endpoints |
| `chain/configs/production.json` | Production template | All values OWNER_DECISION |
| `chain/configs/orbit-rollup-params.template.json` | Orbit `createRollup` params (`nativeToken` = zero address = ETH gas per ADR-001) | Owner-gated values; field names to re-validate against the pinned Orbit SDK |
| `bridge/bridge-config.template.json` | Bridge addresses/endpoints | Populated only by an actual rollup deployment — never hand-filled |

**Total OWNER_DECISION markers in the tree: 23** across 14 files (configs, market contract fee constant, deploy scripts, docs). Every one is an owner call, not a missing implementation.

### A5. Testnet credentials and funds

**None exist.** Verified by filename scan of the whole tree: no keystore files, no wallet files, no `*.key`/`*.pem`, no seed files, and **no real `.env` file anywhere** (only `.env.example` templates with `${ENV_VAR}` references). Sepolia appears only in config templates and documents — there is no Sepolia RPC credential, no deployer wallet, and **zero test funds** on any network. Any testnet deployment first requires the owner to create/fund a deployer wallet (testnet faucets) and supply its key through a secure channel at deploy time.

### A6. GitHub state

| Item | State |
|---|---|
| Repo | **RTBNXH/RTBNXH-Chain** exists (public), created by the owner 2026-12-01 |
| Contents | One commit: `76501e7f` "Initial commit" (generated README, created when the first push attempt initialized the repo) |
| Push access | **BLOCKED — 403 "Resource not accessible by integration"** on both repo creation and tree creation. The Muse GitHub App's repository selection does not yet include RTBNXH-Chain. **Owner action required** (Settings → Applications → Installed GitHub Apps → Meta Muse AI → Repository access → add RTBNXH-Chain). Not retried in this audit, per instructions. |
| Local tree | 167 files / 2.5 MB assembled at `~/workspace/rtbnxh-chain-build/repo/`, all suites green against the assembled copies (contracts 20 Hardhat + 20 Foundry, market 26, platform 82, indexer sanity 25) |

---

## Part B — The Docker attempt (executed, evidence below)

### B1. Install

Docker was absent (`docker: command not found`). Installed via the persisted minimal apt setup:

```
apt-get -o Dir::State::Lists=~/workspace/.apt/lists -o Dir::Cache=~/workspace/.apt/cache \
        -o Dir::Etc::sourcelist=~/workspace/.apt/min.sources \
        -o Dir::Etc::sourceparts=~/workspace/.apt/noparts install -y docker.io docker-compose-v2
→ Docker version 29.1.3 · Docker Compose version 2.40.3
```
(`invoke-rc.d: policy-rc.d denied execution of start` — no systemd in this VM, so the daemon is started manually; expected.)

### B2. Daemon start

```
dockerd --storage-driver=vfs --iptables=false --bridge=none
→ "Daemon has completed initialization" · "API listen on /var/run/docker.sock"
```
First pull attempt failed with `Get "https://registry-1.docker.io/v2/": EOF` — the daemon had been started without the VM's egress proxy. Restarted with `HTTP_PROXY`/`HTTPS_PROXY` pointing at the VM egress proxy (`hatch-egress-proxy:3128`); `docker info` confirms the proxy is registered.

### B3. Container run test — THE WALL

```
$ docker run --rm hello-world
latest: Pulling from library/hello-world
4f55086f7dd0: Download complete / Pull complete     ← image pull WORKS through the proxy
Status: Downloaded newer image for hello-world:latest
docker: Error response from daemon: failed to create task for container:
  failed to create shim task: OCI runtime create failed: runc create failed:
  unable to start container process: error spawning mount remapping thread:
  mount source thread: join container mntns: setns: operation not permitted
```
Retried with `--privileged` and with `--network none` — **identical failure**. Root cause, measured:

```
/proc/self/uid_map → 0 131072 65536        (this VM itself runs inside a user namespace)
/proc/self/status  → NoNewPrivs: 1 · Seccomp: 2 (filter mode, 4 filters)
```
The sandbox forbids the namespace operations every container runtime needs. No daemon flag, storage driver, or privilege flag available inside the VM changes this. **No container can execute in this VM.**

Also noted: `WARNING: IPv4 forwarding is disabled. Networking will not work.` — bridge networking is unavailable too, which the testnode's compose stack depends on.

### B4. nitro-testnode feasibility verdict

Official requirements (from the cloned `OffchainLabs/nitro-testnode`, `release` branch, README): *bash, docker and docker-compose in PATH*; `./test-node.bash --init` builds/pulls a compose stack of ~12+ services (geth L1, Prysm beacon chain + validator, up to 4 sequencers, staker, Blockscout, Postgres, Redis, token bridge). Sequencer RPC/WS would be on localhost 8547/8548.

**Verdict: NOT FEASIBLE in this VM** — for two independent reasons, either sufficient alone:
1. **Containers cannot start** (B3) — the stack is entirely containers.
2. **Resources** — ~1.5 shared vCPU and ~1.2 GiB available RAM vs a stack that runs two chains plus an explorer; it would thrash even if it could start.

**Required host:** any standard Docker host where privileged container creation works — bare metal or a full VM (not a user-namespaced sandbox): ≥4 cores, **≥16 GB RAM** (8 GB is a squeeze with Blockscout), ≥100 GB SSD, Docker + Compose. The Phase 1 research floor (Hetzner-class bare metal, €360–520/mo) exceeds this comfortably. On such a host, `./test-node.bash --init` is the documented path and the RTBNXH parameterization (chain ID, ETH gas) is applied via the testnode's config + the Orbit SDK for the real testnet rollup.

### B5. State left behind

dockerd is **left running** (vfs driver, proxy configured) with `hello-world` cached — harmless and useful for any future image-pull staging. It does not survive a VM restart; the 90-second reinstall + manual start commands are recorded above.

---

## Blocker list (owner-side inputs, in dependency order)

1. **GitHub App repository selection** — add RTBNXH-Chain (unblocks all publication; minutes).
2. **Docker-capable host** — provision or designate one (unblocks the Nitro local simulation, Blockscout runtime, and the Phase 2 §12 runtime acceptance items). Paid infra = owner approval.
3. **Testnet deployer wallet + test funds** — owner creates a fresh wallet, funds it from Sepolia/Arbitrum-Sepolia faucets, supplies the key securely at deploy time (unblocks Priority 6).
4. **ADR-001 ratification** — settlement parent (recommendation: Arbitrum One L3, ETH gas) and founder allocation 0.5% vs 1% (unblocks genesis configuration freeze).

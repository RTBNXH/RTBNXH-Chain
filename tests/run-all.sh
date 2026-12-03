#!/usr/bin/env bash
# RTBNXH — run every test suite in the repository.
#
# Each suite is guarded: a missing prerequisite (dependencies not
# installed, forge not on PATH) reports SKIP instead of crashing, and
# the run continues. Exit code is non-zero if any suite that RAN failed.
#
# Prerequisites: Node.js >= 18; `npm ci` inside contracts/,
# contracts/market/, and platform/ for the npm-based suites; Foundry
# (forge) on PATH for the Foundry suite.
set -u
cd "$(dirname "$0")/.."
ROOT="$PWD"
FAILED=0

run() { # run <label> <dir> <cmd...>
  local label="$1" dir="$2"; shift 2
  echo ""
  echo "=== $label ==="
  if ( cd "$dir" && "$@" ); then
    echo "--- PASS: $label"
  else
    echo "--- FAIL: $label"
    FAILED=1
  fi
}

skip() { echo ""; echo "=== $1 ==="; echo "--- SKIP: $2"; }

# 1. Governance token contracts — Hardhat (primary suite)
if [ -d "$ROOT/contracts/node_modules" ]; then
  run "contracts (Hardhat)" "$ROOT/contracts" npm test
else
  skip "contracts (Hardhat)" "contracts/node_modules missing — run: cd contracts && npm ci"
fi

# 2. Governance token contracts — Foundry port
if ! command -v forge >/dev/null 2>&1; then
  skip "contracts (Foundry)" "forge not on PATH — install Foundry"
elif [ -d "$ROOT/contracts/node_modules" ]; then
  run "contracts (Foundry)" "$ROOT/contracts" forge test
else
  skip "contracts (Foundry)" "contracts/node_modules missing (OpenZeppelin remapping) — run: cd contracts && npm ci"
fi

# 3. Market ecosystem contracts (marketplace + AMM)
if [ -d "$ROOT/contracts/market/node_modules" ]; then
  run "contracts/market (Hardhat)" "$ROOT/contracts/market" npm test
else
  skip "contracts/market (Hardhat)" "contracts/market/node_modules missing — run: cd contracts/market && npm ci"
fi

# 4. Platform jsdom harness
if [ -d "$ROOT/platform/node_modules" ] || [ -d "$HOME/workspace/noes-tests/node_modules" ]; then
  run "platform (jsdom harness)" "$ROOT/platform" node test-harness.cjs
else
  skip "platform (jsdom harness)" "jsdom not resolvable — run: cd platform && npm ci"
fi

# 5. Indexer sanity + reconciliation (pure Node, no dependencies;
#    DB-layer checks activate when indexer/data/indexer.db exists)
run "indexer (sanity)" "$ROOT/indexer" npm test --silent

echo ""
if [ "$FAILED" -eq 0 ]; then
  echo "ALL SUITES PASSED (or were skipped with reason above)."
else
  echo "SOME SUITES FAILED — see above."
fi
exit "$FAILED"

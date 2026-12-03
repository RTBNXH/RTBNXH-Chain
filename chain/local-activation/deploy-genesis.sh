#!/bin/bash
# Genesis rehearsal for the RTBNXH governance token on the LOCAL SIMULATION
# instance (Anvil, chain ID 31337 LOCAL PLACEHOLDER, port 8547).
# Mirrors repo/contracts/scripts/deploy.js exactly (same order, same
# schedules, same stand-in assignments) but drives forge/cast instead of
# Hardhat, because the Hardhat network config hardcodes port 8545.
# All accounts are Anvil DEV-ONLY accounts (publicly known keys).
set -euo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
RPC=http://127.0.0.1:8547
SRC="$HOME/workspace/rtbnxh-chain-build/repo/chain/local-activation/build/contracts"
cd "$SRC"

DEPLOYER=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
K0=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
MULTISIG=0x70997970C51812dc3A010C7d01b50e0d17dc79C8   # stand-in: account #1 (DEV-ONLY)
BEN_ECO=0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC   # stand-in: account #2 (DEV-ONLY)
BEN_TRE=0x90F79bf6EB2c4f870365E785982E1f101E93b906   # stand-in: account #3 (DEV-ONLY)
BEN_COM=0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65   # stand-in: account #4 (DEV-ONLY)
BEN_GRA=0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc   # stand-in: account #5 (DEV-ONLY)
BEN_FOU=0x976EA74026E726554dB657fA54763abd0C3a0aa9   # stand-in: account #6 (DEV-ONLY)
LIQ=0x14dC79964da2C08b23698B3D3cc7Ca32193d9955       # stand-in: account #7 (DEV-ONLY)

DAY=86400
GENESIS=$(cast block latest --rpc-url $RPC | awk '/^timestamp/{print $2}')
NONCE=$(cast nonce $DEPLOYER --rpc-url $RPC)
PREDICTED=$(cast compute-address $DEPLOYER --nonce $((NONCE+5)) | awk '{print $NF}')
echo "deployer=$DEPLOYER nonce=$NONCE genesisTime=$GENESIS"
echo "predictedToken=$PREDICTED"

deploy() { # name, contract path:contract, args...
  local label=$1; shift
  local out
  out=$(forge create "$@" --rpc-url $RPC --private-key $K0 --broadcast 2>/dev/null)
  local addr=$(echo "$out" | grep "Deployed to:" | awk '{print $NF}')
  local tx=$(echo "$out" | grep "Transaction hash:" | awk '{print $NF}')
  echo "$label addr=$addr tx=$tx"
  eval "ADDR_$label=$addr"; eval "TX_$label=$tx"
}

# order per deploy.js: ecosystem, treasury, community, grants, founder
deploy ECO "src/VestingVault.sol:VestingVault" --constructor-args $PREDICTED $BEN_ECO $MULTISIG $GENESIS $((180*DAY)) $((1095*DAY))
deploy TRE "src/VestingVault.sol:VestingVault" --constructor-args $PREDICTED $BEN_TRE $MULTISIG $GENESIS $((730*DAY)) $((1825*DAY))
deploy COM "src/VestingVault.sol:VestingVault" --constructor-args $PREDICTED $BEN_COM $MULTISIG $GENESIS $((90*DAY)) $((730*DAY))
deploy GRA "src/VestingVault.sol:VestingVault" --constructor-args $PREDICTED $BEN_GRA $MULTISIG $GENESIS $((180*DAY)) $((1095*DAY))
deploy FOU "src/VestingVault.sol:VestingVault" --constructor-args $PREDICTED $BEN_FOU $MULTISIG $GENESIS $((365*DAY)) $((1095*DAY))
deploy TOK "src/RTBNXH.sol:RTBNXH" --constructor-args $ADDR_ECO $ADDR_TRE $ADDR_COM $LIQ $ADDR_GRA $ADDR_FOU

echo "tokenActual=$ADDR_TOK predicted=$PREDICTED"
[ "$ADDR_TOK" = "$PREDICTED" ] && echo "PREDICTION VERIFIED" || { echo "PREDICTION MISMATCH"; exit 1; }

echo "--- receipts (block / gasUsed) ---"
for v in ECO TRE COM GRA FOU TOK; do
  eval "tx=\$TX_$v"
  R=$(cast receipt $tx --rpc-url $RPC)
  echo "$v tx=$tx block=$(echo "$R" | awk '/^blockNumber/{print $2}') gasUsed=$(echo "$R" | awk '/^gasUsed/{print $2}') status=$(echo "$R" | grep '^status')"
done

echo "--- allocation check ---"
TS=$(cast call $ADDR_TOK "totalSupply()(uint256)" --rpc-url $RPC)
echo "totalSupply=$TS"
python3 - "$TS" <<'PY'
import sys
ts = int(sys.argv[1].split()[0])
assert ts == 21_000_000 * 10**18, f"SUPPLY MISMATCH: {ts}"
print("SUPPLY ASSERTION PASS: exactly 21,000,000 RTBNXH")
PY
for pair in "Ecosystem:$ADDR_ECO" "Treasury:$ADDR_TRE" "Community:$ADDR_COM" "Liquidity:$LIQ" "Grants:$ADDR_GRA" "Founder:$ADDR_FOU"; do
  n=${pair%%:*}; a=${pair##*:}
  echo "balance $n ($a) = $(cast call $ADDR_TOK "balanceOf(address)(uint256)" $a --rpc-url $RPC)"
done
echo "TOKEN_ADDRESS=$ADDR_TOK"

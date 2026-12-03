#!/usr/bin/env bash
# REHEARSAL driver — drives the bridge tracker rehearsal against two
# local Anvil nodes and the REHEARSAL-ONLY bridge contracts.
# NOT the canonical Arbitrum bridge. See ../REHEARSAL.md.
#
# Prereqs: anvil on :8645 (parent, chain 31337) and :8646 (child,
# chain 31339); both contracts deployed (see REHEARSAL.md); tracker
# running with TRACKER_CONFIG=../rehearsal/tracker-config.json.
# Usage: ./drive.sh stage1|stage2|stage3|stage4
set -u
export PATH="$HOME/.foundry/bin:$PATH"

PARENT_RPC=http://127.0.0.1:8645
CHILD_RPC=http://127.0.0.1:8646
API=http://127.0.0.1:8791
OUT=${OUT:-/tmp/rtbnxh-bridge-rehearsal}
mkdir -p "$OUT"

# Anvil's well-known deterministic dev accounts (public, valueless).
DEPLOYER_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
RELAYER_KEY=0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d
USER_KEY=0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6
USER=$(cast wallet address --private-key $USER_KEY)
PARENT_BRIDGE=0x5FbDB2315678afecb367f032d93F642f64180aa3
CHILD_BRIDGE=0x5FbDB2315678afecb367f032d93F642f64180aa3

send() { # rpc key contract sig args... [--value v]
  local rpc=$1 key=$2 addr=$3 sig=$4; shift 4
  local out
  out=$(cast send --rpc-url "$rpc" --private-key "$key" "$addr" "$sig" "$@" 2>&1)
  if ! echo "$out" | grep -qi '^transactionHash'; then
    echo "SEND FAILED ($sig):" >&2
    echo "$out" | head -3 >&2
  fi
  echo "$out"
}
txhash() { grep -i '^transactionHash' | awk '{print $2}'; }
snap() { # name
  sleep 2
  for ep in status tickets withdrawals reconciliation; do
    curl -s "$API/api/bridge/$ep" > "$OUT/$1-$ep.json"
  done
  echo "snapshot $1 written"
}

case "${1:-}" in
stage1)
  echo "USER=$USER"
  UBAL=$(cast balance --rpc-url $PARENT_RPC $USER)
  echo "user parent balance: $UBAL wei"
  [ "$UBAL" = "0" ] && { echo "ABORT: user account unfunded on parent"; exit 1; }
  echo "--- fund child float: 10 ETH"
  send $CHILD_RPC $DEPLOYER_KEY $CHILD_BRIDGE "fundFloat()" --value 10ether | txhash | tee "$OUT/s1-fund.tx"
  echo "--- deposit #1: user deposits 2 ETH on parent"
  send $PARENT_RPC $USER_KEY $PARENT_BRIDGE "depositETH(address)" $USER --value 2ether | txhash | tee "$OUT/s1-deposit1.tx"
  echo "--- redeem ticket 1: relayer credits child side"
  send $CHILD_RPC $RELAYER_KEY $CHILD_BRIDGE "creditDeposit(uint256,address,uint256)" 1 $USER 2000000000000000000 | txhash | tee "$OUT/s1-credit1.tx"
  echo "--- redeem ticket 1: relayer marks redeemed on parent"
  send $PARENT_RPC $RELAYER_KEY $PARENT_BRIDGE "markRedeemed(uint256)" 1 | txhash | tee "$OUT/s1-redeem1.tx"
  echo "--- DOUBLE-REDEEM attempt A: markRedeemed(1) again (must revert)"
  send $PARENT_RPC $RELAYER_KEY $PARENT_BRIDGE "markRedeemed(uint256)" 1 | head -3 | tee "$OUT/s1-double-redeem-A.txt"
  echo "--- DOUBLE-REDEEM attempt B: creditDeposit(1) again (must revert)"
  send $CHILD_RPC $RELAYER_KEY $CHILD_BRIDGE "creditDeposit(uint256,address,uint256)" 1 $USER 2000000000000000000 | head -3 | tee "$OUT/s1-double-redeem-B.txt"
  snap s1
  ;;
stage2)
  echo "--- deposit #2: user deposits 0.25 ETH on parent (will be left to expire; lifetime 30s)"
  send $PARENT_RPC $USER_KEY $PARENT_BRIDGE "depositETH(address)" $USER --value 0.25ether | txhash | tee "$OUT/s2-deposit2.tx"
  echo "--- withdrawal: user initiates 0.5 ETH withdrawal on child"
  send $CHILD_RPC $USER_KEY $CHILD_BRIDGE "initiateWithdrawal(address)" $USER --value 0.5ether | txhash | tee "$OUT/s2-withdraw-init.tx"
  echo "--- relayer registers withdrawal 1 on parent (challenge 20s)"
  send $PARENT_RPC $RELAYER_KEY $PARENT_BRIDGE "registerWithdrawal(uint256,address,address,uint256,uint256)" 1 $USER $USER 500000000000000000 20 | txhash | tee "$OUT/s2-register.tx"
  echo "--- EARLY EXECUTE attempt: executeWithdrawal(1) during challenge (must revert)"
  send $PARENT_RPC $USER_KEY $PARENT_BRIDGE "executeWithdrawal(uint256)" 1 | head -3 | tee "$OUT/s2-early-execute.txt"
  snap s2
  ;;
stage3)
  echo "--- parent time travel +21s (past the 20s challenge)"
  cast rpc --rpc-url $PARENT_RPC evm_increaseTime 21 > /dev/null
  cast rpc --rpc-url $PARENT_RPC evm_mine > /dev/null
  echo "--- execute withdrawal 1 on parent"
  send $PARENT_RPC $USER_KEY $PARENT_BRIDGE "executeWithdrawal(uint256)" 1 | txhash | tee "$OUT/s3-execute.tx"
  snap s3
  ;;
stage4)
  echo "--- parent time travel +15s more (ticket 2 now past its 30s lifetime)"
  cast rpc --rpc-url $PARENT_RPC evm_increaseTime 15 > /dev/null
  cast rpc --rpc-url $PARENT_RPC evm_mine > /dev/null
  echo "--- expire ticket 2"
  send $PARENT_RPC $USER_KEY $PARENT_BRIDGE "expireTicket(uint256)" 2 | txhash | tee "$OUT/s4-expire.tx"
  snap s4-gap
  echo "--- user claims the expired-ticket refund"
  send $PARENT_RPC $USER_KEY $PARENT_BRIDGE "withdrawRefund()" | txhash | tee "$OUT/s4-refund.tx"
  snap s4
  echo "--- per-tx and per-address lookups"
  D1=$(cat "$OUT/s1-deposit1.tx")
  curl -s "$API/api/bridge/txs/$D1" > "$OUT/s4-tx-deposit1.json"
  curl -s "$API/api/bridge/address/$USER" > "$OUT/s4-address-user.json"
  echo "lookups written"
  ;;
*) echo "usage: $0 stage1|stage2|stage3|stage4"; exit 1 ;;
esac

#!/bin/bash
# Local RTBNXH instance — LOCAL SIMULATION ONLY (Anvil, not a Nitro node).
# Chain ID 31337 is the tree's LOCAL PLACEHOLDER, not a registered chain ID.
export PATH="$HOME/.foundry/bin:$PATH"
W="$HOME/workspace/rtbnxh-chain-build/repo/chain/local-activation"
exec anvil --host 127.0.0.1 --port 8547 --chain-id 31337 --block-time 1 \
  --accounts 10 --balance 10000 \
  --state "$W/state/anvil-state.json" --state-interval 5

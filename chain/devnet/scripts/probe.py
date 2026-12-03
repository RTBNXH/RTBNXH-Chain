#!/usr/bin/env python3
"""Probe the RTBNXH local devnet over raw JSON-RPC.

Checks, in order:
  1. eth_chainId        -> must be 0x7a69 (31337, the local placeholder)
  2. eth_blockNumber    -> node is alive and producing blocks on demand
  3. A transaction carrying exactly 65,536 bytes of calldata
     (the RTBNXH inscription protocol's MAX_PAYLOAD_BYTES) from the
     node's built-in DEV-ONLY account #0 -> must succeed (status 0x1),
     proving a max-size inscription fits the devnet's block gas limit.

Uses only the Python standard library. No keys are read from disk:
Hardhat's built-in account #0 is publicly known and DEV-ONLY.
"""
import json
import sys
import urllib.request

RPC = "http://127.0.0.1:8545"
DEV_ACCOUNT_0 = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"  # Hardhat built-in, DEV-ONLY


def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(RPC, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        out = json.loads(resp.read())
    if "error" in out:
        raise RuntimeError(f"{method} -> {out['error']}")
    return out["result"]


def main():
    chain_id = rpc("eth_chainId", [])
    print(f"eth_chainId: {chain_id} ({int(chain_id, 16)})")
    assert int(chain_id, 16) == 31337, "unexpected chain ID — is this the RTBNXH devnet?"

    block = rpc("eth_blockNumber", [])
    print(f"eth_blockNumber: {block} ({int(block, 16)})")

    payload = "0x" + "61" * 65536  # 65,536 bytes of 0x61 ('a') — max inscription payload size
    tx_hash = rpc(
        "eth_sendTransaction",
        [{"from": DEV_ACCOUNT_0, "to": DEV_ACCOUNT_0, "value": "0x0",
          "data": payload, "gas": "0x3D0900"}],  # 4,000,000 gas budget (EIP-7623 floor for 64KiB calldata is 2,642,440)
    )
    print(f"max-payload tx sent: {tx_hash}")
    receipt = rpc("eth_getTransactionReceipt", [tx_hash])
    status = receipt["status"]
    gas_used = int(receipt["gasUsed"], 16)
    print(f"receipt status: {status}  gasUsed: {gas_used}")
    assert status == "0x1", "max-payload transaction FAILED"
    print("OK: devnet answers JSON-RPC and a 65,536-byte inscription payload fits in one block.")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        print(f"PROBE FAILED: {e}", file=sys.stderr)
        sys.exit(1)

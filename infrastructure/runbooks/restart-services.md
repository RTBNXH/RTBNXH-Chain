# Runbook: Restart services

**Scope:** planned restarts of any service in the RTBNXH compose stack.
All commands run from the `infrastructure/` directory on the Docker host.

## Ground rules

- Restart **one service at a time** and verify it before touching the next.
- The Nitro node is the chain. Restarting `nitro-node` stops block
  production for the duration (single-sequencer topology: there is no
  failover at launch size). Announce a maintenance window for any planned
  `nitro-node` restart; expect it to take minutes to re-sync to the parent
  chain and resume sequencing after it comes back.
- Never `docker compose down -v` outside of a deliberate, backed-up reset —
  `-v` deletes the named volumes, including the chain database.

## Procedure

1. Snapshot state:
   ```bash
   docker compose ps
   curl -s -X POST http://localhost:8545 -H 'content-type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}'
   ```
2. Restart the target service:
   ```bash
   docker compose restart <service>        # config unchanged
   # or, after editing .env / compose:
   docker compose up -d <service>          # recreates with new config
   ```
3. Watch it come up:
   ```bash
   docker compose logs -f --tail=100 <service>
   docker compose ps                        # health column → healthy
   ```

## Per-service verification

| Service | Verify |
|---|---|
| `nitro-node` | `eth_blockNumber` (above) is advancing between two calls 10 s apart; Grafana "Head block" panel rising |
| `nitro-rpc` | Same check on port 8547; lag vs sequencer head near 0 |
| `blockscout` | `curl -s http://localhost:4000/api/v2/stats` returns JSON; latest block in the UI matches node head |
| `blockscout-frontend` | Explorer homepage loads on port 3000 |
| `indexer-db` / `blockscout-db` | `docker compose exec indexer-db pg_isready` (resp. `blockscout-db`) |
| `redis` | `docker compose exec redis redis-cli -a "$REDIS_PASSWORD" ping` → `PONG` (password from host `.env`) |
| `prometheus` | `curl -s http://localhost:9090/-/healthy` → `Prometheus Server is Healthy.` |
| `grafana` | `curl -s http://localhost:3001/api/health` → `"database": "ok"` |

## Stop / escalate

- A service restart-looping after 3 attempts: stop, read the full log
  (`docker compose logs --tail=500 <service>`), and fix the root cause —
  do not keep restarting.
- `nitro-node` fails to resume block production within 15 minutes of a
  clean restart: switch to **recover-node.md**.
- Any restart that follows a config change: if verification fails, revert
  the change (`git diff` in this repo shows what changed) and restart again
  before deeper debugging.

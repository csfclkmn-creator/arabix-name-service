# Monitoring and incident runbook

Status: prepared, not operated. Nothing is deployed, so no alert below is live. The thresholds are
starting points to tune against real traffic, not measured values.

The principle: the chain is the source of truth, and every other component is a cache or a view.
When a cache disagrees with the chain, the cache is wrong. Alerts therefore fire on *disagreement*
and on *staleness*, not only on errors.

## 1. What each component exposes

| Component | Signal | Where |
| --- | --- | --- |
| Gateway | liveness, chain id, registry address, content configuration | `GET /healthz` |
| Gateway | request rate, 4xx/5xx counts, content-fetch failures | process logs (`pino` JSON) |
| Indexer | last indexed block, cursor hash, events per pass, pass failures | process logs |
| Indexer | freshness of the cursor | `SELECT * FROM indexer_state` |
| App | chain head, finality depth, RPC latency, indexer configuration | `POST /api/admin/health` (signed, role-gated) |
| Contracts | balances, owners, role holders, timelock queue | chain reads, Basescan |
| Timelock | scheduled and executed operations | `TimelockController` events |

The app's diagnostics endpoint is the only place that reports RPC latency and finality depth
together. It answers 503 when it cannot read the chain, and 403 for a wallet without a role; both
are worth alerting on separately, because they mean different things.

## 2. Signals and thresholds

| Signal | Starting threshold | Why it matters |
| --- | --- | --- |
| Indexer cursor age | > 5 minutes behind the chain head | the app shows stale owners and expiries |
| Indexer pass failures | 3 consecutive | usually the RPC, sometimes the database |
| `ReorgDetectedError` in indexer logs | any occurrence | the indexer stopped on purpose; requires the runbook below |
| Gateway 5xx rate | > 1% of requests over 5 minutes | chain or IPFS failure, or a bug |
| Gateway 429 rate | > 5% for one label | a scraping or abuse pattern |
| Gateway `content fetch failed` | any sustained rate for one label | dead or hostile content, or a gateway outage |
| RPC latency (diagnostics) | p95 > 2s | users see slow reads and failed writes |
| RPC error rate | > 2% of calls | provider degradation or a wrong endpoint |
| Finality depth | > 200 blocks | the RPC's `finalized` tag is lagging; confirmations may be too shallow |
| Treasury native balance | any unexpected decrease | withdrawal or key compromise |
| Token treasury accounted balance | decrease without a matching `TokenWithdrawn` event | accounting drift |
| `TreasurerGranted` event | any occurrence | a delegated withdrawal key was added |
| `OwnershipTransferStarted` / `OwnershipTransferred` | any occurrence | the governance shape changed |
| Timelock `CallScheduled` | any occurrence | a policy change is queued; publish it |
| Admin diagnostics 403 spike | > 20 in 5 minutes | someone is probing the panel |

## 3. Runbooks

### RPC outage or degradation

Symptoms: gateway 503 `chain-unavailable`, indexer pass failures, diagnostics `chain.error` set.

1. Confirm from a second network path that the endpoint is down, not the host's egress.
2. Switch `ARABIX_RPC_URL` / `BASE_SEPOLIA_RPC_URL` to the fallback provider. The gateway and the
   indexer read the chain per request and per pass, so no state is lost.
3. Expect the gateway to keep serving cached resolutions until their TTL, capped at the name's
   expiry. Nothing stale can outlive the name.
4. After recovery, check the indexer cursor advanced and re-read the app's activity page.

### Reorg detected

The indexer checks that the block its cursor points at is still canonical before each pass. If it
is not, it throws `ReorgDetectedError` and stops writing. This is deliberate: an indexer that keeps
writing through a reorg mixes two chains, and every figure derived from the database inherits the
error.

1. Read the error: it names the block number, the indexed hash and the canonical hash.
2. Find the last block both chains share. On Base, a reorg deeper than a few blocks is unusual; a
   shallow one usually resolves by itself as the node catches up.
3. If the node was simply behind, restart the indexer and let it re-check. If the cursor block is
   genuinely orphaned, reset the cursor to the last common ancestor:

   ```sql
   UPDATE indexer_state SET last_block = <ancestor>, last_block_hash = '<ancestor hash>' WHERE id = 1;
   DELETE FROM events WHERE block_number > <ancestor>;
   ```

4. Restart. Events are keyed on `(tx_hash, log_index)`, so replaying the range is idempotent and
   cannot duplicate rows.

There is no automatic rollback yet. That is a known gap, recorded in
[`threat-model.md`](threat-model.md) as T-13.

### Indexer lag

1. Compare `SELECT last_block FROM indexer_state` with the chain head.
2. If the gap grows steadily, the RPC is rate-limiting: lower `INDEXER_POLL_INTERVAL_MS` pressure by
   raising it, or move to a provider endpoint.
3. If the gap is constant and large, the confirmations setting may be above the RPC's head; check
   `INDEXER_CONFIRMATIONS`.

### Treasury anomaly

1. Read the native treasury balance and the token treasury's `balanceOf` per token.
2. Compare against the sum of `PaymentCollected` and `Sold` events since the last withdrawal.
3. Any withdrawal that no one scheduled is a key-compromise signal: revoke the treasury role
   (`revokeTreasurer`, immediate), rotate the owner through the timelock, and publish an incident
   note. The role is revocable immediately by design; a grant or revocation is not delayed.

### Gateway abuse

1. Identify the label from the log field, not the request body.
2. A single label driving 5xx or 429 is either hostile content or a scrape. The rate limiter is per
   `(ip, label)`; behind a proxy with `trustProxy` off, every request shares the proxy's address, so
   the limiter degrades to one bucket per label. If that is the deployment shape, put per-IP limits
   at the proxy.
3. Reserved labels can be extended with `GATEWAY_RESERVED_LABELS` and a restart.

### Unexpected role or ownership change

1. Find the transaction on Basescan. If it came through the timelock, there is a `CallScheduled`
   event with the proposer; check whether the multisig intended it.
2. If it did not come through the timelock, the owner key is compromised: the timelock cannot help
   (it *is* the owner), so the response is an incident, not a transaction.

## 4. What not to log

- Private keys, seed phrases, signed messages, or `Authorization` headers. None of them are needed
  to diagnose anything in this system.
- Full request bodies: the gateway accepts none, and the diagnostics endpoint's body contains a
  signature.
- User IP addresses beyond the rate-limiter key, and never in a form that is exported to a third
  party.

## 5. Alert routing

There is no paging integration in this repository. The expected shape is: infrastructure metrics
from the host, log-based alerts for the signals above, and a single on-call destination. Until that
exists, the honest statement is that this deployment has no alerting, only logs.

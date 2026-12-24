# Evidence state model

`checkArcSettlement` returns one object for every request:

```json
{
  "verified": false,
  "status": "REFUSED",
  "reason": "transfer_mismatch",
  "network": "eip155:5042002",
  "expectedChainId": 5042002,
  "observedChainId": 5042002,
  "transactionHash": "0x…",
  "detail": { }
}
```

- `verified` is `true` **only** when `status` is `VERIFIED` (that is, `reason` is `ok`).
- `status` is the five-state evidence status: `VERIFIED`, `PENDING`, `STALE`, `UNKNOWN`, `REFUSED`.
- `reason` keeps the `x402-evidence-check` vocabulary and adds three Arc-specific names.
- `detail` carries what was observed (`expected`, `block`, canonical `transfers`, `matched`,
  `otherTokenLogs`, `otherLogs`). It is `null` when the request was refused before parsing.

## Mapping

| `status` | `reason` | When | `detail` | HTTP |
| --- | --- | --- | --- | --- |
| `VERIFIED` | `ok` | Successful receipt, anchored to the canonical block, with one canonical USDC movement from expected payer to expected payee for the expected 6-decimal amount | filled | 200 |
| `PENDING` | `pending_or_unknown` | `eth_getTransactionReceipt` returns `null` / not found, or receipt status is `pending` | filled, `block: null` | 200 |
| `STALE` | `stale_receipt` | Receipt exists but its block hash differs from the canonical block at that height; block missing at that height; a USDC `Transfer` log is flagged `removed` | filled (transfers stay empty when stale before parse) | 200 |
| `UNKNOWN` | `timeout` | RPC call timed out (chain guard, receipt or block call) | filled | 503 |
| `UNKNOWN` | `lookup_failed` | RPC HTTP/JSON-RPC error, non-hex chain answer, receipt `transactionHash` differs from the requested hash, reader cannot fetch blocks | filled | 503 |
| `UNKNOWN` | `invalid_receipt` | Receipt status/logs missing or malformed; USDC-emitter `Transfer` log malformed (wrong topic count, bad data, non-address topic) | filled | 503 |
| `UNKNOWN` | `empty_response` | Receipt lookup answered with an empty object `{}` | filled, `block: null` | 503 |
| `REFUSED` | `transfer_mismatch` | No canonical USDC movement matches payer, payee and amount (wrong payer/payee/amount, amount short, only other tokens, sub-minor native value) | filled | 200 |
| `REFUSED` | `tx_not_success` | Receipt status is reverted (`0x0` / `"reverted"`) | filled | 200 |
| `REFUSED` | `invalid_request` | Bad input: hash, payer/payee address, amount format, non-object body | `null` | 400 |
| `REFUSED` | `unsupported_network` | `network` is not `eip155:5042002` or `eip155:5042` (for example Base `eip155:8453`) | `null` | 400 |
| `REFUSED` | `chain_mismatch` | Endpoint's `eth_chainId` is not the requested network's chain ID. Refused before reading any receipt | filled | 200 |
| `REFUSED` | `demo_placeholder` | The all-zero sample hash | `null` | 200 |

## Rules that matter for integrators

1. Never use `PENDING`, `STALE` or `UNKNOWN` to trigger another payment. A retry is a lookup on the
   existing transaction hash. `UNKNOWN` is not a "no".
2. `REFUSED/transfer_mismatch` is a definite negative for this transaction: the receipt exists and
   is anchored, and no USDC movement matches the expectation.
3. `REFUSED/chain_mismatch` means the endpoint was not on the requested chain. The receipt was not
   read; do not reuse any cached result from that endpoint.
4. This check does not enforce order idempotency: the same transaction hash can verify for two
   different orders if both expect the same payer, payee and amount. That belongs to the x402
   payment flow and ledger reconciliation (M2/M3).
5. Demo mode never returns this object with `verified`: it returns `demo: true`, `sampleMatched`,
   `status`, `reason` and expectation-check fields only.

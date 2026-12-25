# arc-evidence-check

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE) [![Release: v0.1.0](https://img.shields.io/github/v/release/minikwave/arc-evidence-check?label=release)](https://github.com/minikwave/arc-evidence-check/releases/latest)

Check a USDC settlement on **Arc** against what was expected. Read-only, deterministic, no wallet.

This is the Arc counterpart of [x402-evidence-check](https://github.com/minikwave/x402-evidence-check)
(Base USDC). It reads one Arc transaction receipt, decodes the USDC `Transfer` logs from Arc's two
documented emitters, compares payer, payee and amount with the expectation, anchors the receipt to the
canonical block at its height, and returns one five-state evidence status:

`VERIFIED` · `PENDING` · `STALE` · `UNKNOWN` · `REFUSED`

> **Status (2026-12-24, v0.1.0):** public repository with a runnable package and a public
> synthetic-only demo at <https://arc-evidence-check-demo-staging.up.railway.app>. `npm test`
> (75/75 pass), the synthetic demo, a read-only probe of the Arc testnet RPC, and read-only
> lookups of two real Arc testnet transactions that returned `VERIFIED` were run; the public
> demo serves the same checked-in synthetic fixtures and never calls an RPC. It does not move
> funds and does not claim an Arc mainnet product.

## What it does and does not do

**Does**

- Decodes USDC `Transfer` logs on Arc from both documented emitters:
  the ERC-20 USDC contract (`0x3600…0000`, 6 decimals) and the EIP-7708 system emitter
  (`0xffff…fffe`, 18 decimals).
- Treats the two logs produced by one ERC-20 `transfer()` as **one** movement, and a plain native
  send as a native-only movement, so nothing is counted twice and 6- and 18-decimal values are
  never mixed.
- Refuses to read evidence from an RPC endpoint whose chain ID is not the requested Arc network.
- Anchors a receipt to the canonical block hash at its height before using it.
- Returns the same `verified` + `reason` shape as `x402-evidence-check`, plus a five-state
  `status` and the observed evidence in `detail`.

**Does not**

- Sign, send or sponsor any transaction, and needs no private key or wallet.
- Prove finality beyond the block anchor (Arc documents deterministic finality; this tool still
  checks the canonical block hash rather than assuming it).
- Check whether a transfer was already used for another order, or reconcile a ledger — that is
  x402 order idempotency and the M2/M3 scope of *Blockwave Evidence for Arc*.
- Read native gas balances, blocklist state, CCTP messages or anything outside USDC `Transfer` logs.
- Support chains other than Arc testnet (`eip155:5042002`) and Arc (`eip155:5042`). Base requests
  are refused with `unsupported_network`; use `x402-evidence-check` for Base.

## Quickstart

Node 20 or later. No runtime dependencies (`npm ci` installs nothing).

```sh
npm ci
npm test                 # 75 tests, node --test
npm run demo             # synthetic-only demo scenarios as JSON
npm run probe            # read-only Arc testnet RPC probe (eth_chainId, eth_getCode, eth_call)
./demo-arc-probe.sh      # demo; add --online to also run the read-only probe
npm start                # local HTTP service, lookup mode (http://localhost:3000)
node server.js --demo    # local HTTP service, synthetic-only demo mode
```

`node --test` reports 75 tests from 41 `test()` blocks: the 24 synthetic fixture cases, the 4
recorded Arc testnet cases and the 9 demo scenarios are registered in `for` loops.

Public demo (synthetic only, no RPC): <https://arc-evidence-check-demo-staging.up.railway.app> —
press a scenario button, or `POST /check` with `{"scenario":"settled"}`. `GET /health` reports
`mode`, `network` and the deployed commit. The same page is served locally by
`node server.js --demo`.

Live read-only lookup of a recorded Arc testnet transaction (no wallet, no transaction sent):

```sh
node scripts/check-live.mjs fixtures/recorded/arc-testnet/recorded-tx-e8ddfa7a-erc20-swap.json
```

## Arc parameters used

Every value was checked on **2026-12-24** against <https://docs.arc.io> and, where an RPC call can
show it, against a read-only RPC probe. Details and sources: [docs/ARC-TESTNET-PARAMETERS.md](docs/ARC-TESTNET-PARAMETERS.md).

| Parameter | Arc Testnet (default) | Arc (mainnet, configured) |
| --- | --- | --- |
| CAIP-2 network | `eip155:5042002` | `eip155:5042` |
| Chain ID | `5042002` | `5042` |
| RPC (HTTPS) | `https://rpc.testnet.arc.io` | `https://rpc.mainnet.arc.io` |
| Explorer | `https://explorer.testnet.arc.io` | `https://explorer.arc.io` |
| USDC ERC-20 (6 decimals) | `0x3600000000000000000000000000000000000000` | same |
| Native USDC emitter (18 decimals, EIP-7708) | `0xfffffffffffffffffffffffffffffffffffffffe` | same |
| Native gas token | USDC (18 decimals native, 6 decimals ERC-20) | USDC |
| CCTP domain | `26` | `26` |
| Faucet | `https://faucet.circle.com` | — |

> The endpoint `https://rpc.testnet.arc.network` that appeared in earlier working notes did **not**
> resolve on 2026-12-24. The official endpoint in the docs is `https://rpc.testnet.arc.io`.
> `rpc.testnet.arc.io` / `rpc.mainnet.arc.io` are JSON-RPC POST endpoints (a browser GET returns 404).
> The docs page prints the system emitter as a mixed-case literal that is 41 hex digits long; the
> address in real Arc logs is the 40-hex `0xfffffffffffffffffffffffffffffffffffffffe` used here.

## How a result is decided

1. **Request checks** — `transactionHash` (0x + 64 hex), `expectedPayer` / `expectedPayee` (non-zero
   20-byte addresses), `expectedAmountMinor` (positive decimal string in 6-decimal USDC units, e.g.
   `"1000000"` = 1 USDC), `network` (default `eip155:5042002`). Bad input → `REFUSED/invalid_request`.
2. **Chain guard** — calls `eth_chainId`. If the endpoint is on another chain → `REFUSED/chain_mismatch`
   before any receipt is read.
3. **Receipt** — `eth_getTransactionReceipt`. Missing → `PENDING`; reverted → `REFUSED/tx_not_success`;
   empty object → `UNKNOWN/empty_response`; wrong hash in the answer → `UNKNOWN/lookup_failed`.
4. **Block anchor** — `eth_getBlockByNumber(blockNumber)`. If the block is missing or its hash
   differs from `receipt.blockHash` (or a log is flagged `removed`) → `STALE/stale_receipt`.
5. **Transfer parse** — decodes 3-topic `Transfer` logs from the USDC contract and the system emitter
   only. Other tokens (e.g. EURC) are ignored and counted in `detail.otherTokenLogs`. A malformed
   log from a USDC emitter is never guessed at → `UNKNOWN/invalid_receipt`.
6. **Canonical movements** — an ERC-20 log and a native log with the same from/to and
   `nativeValue === erc20Value × 10^12` are one movement (`emitters: ["erc20","native"]`).
   A native-only value that is not a whole multiple of 10^12 keeps `amountMinor: null` and can
   never match a 6-decimal expectation.
7. **Compare** — a canonical movement must have `from === expectedPayer`, `to === expectedPayee`
   and the expected amount. Only then → `VERIFIED/ok` with `verified: true`.

## Evidence status model

| Status | `reason` values | Meaning | HTTP |
| --- | --- | --- | --- |
| `VERIFIED` | `ok` | A matching successful USDC transfer exists and the receipt is anchored to the canonical block. Only this status has `verified: true`. | 200 |
| `PENDING` | `pending_or_unknown` | No receipt yet (or status pending). Look up the same hash later. | 200 |
| `STALE` | `stale_receipt` | A receipt was found but cannot be anchored: block hash differs, block missing, log flagged removed. | 200 |
| `UNKNOWN` | `timeout`, `lookup_failed`, `invalid_receipt`, `empty_response` | Inconclusive. Retry the lookup; never use it to trigger another payment. | 503 (timeout/lookup_failed/invalid_receipt/empty_response) |
| `REFUSED` | `transfer_mismatch`, `tx_not_success`, `invalid_request`, `unsupported_network`, `chain_mismatch`, `demo_placeholder` | The check declines the claim: evidence does not match, the transaction failed, or the request/chain is not acceptable. | 200; 400 for invalid_request/unsupported_network |

`reason` keeps the vocabulary of `x402-evidence-check` (`ok`, `transfer_mismatch`, `tx_not_success`,
`pending_or_unknown`, `invalid_request`, `unsupported_network`, `demo_placeholder`, `timeout`,
`lookup_failed`, `invalid_receipt`) and adds three Arc names: `chain_mismatch`, `empty_response`,
`stale_receipt`. See [docs/STATE-MODEL.md](docs/STATE-MODEL.md).

Never use an inconclusive (`PENDING` / `STALE` / `UNKNOWN`) response to trigger another payment.
A retry means a status lookup on the existing hash. Order idempotency and ledger reconciliation
must be enforced separately.

## API

`POST /check` with a JSON body:

```json
{
  "transactionHash": "0xe8ddfa7ac1c329000e413f025e91011ba3c18c7d842248171f5049a070c80f22",
  "expectedPayer": "0x5794a8284a29493871fbfa3c4f343d42001424d6",
  "expectedPayee": "0x5fd76a07bb680aec56713ddf6ebfadf2ccadcb43",
  "expectedAmountMinor": "9042054"
}
```

Real read-only response for that Arc testnet swap (captured 2026-12-24, see
`evidence/arc-testnet-live-check-erc20-swap-2026-12-24.json`):

```json
{
  "verified": true,
  "status": "VERIFIED",
  "reason": "ok",
  "network": "eip155:5042002",
  "expectedChainId": 5042002,
  "observedChainId": 5042002,
  "transactionHash": "0xe8ddfa7ac1c329000e413f025e91011ba3c18c7d842248171f5049a070c80f22",
  "detail": {
    "expected": {
      "payer": "0x5794a8284a29493871fbfa3c4f343d42001424d6",
      "payee": "0x5fd76a07bb680aec56713ddf6ebfadf2ccadcb43",
      "amountMinor": "9042054",
      "decimals": 6
    },
    "block": {
      "number": 78937771,
      "hash": "0x90f3ffb36bed6535098163b13583b6ec2f3c24a162987ebff7e57a4c8d15ef84",
      "canonical": true
    },
    "transfers": [
      {
        "from": "0x5794a8284a29493871fbfa3c4f343d42001424d6",
        "to": "0x5fd76a07bb680aec56713ddf6ebfadf2ccadcb43",
        "amountMinor": "9042054",
        "amountNative18": "9042054000000000000",
        "emitters": ["erc20", "native"],
        "logIndexes": ["0x2", "0x1"]
      }
    ],
    "matched": 1,
    "otherTokenLogs": 1,
    "otherLogs": 1
  }
}
```

In that transaction the `otherTokenLogs: 1` is an EURC `Transfer`, and `otherLogs: 1` is a 4-topic
log from the swap contract. Neither is counted as USDC.

## Demo mode (synthetic only)

`node server.js --demo` accepts only a single property, `{"scenario": "<name>"}`, such as
`{"scenario":"settled"}`. It rejects transaction details, reads a checked-in synthetic fixture in
memory, never calls an RPC, and labels every answer `demo: true` with no top-level `verified` flag.
Scenarios: `settled`, `pending`, `chain_id_mismatch`, `token_address_mismatch`, `amount_short`,
`empty_response`, `native_only`, `reverted`, `stale`. `npm run demo` prints all nine responses as
JSON (`docs/samples/synthetic-demo-output.json`).

`GET /health` reports `status`, `mode` (`demo` or `lookup`), `network`, `networks`, `readOnly: true`
and `RAILWAY_GIT_COMMIT_SHA` where available. Health does not test RPC availability.

## Fixtures

- `fixtures/synthetic/` — 24 offline fixtures with a mocked reader response (`rpc.chainId`,
  `rpc.receipt`, `rpc.block` or `rpc.receiptError`). The six required cases are 01–06: settled
  (dual emitter), pending (no receipt), chain ID mismatch, token address mismatch (EURC + an
  unrelated token), amount short (0.999999 vs 1.000000), empty response (`{}` → UNKNOWN).
  The rest cover native-only, reverted, wrong payee, wrong payer, stale block hash, timeout,
  unsupported network, sub-minor native value, demo placeholder, invalid request, removed log,
  receipt hash mismatch, malformed USDC log, lookup failure, pending status, missing block,
  chain timeout and a synthetic Arc mainnet settlement.
- `fixtures/recorded/arc-testnet/` — four fixtures built from two **real** Arc testnet
  transactions fetched read-only from `https://rpc.testnet.arc.io` on 2026-12-24
  (receipt + block anchor stored in full; see each file's `explorer` link):
  - `recorded-tx-0791f107-native-send` — plain native send of 1.000000 USDC (system emitter only).
  - `recorded-tx-0791f107-wrong-payee` — same transaction, wrong payee.
  - `recorded-tx-e8ddfa7a-erc20-swap` — swap with an EURC log, a native USDC log, an ERC-20 USDC
    log and a contract log; the two USDC logs are one movement of 9.042054 USDC.
  - `recorded-tx-e8ddfa7a-amount-off-by-one` — same transaction, expected amount +1 minor unit.
- `evidence/` — read-only probe output (Arc testnet and Arc mainnet) and live read-only check
  outputs for the two real transactions.

## Base → Arc: extension points

`arc-evidence-check` keeps `x402-evidence-check`'s module layout and response contract so the two
can be used behind one policy:

| x402-evidence-check (Base) | arc-evidence-check (Arc) | Notes |
| --- | --- | --- |
| `src/index.js` `checkX402Settlement(input, reader)` | `src/index.js` `checkArcSettlement(input, reader)` | Same input names; `network` now defaults to `eip155:5042002`; same `verified`/`reason`; adds `status` and `detail` |
| Base USDC `0x8335…2913`, `eip155:8453` | `src/arc.js` `ARC_TESTNET` / `ARC_MAINNET` registry | Constants in one place; refused when the chain guard disagrees |
| viem public client | `src/rpc.js` `createJsonRpcReader` | Zero dependencies: `eth_chainId`, `eth_getTransactionReceipt`, `eth_getBlockByNumber` only |
| `src/demo.js` `runDemo` (`match`/`mismatch`/`pending`) | `src/demo.js` `runDemo` (9 scenarios, synthetic fixtures) | Same rule: demo never sets `verified` |
| `server.js` `createServer(reader, {demo})` | `server.js` `createServer(reader, {demo})` | Same routes and size limits |
| — | `canonicalTransfers` (Arc dual emitter) | Arc-specific: 6- vs 18-decimal logs of one movement |
| — | block anchor (`STALE`) | Arc has deterministic finality, but the anchor is still checked |

Next steps of the grant (not in this repository): M2 x402 payment flow on Arc with bound evidence
and Arc fixtures in `stablecoin-settlement-conformance`; M3 reconciliation in `softledger-mcp` and
a SHA-256 audit pack.

## Limitations

- Read-only evidence. It does not move funds, does not prove finality by itself, and does not
  prevent replay across orders.
- Fixtures are synthetic (24) and recorded from Arc testnet (2 transactions, 4 checks); mainnet
  is configured from the official docs and probed for chain ID only, not exercised with recorded
  mainnet receipts.
- The public demo (<https://arc-evidence-check-demo-staging.up.railway.app>) is synthetic-only;
  live lookups require the self-hosted server or CLI.
- Not audited. No smart contract is deployed by this project.

## Related

- [x402-evidence-check](https://github.com/minikwave/x402-evidence-check) — Base USDC counterpart
- [verification-core](https://github.com/minikwave/verification-core) — PASSED / FAILED / NEEDS_ATTENTION policy
- [stablecoin-settlement-conformance](https://github.com/minikwave/stablecoin-settlement-conformance) — per-merchant payout close corpus
- [softledger-mcp](https://github.com/minikwave/softledger-mcp) — reconciliation MCP and SHA-256 audit pack
- [payment-evidence-spec](https://github.com/minikwave/payment-evidence-spec) — evidence package schema

MIT © 2026 Blockwave Labs. See [LICENSE](LICENSE).

# Arc Testnet parameters — verified 2026-12-24

Dependence on public documentation only (no private repository, no wallet, no account).
"Probe" means the read-only script in this repository (`node scripts/probe.mjs`, output stored
under `evidence/`), which calls only `eth_chainId`, `eth_blockNumber`, `eth_getCode` and
`eth_call` (decimals, symbol).

## Official sources read on 2026-12-24 (KST)

| Source | What it gave |
| --- | --- |
| <https://docs.arc.io/integrate/infrastructure> | Chain metadata table (chain ID, RPC, WS, explorer, CCTP domain, USDC ERC-20 address), both networks |
| <https://docs.arc.io/arc/references/rpc-endpoints> | Endpoint list, network parameters, chain IDs, explorer, faucet, `eth_getLogs` range limit, `-32014` retry note |
| <https://docs.arc.io/integrate/connect-to-arc> | Network details for wallet and app setup; `viem/chains` exports `arc` and `arcTestnet`; Circle Wallets chain ids `ARC` / `ARC-TESTNET` |
| <https://docs.arc.io/integrate/infrastructure/indexing-events> | Two USDC emitters; ERC-20 `transfer()` emits both logs; block number is the ordering key |
| <https://docs.arc.io/arc/references/usdc-system-events> | Exact event matrix, decimals per emitter, mint/burn mapping, historical pre-Zero5 events |

## Parameter table — Arc testnet

Status is `VERIFIED` when the value was checked by the read-only probe or against real Arc testnet logs,
and `UNVERIFIED (docs only)` when it comes only from the official documentation.

| Parameter | Value | How it was verified | Status |
| --- | --- | --- | --- |
| Arc testnet CAIP-2 | `eip155:5042002` | docs (chain ID 5042002) + probe `eth_chainId` → `0x4cef52` = 5042002 | VERIFIED |
| Arc testnet chain ID | `5042002` | probe | VERIFIED |
| Arc testnet RPC (HTTPS) | `https://rpc.testnet.arc.io` | docs + probe HTTP 200 JSON-RPC answer | VERIFIED |
| Arc testnet WS | `wss://rpc.testnet.arc.io` | docs only (not probed) | UNVERIFIED (docs only) |
| Arc testnet explorer | `https://explorer.testnet.arc.io` | docs + HTTP 200 | VERIFIED |
| Arc testnet faucet | `https://faucet.circle.com` | docs only | UNVERIFIED (docs only) |
| USDC ERC-20 contract (testnet) | `0x3600000000000000000000000000000000000000` | docs + probe `eth_getCode` returns bytecode (1798 bytes) | VERIFIED |
| USDC ERC-20 decimals (testnet) | `6` | docs + probe `eth_call(0x313ce567)` → 6 | VERIFIED |
| USDC symbol (testnet) | `USDC` | probe `eth_call(0x95d89b41)` → "USDC" | VERIFIED |
| Native USDC system emitter | `0xfffffffffffffffffffffffffffffffffffffffe` | docs text + real testnet logs (see note 2) | VERIFIED |
| Native decimals (system emitter) | `18` | docs + real testnet log value `0x0de0b6b3a7640000` = 1e18 for 1 USDC | VERIFIED |
| CCTP domain | `26` | docs only (not probed) | UNVERIFIED (docs only) |
| Native gas token | USDC (18 decimals native, 6 decimals ERC-20 interface) | docs only | UNVERIFIED (docs only) |
| `eth_getLogs` public range limit | 10,000 blocks (error `-32012` above it); `-32014` means retry after backoff | docs only; this tool does not call `eth_getLogs` | UNVERIFIED (docs only) |

## Arc mainnet (same docs, checked the same day)

The docs list a live Arc mainnet in the same metadata table. A read-only probe confirmed an
answering endpoint; this repository's M1 scope stays on Arc testnet, and mainnet is configured only
so a caller that explicitly asks for `eip155:5042` gets a correct chain guard.

| Parameter | Value | How it was verified | Status |
| --- | --- | --- | --- |
| Arc mainnet CAIP-2 / chain ID | `eip155:5042` / `5042` | docs + probe `eth_chainId` → `0x13b2` = 5042 | VERIFIED |
| Arc mainnet RPC | `https://rpc.mainnet.arc.io` | docs + probe HTTP 200 | VERIFIED |
| Arc mainnet explorer | `https://explorer.arc.io` | docs + HTTP 200 | VERIFIED |
| Arc mainnet USDC ERC-20 | `0x3600000000000000000000000000000000000000` | docs + probe `eth_getCode` returns bytecode, decimals 6, symbol USDC | VERIFIED |
| Arc mainnet block height at probe time | 37970199 (2026-12-24T02:10:54Z) | probe | VERIFIED |
| Arc mainnet block height at probe time (testnet) | 78938672 (2026-12-24T02:10:54Z) | probe | VERIFIED |

## Notes and corrections

1. **Stale hostname in earlier working notes.** `https://rpc.testnet.arc.network` did not resolve on
   2026-12-24 (`Could not resolve host`). The official endpoint printed by the docs is
   `https://rpc.testnet.arc.io`. `https://testnet.arcscan.app` answered with a 301 redirect to
   `https://explorer.testnet.arc.io/`.
2. **System emitter literal in the docs.** The docs HTML prints the emitter as
   `0xffffFFFfFFffffffffffffffFfFFFfffFFFfFFfE`, which is 41 hex digits long. Real Arc testnet logs
   use the 40-hex address `0xfffffffffffffffffffffffffffffffffffffffe` (EIP-7708 system address).
   This repository uses the 40-hex value; `eth_getCode` on it returns `0x` (an emitter with no code).
3. **Two USDC Transfer streams.** An ERC-20 `transfer()` emits an ERC-20 `Transfer` (6 decimals, from
   `0x3600…0000`) and a native system `Transfer` (18 decimals, from `0xffff…fffe`). A plain native
   send emits only the system log. `docs.arc.io` warns to match on the emitter address and never
   count one movement twice — `canonicalTransfers` in `src/arc.js` implements this.
4. **Deterministic finality.** Arc documents no reorgs and single-block finality. This tool still
   anchors each receipt to the canonical block hash at its height (`STALE` if it differs), which
   costs one `eth_getBlockByNumber` call.
5. **Unverified.** Any value not marked VERIFIED above comes from the official docs only and was not exercised by the probe;
the tool does not depend on those values to decide a result.
